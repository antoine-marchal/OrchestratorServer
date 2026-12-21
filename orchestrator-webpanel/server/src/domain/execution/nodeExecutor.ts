import { spawn, ChildProcess } from 'child_process';
import { scriptModeFor, stripTypeOnlyImports } from './nodeTypeScript';
import { isEmbeddedNode, isPlaywrightSpec, nodeChildEnv, shippedPlaywright } from './playwrightRuntime';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { createRequire } from 'module';
import kill from 'tree-kill';
import { getDeployer, formatDeployStats } from './artifactDeploy';
import { serverBodySource } from './artifactStore';

// Build a single shell command line from an executable + args.
// `spawn(cmd, args, { shell: true })` is deprecated (Node DEP0190): the args
// array is concatenated into the shell line unescaped. We keep shell:true (it
// gives us Windows PATH/PATHEXT resolution for `python`/`java`/`powershell`)
// but pass one pre-quoted string instead, which also fixes paths with spaces.
function toShellCommand(cmd: string, args: string[]): string {
  const quote = (a: string) =>
    a === '' || /[\s"&|<>^()%!]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a;
  return [cmd, ...args].map(quote).join(' ');
}

// Resolve a bare ESM specifier (e.g. `playwright`) to an absolute file URL
// using every node_modules anchor we know about. Node's ESM resolver walks
// up only from the script directory, so scripts written to <WORK_DIR>/inbox
// can't find packages installed in the server's own node_modules tree.
// Rewriting `import x from 'name'` to `import x from 'file:///abs/path'`
// sidesteps the walk; nested dependencies still resolve normally because
// the resolved file is itself inside a real node_modules tree.
// Only resolve user-script bare imports against ORCHESTRATOR_WORK_DIR first,
// then ORCHESTRATOR_EXECUTION_DIR. Nothing else â€” pkg's `__dirname` is
// virtual (C:\snapshot\...) and process.cwd() is unpredictable when the
// binary runs as a service.
const bareResolver: (spec: string) => string | null = (() => {
  const anchors = [
    process.env.ORCHESTRATOR_WORK_DIR,
    process.env.ORCHESTRATOR_EXECUTION_DIR,
  ].filter((s): s is string => !!s);
  const requires: NodeRequire[] = [];
  for (const a of anchors) {
    try { requires.push(createRequire(path.join(a, 'noop.js'))); } catch { /* skip */ }
  }
  return (spec: string): string | null => {
    for (const r of requires) {
      try {
        const resolved = r.resolve(spec);
        if (resolved && fs.existsSync(resolved)) return resolved;
      } catch { /* try next anchor */ }
    }
    return null;
  };
})();

// Bare-specifier helpers shared by both rewriters.
function specToFileUrl(spec: string): string | null {
  if (!spec || /^(\.|\/|file:|node:|https?:|data:)/.test(spec)) return null;
  // The user's own Playwright wins, except on the embedded Node, which can only
  // load the patched copy (see playwrightRuntime.ts).
  const resolved = isPlaywrightSpec(spec) && isEmbeddedNode(nodeExecutablePath)
    ? shippedPlaywright(spec) ?? bareResolver(spec)
    : bareResolver(spec) ?? shippedPlaywright(spec);
  if (!resolved) return null;
  return 'file:///' + resolved.replace(/\\/g, '/');
}

// Rewrite static ESM imports of bare specifiers into dynamic `await import()`
// statements.
//
// Why not just rewrite the *string* in the import? Static `import { x } from
// 'file://.../index.js'` fails when the target is CJS â€” Node's CJS-named-export
// detector misses many real-world packages (Playwright among them), giving
// "Named export 'chromium' not found". Dynamic `await import()` of a CJS file
// always works: you get `{ default: module.exports }`. We then destructure
// against `default ?? namespace` so both CJS and true-ESM packages behave the
// same to the user.
//
// Supported user-source forms (top-level only; matches start of a line):
//   import 'X';
//   import D from 'X';
//   import * as N from 'X';
//   import { a, b as c } from 'X';
//   import D, { a } from 'X';
//   import D, * as N from 'X';
//   const M = await import('X');     // bare specifier inside dynamic import
//   export { x } from 'X';
function rewriteBareEsmImports(code: string): string {
  let n = 0;
  const tmp = () => `__esm_${++n}`;

  const renderNamed = (clause: string, src: string): string => {
    // `{ a, b as c }` â†’ `{ a, b: c }`
    const m = clause.match(/^\{\s*([^}]*)\s*\}$/);
    if (!m) return '';
    const items = m[1].split(',').map(s => s.trim()).filter(Boolean);
    const props = items.map(it => {
      const asM = it.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
      return asM ? `${asM[1]}: ${asM[2]}` : it;
    }).join(', ');
    return `const { ${props} } = (${src}.default && typeof ${src}.default === 'object') ? ${src}.default : ${src};`;
  };

  // Side-effect: `import 'X';`
  code = code.replace(/^[ \t]*import\s+['"]([^'"]+)['"][ \t]*;?[ \t]*$/gm, (m, spec) => {
    const url = specToFileUrl(spec);
    return url ? `await import(${JSON.stringify(url)});` : m;
  });

  // `import ... from 'X';`
  code = code.replace(/^[ \t]*import\s+([^'";]+?)\s+from\s+['"]([^'"]+)['"][ \t]*;?[ \t]*$/gm,
    (m, clauseRaw: string, spec: string) => {
      const url = specToFileUrl(spec);
      if (!url) return m;
      const v = tmp();
      const out: string[] = [`const ${v} = await import(${JSON.stringify(url)});`];

      let rest = clauseRaw.trim();
      let defaultName: string | null = null;

      if (!rest.startsWith('{') && !rest.startsWith('*')) {
        const commaIdx = rest.indexOf(',');
        if (commaIdx === -1) { defaultName = rest; rest = ''; }
        else { defaultName = rest.slice(0, commaIdx).trim(); rest = rest.slice(commaIdx + 1).trim(); }
      }
      if (defaultName) out.push(`const ${defaultName} = ${v}.default ?? ${v};`);
      if (rest.startsWith('*')) {
        const nsName = rest.match(/^\*\s+as\s+([A-Za-z_$][\w$]*)/)?.[1];
        if (nsName) out.push(`const ${nsName} = ${v};`);
      } else if (rest.startsWith('{')) {
        const namedSrc = renderNamed(rest, v);
        if (namedSrc) out.push(namedSrc);
      }
      return out.join('\n');
    });

  // `export ... from 'X';` â€” flatten to a const re-bind (rare in node-runner scripts).
  code = code.replace(/^[ \t]*export\s+(\{[^}]+\}|\*)\s+from\s+['"]([^'"]+)['"][ \t]*;?[ \t]*$/gm,
    (m, clause: string, spec: string) => {
      const url = specToFileUrl(spec);
      if (!url) return m;
      const v = tmp();
      // We can't `export` at non-top-level after rewrite. Just bind locally;
      // user scripts don't actually re-export from the runner wrapper.
      return `const ${v} = await import(${JSON.stringify(url)});`;
    });

  // Bare specifier inside dynamic `import('X')`.
  code = code.replace(/(\bimport\s*\(\s*)['"]([^'"]+)['"](\s*\))/g, (m, pre, spec, post) => {
    const url = specToFileUrl(spec);
    return url ? `${pre}${JSON.stringify(url)}${post}` : m;
  });

  return code;
}

/* ============================
   Config & Globals
   ============================ */

const WORK_DIR = process.env.ORCHESTRATOR_WORK_DIR || process.cwd();
const EXECUTION_DIR = process.env.ORCHESTRATOR_EXECUTION_DIR || WORK_DIR;
const INBOX = path.join(WORK_DIR, 'inbox');
const OUTBOX = path.join(WORK_DIR, 'outbox');
const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS ?? 200);
const STOP_CHECK_INTERVAL_MS = Number(process.env.STOP_CHECK_INTERVAL_MS ?? 500);
export const JS_BACKEND_TIMEOUT_MS = Number(process.env.JS_BACKEND_TIMEOUT_MS ?? 0);
export const DEFAULT_FLOW_TIMEOUT_MS = Number(process.env.DEFAULT_FLOW_TIMEOUT_MS ?? 0);

// When false, the server refuses to execute any node locally â€” every job must
// be dispatched to a remote worker. Top-level orchestration (flow parsing,
// nested-flow nodes) still runs in-process; only script-type nodes are gated.
export const SERVER_EXECUTION_ENABLED =
  String(process.env.ORCHESTRATOR_SERVER_EXECUTION_ENABLED ?? 'true').toLowerCase() !== 'false';

// When true, scan a job's log output for ERROR / FAILED tokens. If matched on
// an otherwise-successful run, flip the result to a failure so the flow stops.
// Pattern: word-boundary, case-sensitive ERROR or FAILED (commonly seen in
// language stack traces and CI conventions).
export const FAIL_ON_LOG_ERROR =
  String(process.env.ORCHESTRATOR_FAIL_ON_LOG_ERROR ?? 'false').toLowerCase() === 'true';

const LOG_ERROR_PATTERN = /\b(ERROR|FAILED)\b/;

export function detectLogErrorTrigger(text: string | null | undefined): string | null {
  if (!FAIL_ON_LOG_ERROR || !text) return null;
  const m = text.match(LOG_ERROR_PATTERN);
  return m ? `Log error trigger: matched '${m[0]}' in output (ORCHESTRATOR_FAIL_ON_LOG_ERROR=true)` : null;
}

// Decide a process-node's terminal error the same way the worker does
// (see worker runProcess): a node fails on a non-zero exit code only. stdout/
// stderr *content* is never promoted to a failure unless the operator opts in
// via ORCHESTRATOR_FAIL_ON_LOG_ERROR. Previously each runner scanned stdout for
// /error/i and treated any stderr output as a failure, so a node that printed a
// warning to stderr (pip, progress bars, …) but exited 0 was wrongly marked
// FAILED regardless of the flag. stderr is still surfaced to the user via the
// streamed 'error' log entries, so nothing is lost by not folding it into error.
export function computeProcessError(stdout: string, stderr: string, exitCode: number | null): string | null {
  if (exitCode !== 0) {
    const head = (stderr || '').trim();
    return (head ? head + '\n' : '') + `Exit code: ${exitCode}`;
  }
  return detectLogErrorTrigger((stdout || '') + '\n' + (stderr || ''));
}

[INBOX, OUTBOX].forEach(d => { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); });

export const runningProcesses = new Map<string, ChildProcess>();
export const jobs = new Map<string, any>();
export const jobLogListeners = new Map<string, Set<any>>();
export const jobLogBuffers = new Map<string, any[]>();

// SSE listeners for execution node statuses: execId -> Set<res>
export const executionSSEListeners = new Map<string, Set<any>>();

// Latest emitted status payload per (execId, nodeId). Lets newly-connected SSE
// clients replay the current state of every node, so users who flip between
// executions don't lose the overlays. Persisted onto the execution record at
// completion (see flowExecutor.executeOrchestratorFlow).
export const executionNodeStatuses = new Map<string, Record<string, any>>();

// Separator joining the chain of ancestor flow-node ids into a `parentScope`
// string. The same subflow node (e.g. F1) invoked from two different parent
// flow nodes (A, B) shares one `nodeId` but gets distinct scopes (`â€¦A`, `â€¦B`),
// so logs / statuses / runs for A.F1 and B.F1 no longer collide.
export const NODE_SCOPE_SEP = '\u001f';

/** Full identity of a node *instance* = ancestor chain + own id. */
export function scopeKey(parentScope: string | null | undefined, nodeId: string): string {
  return parentScope ? `${parentScope}${NODE_SCOPE_SEP}${nodeId}` : nodeId;
}

export function emitJobLog(jobId: string, type: string, message: string, nodeId?: string | null, parentScope?: string | null): void {
  const entry = { type, message, nodeId: nodeId ?? null, parentScope: parentScope ?? null, timestamp: Date.now() };
  if (!jobLogBuffers.has(jobId)) jobLogBuffers.set(jobId, []);
  jobLogBuffers.get(jobId)!.push(entry);

  const listeners = jobLogListeners.get(jobId);
  if (listeners) {
    for (const res of listeners) {
      try { res.write(`data: ${JSON.stringify(entry)}\n\n`); } catch { /* client gone */ }
    }
  }
}

export function emitNodeStatus(execId: string, nodeId: string, status: string, extra: { parentScope?: string | null } & Record<string, any> = {}): void {
  const payload = { execId, nodeId, status, ...extra, ts: Date.now() };

  // Remember the latest payload per node *instance* so a late-joining SSE
  // listener (e.g., user switched executions) can be brought back up to speed.
  // Key by scope so A.F1 and B.F1 don't clobber each other in the replay map.
  if (!executionNodeStatuses.has(execId)) executionNodeStatuses.set(execId, {});
  executionNodeStatuses.get(execId)![scopeKey(extra.parentScope, nodeId)] = payload;

  const listeners = executionSSEListeners.get(execId);
  if (listeners) {
    for (const res of listeners) {
      try { res.write(`data: ${JSON.stringify(payload)}\n\n`); } catch { }
    }
  }
}

export function cleanupJobLogs(jobId: string): void {
  const listeners = jobLogListeners.get(jobId);
  if (listeners) {
    for (const res of listeners) {
      try { res.end(); } catch { }
    }
    jobLogListeners.delete(jobId);
  }
  setTimeout(() => jobLogBuffers.delete(jobId), 60000);
}

/* ============================
   Utilities
   ============================ */

export function nowUid(): string {
  const n = process.hrtime.bigint();
  const d = new Date();
  const pad = (v: number, len = 2) => String(v).padStart(len, '0');
  const prefix = [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate()), pad(d.getHours()), pad(d.getMinutes()), pad(d.getSeconds())].join('');
  return `${prefix}_${n.toString(36)}`;
}

function normalizeOutput(v: any): any {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'string') {
    const t = v.trim();
    try { return JSON.parse(t); } catch { return t || null; }
  }
  return v;
}

// Node input as the text handed to a script: strings as-is, anything else as
// JSON (String(obj) used to yield "[object Object]"), null/undefined as ''.
function inputAsText(input: any): string {
  if (input === undefined || input === null) return '';
  return typeof input === 'string' ? input : JSON.stringify(input);
}

// Largest INPUT still exported as an environment variable. Windows caps one
// variable at 32767 chars and a cmd.exe line at 8191; Linux caps one env string
// at 128 KiB. Past these, INPUT is left empty and the script reads the full
// value from the file named by INPUT_FILE, which is always set.
const ENV_INPUT_MAX = { powershell: 32_000, batch: 7_000, shell: 100_000 } as const;

// Write the INPUT_FILE sidecar and return the value to export as INPUT ('' when
// too large, with a log line pointing the user at INPUT_FILE).
function prepareInput(input: any, inputPath: string, max: number, log?: (msg: string) => void): string {
  const text = inputAsText(input);
  fs.writeFileSync(inputPath, text, 'utf8');
  if (text.length <= max) return text;
  log?.(`[orchestrator] INPUT is ${text.length} chars (> ${max}): not exported as an environment variable — read it from INPUT_FILE`);
  return '';
}

// Read a node's value from its OUTPUT file. stdout is the node's log and is
// never promoted to output: a chatty Write-Output/echo used to become the
// output and then overflow the next node's INPUT environment variable.
function readOutputFile(outputPath: string): any {
  try {
    if (!fs.existsSync(outputPath)) return null;
    const raw = fs.readFileSync(outputPath, 'utf8').replace(/^\uFEFF/, '').trim();
    safeUnlinkSync(outputPath);
    try { return JSON.parse(raw); } catch { return raw; }
  } catch { return null; }
}

const psLiteral = (s: string) => `'${s.replace(/'/g, "''")}'`;

function normalizeInput(v: any): any {
  if (v === undefined || v === null) return null;
  if (typeof v === 'string') {
    const t = v.trim();
    if (t === '') return null;
    try { return JSON.parse(t); } catch { return t; }
  }
  return v;
}

function safeUnlinkSync(f: string): void {
  try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch { }
}

function registerProcess(id: string, child: ChildProcess): void {
  runningProcesses.set(id, child);
}

function terminateProcess(id: string): void {
  const child = runningProcesses.get(id);
  if (child && child.pid) {
    // The callback is required: without one, pkg's patched child_process.exec throws
    // (on Windows, in the packaged binary) and nothing gets killed.
    try { kill(child.pid, () => {}); } catch { }
  }
  runningProcesses.delete(id);
}

function shouldStopJob(nodeId: string, jobId: string | null): boolean {
  if (jobId) {
    const j = jobs.get(jobId);
    if (j && j.stopRequested) return true;
  }
  const stopPath = path.join(INBOX, `${nodeId}.stop`);
  return fs.existsSync(stopPath);
}

function cleanupStopSignal(id: string): void {
  safeUnlinkSync(path.join(INBOX, `${id}.stop`));
}

// Artifact deployment lives in artifactDeploy.ts (file-by-file, stat-cached,
// shared between executions). These wrappers bind it to the artifact store.
export { safeArtifactPath } from './artifactDeploy';

export type ArtifactEntry = { name: string; sha?: string; size?: number; data?: string };

// Deploy an artifact set into targetDir. `holder` (an execution key) is recorded
// so releaseArtifacts(holder) can delete only the files nobody else still uses;
// pass null for ad-hoc editor runs whose files simply stay in place.
export async function deployArtifacts(
  artifacts: ArtifactEntry[] | undefined,
  targetDir: string,
  holder: string | null,
  log?: (m: string) => void,
): Promise<void> {
  if (!artifacts || !artifacts.length) return;
  const stats = await getDeployer(targetDir).deploy(artifacts, holder, serverBodySource, log);
  (log || console.log)(formatDeployStats(stats));
}

// Release `holder`'s files (deleted unless ORCHESTRATOR_KEEP_ARTIFACTS=true and
// no other running execution still uses them).
export function releaseArtifacts(holder: string, targetDir: string): void {
  try { getDeployer(targetDir).release(holder); } catch (e: any) { console.warn('[artifacts] release failed:', e.message); }
}

function getNodeExecutablePath(): string {
  // `embedded`: run scripts on the Node inside this binary, even if one is installed.
  if (process.env.NODE_EXECUTABLE_PATH === 'embedded') return process.execPath;
  if (process.env.NODE_EXECUTABLE_PATH) return process.env.NODE_EXECUTABLE_PATH;
  // When packaged with pkg, process.execPath is the bundle itself, not a Node
  // runtime. Pkg's bundled Node 18 also can't `require()` ESM .mjs, and pkg
  // intercepts `spawn('node', ...)` to re-launch the bundle as Node â€” so a
  // bare 'node' string still routes back to the orchestrator binary.
  // Resolve to an absolute path of a real system Node so pkg's interceptor
  // can't touch it.
  if ((process as any).pkg) {
    const isWin = process.platform === 'win32';
    const exe = isWin ? 'node.exe' : 'node';
    const sep = isWin ? ';' : ':';

    // Walk every PATH entry (Windows env can be either PATH or Path).
    const pathStr = process.env.PATH || (process.env as any).Path || '';
    for (const dir of pathStr.split(sep)) {
      if (!dir) continue;
      const candidate = path.join(dir.replace(/^"|"$/g, ''), exe);
      try { if (fs.existsSync(candidate)) return candidate; } catch { /* skip */ }
    }

    // Fall back to `where node` / `which node` â€” the OS resolver knows about
    // installer-registered locations PATH might miss in our process env.
    try {
      const { execSync } = require('child_process');
      const cmd = isWin ? 'where node' : 'command -v node';
      const out = execSync(cmd, { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }) as string;
      const first = out.split(/\r?\n/).map(s => s.trim()).filter(Boolean)[0];
      if (first && fs.existsSync(first)) return first;
    } catch { /* not on PATH */ }

    // Common install locations on Windows as a last resort.
    if (isWin) {
      const candidates = [
        'C:\\Program Files\\nodejs\\node.exe',
        'C:\\Program Files (x86)\\nodejs\\node.exe',
        process.env.APPDATA && path.join(process.env.APPDATA, 'npm', 'node.exe'),
      ].filter(Boolean) as string[];
      for (const c of candidates) {
        try { if (fs.existsSync(c)) return c; } catch { /* skip */ }
      }
    }

    console.log('[node-exec] No system Node found: JS nodes run on the Node embedded in this binary. Set NODE_EXECUTABLE_PATH to override.');
    return process.execPath;
  }
  return process.execPath;
}

const nodeExecutablePath = getNodeExecutablePath();

function resolveGroovyJar(): string {
  const workDir = process.env.ORCHESTRATOR_WORK_DIR || process.cwd();
  const candidates = [
    process.env.GROOVY_JAR,                              // explicit override
    path.join(workDir, 'groovyExec.jar'),                // WORK_DIR (extracted on startup)
    path.join(process.cwd(), 'groovyExec.jar'),          // next to binary
    path.join(__dirname, '../../groovyExec.jar'),        // dev: dist/
    path.join(__dirname, '../../..', 'groovyExec.jar'), // dev: server root
  ].filter(Boolean) as string[];
  return candidates.find(p => fs.existsSync(p)) ?? candidates[0];
}

/* ============================
   Log Collector (for flow-level logs)
   ============================ */

export function createLogCollector(): { logs: { type: string; message: string }[]; restore: () => void } {
  const logs: { type: string; message: string }[] = [];
  const origLog = console.log.bind(console);
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);

  console.log = (...args: any[]) => {
    const msg = args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
    logs.push({ type: 'log', message: msg });
    origLog(...args);
  };
  console.warn = (...args: any[]) => {
    const msg = args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
    logs.push({ type: 'warn', message: msg });
    origWarn(...args);
  };
  console.error = (...args: any[]) => {
    const msg = args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
    logs.push({ type: 'error', message: msg });
    origError(...args);
  };

  const restore = () => {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origError;
  };

  return { logs, restore };
}

/* ============================
   Variable helpers
   ============================ */

export function sanitizeVariableName(name: string): string {
  return (name || '').replace(/[^a-zA-Z0-9_]/g, '_');
}

export function collectFlowVariables(nodes: any[]): Record<string, any> {
  const vars: Record<string, any> = {};
  for (const n of nodes) {
    if (n?.data?.type === 'variable') {
      const rawValue = n.data.value || '';
      const key = sanitizeVariableName(n.data.label);
      try { vars[key] = JSON.parse(rawValue); }
      catch { vars[key] = rawValue; }
    }
  }
  return vars;
}

/* ============================
   Job finalization
   ============================ */

export function finalizeJob(id: string, result: any): void {
  try {
    runningProcesses.delete(id);
    // Promote ERROR/FAILED tokens in successful logs to a hard failure when the
    // operator has opted in via ORCHESTRATOR_FAIL_ON_LOG_ERROR.
    if (!result.error) {
      const trigger = detectLogErrorTrigger(result.log);
      if (trigger) result.error = trigger;
    }
    const job = jobs.get(id);
    if (job) {
      job.status = result.error ? 'failed' : 'completed';
      job.output = result.output;
      job.error = result.error;
      job.log = result.log;
      job.executionTime = result.executionTime;
      job.endTime = new Date().toISOString();
      if (result.variables && Object.keys(result.variables).length > 0) {
        job.variables = { ...(job.variables || {}), ...result.variables };
      }
    }
    cleanupJobLogs(id);
    // Free the in-memory job record after a grace window so the executor's
    // completion monitors and GET /executions/:id self-heal can still read the
    // terminal state. Without this the `jobs` Map grows unbounded for the
    // lifetime of the process (every flow run + every transient sub-node job).
    setTimeout(() => jobs.delete(id), 60000);
  } catch (err) {
    console.error(`Error during job finalize for ${id}:`, (err as Error).message);
  }
}

/* ============================
   Node runners
   ============================ */

type FinishFn = (result: { output: any; log: string | null; error: string | null; variables?: Record<string, any> }) => void;

function processJsNode(id: string, code: string, input: any, finish: FinishFn, _codeFilePath: string | null, _execCwd: string, variables: Record<string, any> = {}, jobId: string | null = null, flowNodeId: string | null = null, flowNodeScope: string | null = null): void {
  const emitNodeId = flowNodeId || id;
  const logs: string[] = [];
  const customConsole = {
    log: (...args: any[]) => {
      const msg = args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
      logs.push(msg);
      if (jobId) emitJobLog(jobId, 'log', msg, emitNodeId, flowNodeScope);
    },
    warn: (...args: any[]) => {
      const msg = '[WARN] ' + args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
      logs.push(msg);
      if (jobId) emitJobLog(jobId, 'log', msg, emitNodeId, flowNodeScope);
    },
    error: (...args: any[]) => {
      const msg = '[ERROR] ' + args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
      logs.push(msg);
      if (jobId) emitJobLog(jobId, 'error', msg, emitNodeId, flowNodeScope);
    },
  };

  const AsyncFunction = Object.getPrototypeOf(async function () { }).constructor;
  let finished = false;
  const varNames = Object.keys(variables);
  const variableDeclarations = varNames.map(name => `let ${name} = __variables[${JSON.stringify(name)}];`).join('\n');
  const varCapture = varNames.map(name => `try { __variables[${JSON.stringify(name)}] = ${name}; } catch(e) {}`).join('\n');

  let stopCheckInterval: ReturnType<typeof setInterval> | null = setInterval(() => {
    if (shouldStopJob(id, jobId)) {
      clearInterval(stopCheckInterval!);
      stopCheckInterval = null;
      cleanupStopSignal(id);
      if (!finished) { finished = true; finish({ output: null, log: 'Process terminated by user', error: 'Process terminated by user' }); }
    }
  }, STOP_CHECK_INTERVAL_MS);

  try {
    const wrappedCode = `${variableDeclarations}\nlet __userReturn;\ntry {\n  __userReturn = await (async () => { ${code} })();\n} finally {\n  ${varCapture || '//'}\n}\nif (typeof process === "function") return await process(input);\nreturn __userReturn;`;
    const fn = new AsyncFunction('input', 'console', '__variables', wrappedCode);
    fn(input, customConsole, variables)
      .then((output: any) => {
        if (stopCheckInterval) { clearInterval(stopCheckInterval); }
        if (!finished) {
          finished = true;
          finish({ output: normalizeOutput(output), log: logs.length ? logs.join('\n').trim() : '', error: null, variables });
        }
      })
      .catch((err: any) => {
        if (stopCheckInterval) { clearInterval(stopCheckInterval); }
        if (!finished) {
          finished = true;
          finish({ output: null, log: logs.length ? logs.join('\n').trim() : '', error: err?.message || String(err), variables });
        }
      });
  } catch (err: any) {
    if (stopCheckInterval) { clearInterval(stopCheckInterval); }
    if (!finished) {
      finished = true;
      finish({ output: null, log: logs.length ? logs.join('\n').trim() : '', error: err?.message || String(err) });
    }
  }
}

function processGroovyNode(id: string, code: string, input: any, finish: FinishFn, _codeFilePath: string | null, execCwd: string, variables: Record<string, any> = {}, jobId: string | null = null, flowNodeId: string | null = null, flowNodeScope: string | null = null): void {
  const emitNodeId = flowNodeId || id;
  const uid = nowUid();
  const tempGroovyPath = path.join(INBOX, `node_groovy_${uid}.groovy`);
  const tempInputPath = path.join(INBOX, `node_groovy_${uid}.input`);
  const tempOutputPath = path.join(INBOX, `node_groovy_${uid}.output`);
  const tempVariablesPath = path.join(INBOX, `node_groovy_${uid}.variables`);

  fs.writeFileSync(tempInputPath, JSON.stringify(input === undefined ? null : input), 'utf8');
  fs.writeFileSync(tempVariablesPath, JSON.stringify(variables), 'utf8');

  const inputPathGroovy = tempInputPath.replace(/\\/g, '/');
  const outputPathGroovy = tempOutputPath.replace(/\\/g, '/');
  const variablesPathGroovy = tempVariablesPath.replace(/\\/g, '/');
  const varNames = Object.keys(variables);
  const variableLoading = varNames.length > 0
    ? `def __variables = new groovy.json.JsonSlurper().parseText(new File('${variablesPathGroovy}').text)\n` + varNames.map(n => `def ${n} = __variables['${n}']`).join('\n')
    : '';
  const variableCapture = varNames.length > 0
    ? `def __capturedVars = [${varNames.map(n => `'${n}': ${n}`).join(', ')}]\nnew File('${variablesPathGroovy}').text = groovy.json.JsonOutput.toJson(__capturedVars)`
    : '';

  const groovyCode = `
def smartParse = { s -> try { (s?.trim()?.startsWith('{') || s?.trim()?.startsWith('[')) && s?.contains('"') ? new groovy.json.JsonSlurper().parseText(s) : Eval.me(s) } catch(e) { s } }
${variableLoading}
input = smartParse(new File('${inputPathGroovy}').text)
def output = ""
${code}
${variableCapture}
def asJson = { obj -> try { groovy.json.JsonOutput.toJson(obj) } catch(e) { groovy.json.JsonOutput.toJson([value: obj?.toString(), error: e.toString()]) } }
new File('${outputPathGroovy}').text = asJson(output)`.trim();

  try { fs.writeFileSync(tempGroovyPath, groovyCode, 'utf8'); }
  catch (err: any) { finish({ output: null, log: null, error: err.message, variables: {} }); return; }

  const child = spawn(toShellCommand('java', ['-jar', resolveGroovyJar(), tempGroovyPath, 'lib']), { cwd: execCwd, shell: true });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d: Buffer) => { const t = d.toString(); stdout += t; if (jobId) emitJobLog(jobId, 'log', t, emitNodeId, flowNodeScope); });
  child.stderr.on('data', (d: Buffer) => { const t = d.toString(); stderr += t; if (jobId) emitJobLog(jobId, 'error', t, emitNodeId, flowNodeScope); });
  child.on('close', (exitCode: number | null) => {
    runningProcesses.delete(id);
    safeUnlinkSync(tempGroovyPath);
    let outputValue: any = null;
    try {
      if (fs.existsSync(tempOutputPath)) { const r = fs.readFileSync(tempOutputPath, 'utf8').trim(); try { outputValue = JSON.parse(r); } catch { outputValue = r; } safeUnlinkSync(tempOutputPath); }
    } catch { }
    safeUnlinkSync(tempInputPath);
    let modifiedVariables: Record<string, any> = {};
    try { if (fs.existsSync(tempVariablesPath)) { modifiedVariables = JSON.parse(fs.readFileSync(tempVariablesPath, 'utf8')); safeUnlinkSync(tempVariablesPath); } } catch { }
    if (typeof outputValue === 'string') outputValue = outputValue.trim();
    outputValue = normalizeOutput(outputValue);
    finish({ log: stdout.trim() || null, error: computeProcessError(stdout, stderr, exitCode), output: outputValue, variables: modifiedVariables });
  });
  child.on('error', (err: Error) => { runningProcesses.delete(id); safeUnlinkSync(tempGroovyPath); safeUnlinkSync(tempInputPath); finish({ output: null, log: null, error: err.message, variables: {} }); });
  registerProcess(id, child);
  const si = setInterval(() => { if (shouldStopJob(id, jobId)) { clearInterval(si); terminateProcess(id); cleanupStopSignal(id); finish({ output: null, log: 'Process terminated', error: 'Process terminated by user', variables: {} }); } }, STOP_CHECK_INTERVAL_MS);
  child.on('exit', () => clearInterval(si));
}

function processBatchNode(id: string, code: string, input: any, finish: FinishFn, _codeFilePath: string | null, execCwd: string, variables: Record<string, any> = {}, jobId: string | null = null, flowNodeId: string | null = null, flowNodeScope: string | null = null): void {
  const emitNodeId = flowNodeId || id;
  const uid = nowUid();
  const tempBatchPath = path.join(INBOX, `node_batch_${uid}.bat`);
  const tempOutputPath = path.join(INBOX, `node_batch_${uid}.output`);
  const tempInputPath = path.join(INBOX, `node_batch_${uid}.input`);
  const emitLog = (m: string) => { if (jobId) emitJobLog(jobId, 'log', m, emitNodeId, flowNodeScope); };
  let inputVar = '';
  try { inputVar = prepareInput(input, tempInputPath, ENV_INPUT_MAX.batch, emitLog).replace(/\\"/g, '\\\\\\"'); }
  catch (err: any) { finish({ output: null, log: null, error: err.message, variables: {} }); return; }
  const variableEnvVars = Object.entries(variables).filter(([, v]) => typeof v === 'string' || typeof v === 'number').map(([name, val]) => `set ${name}=${String(val).replace(/"/g, '\\"')}`).join('\n');
  const batchCode = `@echo off\n${variableEnvVars}\nset INPUT_FILE=${tempInputPath}\nset INPUT="${inputVar}"\nset OUTPUT="${tempOutputPath}"\n${code}\r\n`;
  try { fs.writeFileSync(tempBatchPath, batchCode, 'utf8'); }
  catch (err: any) { finish({ output: null, log: null, error: err.message, variables: {} }); return; }
  const child = spawn('cmd', ['/C', tempBatchPath], { cwd: execCwd, shell: false });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d: Buffer) => { const t = d.toString(); stdout += t; if (jobId) emitJobLog(jobId, 'log', t, emitNodeId, flowNodeScope); });
  child.stderr.on('data', (d: Buffer) => { const t = d.toString(); stderr += t; if (jobId) emitJobLog(jobId, 'error', t, emitNodeId, flowNodeScope); });
  child.on('error', (err: Error) => { runningProcesses.delete(id); safeUnlinkSync(tempBatchPath); finish({ output: null, log: null, error: err.message, variables: {} }); });
  child.on('close', (exitCode: number | null) => {
    runningProcesses.delete(id); safeUnlinkSync(tempBatchPath); safeUnlinkSync(tempInputPath);
    const outputValue = normalizeOutput(readOutputFile(tempOutputPath));
    finish({ log: stdout.trim() || null, error: computeProcessError(stdout, stderr, exitCode), output: outputValue, variables: {} });
  });
  registerProcess(id, child);
  const si = setInterval(() => { if (shouldStopJob(id, jobId)) { clearInterval(si); terminateProcess(id); cleanupStopSignal(id); finish({ output: null, log: 'Process terminated', error: 'Process terminated by user', variables: {} }); } }, STOP_CHECK_INTERVAL_MS);
  child.on('exit', () => clearInterval(si));
}

function processJsBackendNode(id: string, code: string, input: any, finish: FinishFn, codeFilePath: string | null, execCwd: string, variables: Record<string, any> = {}, jobId: string | null = null, flowNodeId: string | null = null, flowNodeScope: string | null = null): void {
  const emitNodeId = flowNodeId || id;
  const uid = nowUid();
  const tempId = `node_jsbackend_${uid}`;
  // .mts when the target Node strips TypeScript types (see nodeTypeScript.ts).
  const scriptMode = scriptModeFor(nodeExecutablePath);
  const tempScriptPath = path.join(INBOX, `${tempId}${scriptMode.ext}`);
  const tempOutputPath = path.join(INBOX, `${tempId}.output`);
  const tempVariablesPath = path.join(INBOX, `${tempId}.variables`);

  if (codeFilePath) {
    const baseFolder = path.dirname(codeFilePath);
    const importRegex = /import\s+[\s\S]*?\s+from\s+['"](.+?\.(?:js|cjs|mjs|ts|mts|cts))['"]/g;
    code = code.replace(importRegex, (m: string, importPath: string) => {
      if (importPath.startsWith('.') || importPath.startsWith('/')) {
        return m.replace(importPath, 'file://' + path.join(baseFolder, importPath).replace(/\\/g, '/'));
      }
      return m;
    });
  }

  const varNames = Object.keys(variables);
  const variableDeclarations = varNames.map(n => `let ${n} = __variables["${n}"];`).join('\n');
  const variableCapture = varNames.length > 0 ? `const __capturedVariables = { ${varNames.join(', ')} };\nfs.writeFileSync(${JSON.stringify(tempVariablesPath)}, JSON.stringify(__capturedVariables), 'utf8');` : '';
  // Rewrite bare ESM imports â†’ absolute file URLs so the script resolves
  // packages even though it lives outside the server's node_modules tree.
  const userCode = rewriteBareEsmImports(scriptMode.typescript ? stripTypeOnlyImports(code) : code);
  const codeWithInput = `let output = "";\nconst input = ${JSON.stringify(input)};\nconst __variables = ${JSON.stringify(variables)};\nimport fs from 'fs';\n${variableDeclarations}\n${userCode}\n${variableCapture}\nfs.writeFileSync(${JSON.stringify(tempOutputPath)}, JSON.stringify(output), 'utf8');\n`;
  fs.writeFileSync(tempScriptPath, codeWithInput, 'utf8');

  // Spawn the user script's Node process directly (no shell). Going through
  // cmd.exe corrupted the file-descriptor table Playwright's pipe mode needs.
  // Leave stdio at defaults (pipe) and don't pass `windowsHide`: both can
  // leave the script process without an attached console session, which
  // breaks Edge's `--remote-debugging-pipe` handshake on Windows and surfaces
  // as `browserType.launch: Target page, context or browser has been closed`.
  const child = spawn(nodeExecutablePath, [...scriptMode.args, tempScriptPath], {
    cwd: execCwd,
    env: nodeChildEnv(nodeExecutablePath),
    shell: false,
    timeout: JS_BACKEND_TIMEOUT_MS || undefined,
  });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d: Buffer) => { const t = d.toString(); stdout += t; if (jobId) emitJobLog(jobId, 'log', t, emitNodeId, flowNodeScope); });
  child.stderr.on('data', (d: Buffer) => { const t = d.toString(); stderr += t; if (jobId) emitJobLog(jobId, 'error', t, emitNodeId, flowNodeScope); });
  child.on('close', (exitCode: number | null) => {
    runningProcesses.delete(id); safeUnlinkSync(tempScriptPath);
    let outputValue: any = null;
    try { if (fs.existsSync(tempOutputPath)) { const r = fs.readFileSync(tempOutputPath, 'utf8').trim(); safeUnlinkSync(tempOutputPath); try { outputValue = JSON.parse(r); } catch { outputValue = r; } } } catch { }
    let modifiedVariables: Record<string, any> = {};
    try { if (fs.existsSync(tempVariablesPath)) { modifiedVariables = JSON.parse(fs.readFileSync(tempVariablesPath, 'utf8')); safeUnlinkSync(tempVariablesPath); } } catch { }
    if (typeof outputValue === 'string') outputValue = outputValue.trim();
    outputValue = normalizeOutput(outputValue);
    finish({ log: stdout.trim() || null, error: computeProcessError(stdout, stderr, exitCode), output: outputValue, variables: modifiedVariables });
  });
  child.on('error', (err: Error) => { runningProcesses.delete(id); safeUnlinkSync(tempScriptPath); finish({ output: null, log: null, error: err.message, variables: {} }); });
  registerProcess(id, child);
  const si = setInterval(() => { if (shouldStopJob(id, jobId)) { clearInterval(si); terminateProcess(id); cleanupStopSignal(id); finish({ output: null, log: 'Process terminated', error: 'Process terminated by user', variables: {} }); } }, STOP_CHECK_INTERVAL_MS);
  child.on('exit', () => clearInterval(si));
}

function processPowershellNode(id: string, code: string, input: any, finish: FinishFn, _codeFilePath: string | null, execCwd: string, variables: Record<string, any> = {}, jobId: string | null = null, flowNodeId: string | null = null, flowNodeScope: string | null = null): void {
  const emitNodeId = flowNodeId || id;
  const uid = nowUid();
  const tempPs1Path = path.join(INBOX, `node_ps_${uid}.ps1`);
  const tempOutputPath = path.join(INBOX, `node_ps_${uid}.output`);
  const tempVariablesPath = path.join(INBOX, `node_ps_${uid}.variables.json`);
  const tempInputPath = path.join(INBOX, `node_ps_${uid}.input`);
  const emitLog = (m: string) => { if (jobId) emitJobLog(jobId, 'log', m, emitNodeId, flowNodeScope); };
  let inputVar = '';
  try { inputVar = prepareInput(input, tempInputPath, ENV_INPUT_MAX.powershell, emitLog); }
  catch (err: any) { finish({ output: null, log: null, error: err.message, variables: {} }); return; }
  const varNames = Object.keys(variables);
  try { fs.writeFileSync(tempVariablesPath, JSON.stringify(variables), 'utf8'); } catch { }
  const variableLoading = varNames.length > 0
    ? `$__variablesJson = Get-Content -Path "${tempVariablesPath.replace(/\\/g, '\\\\')}" -Raw | ConvertFrom-Json\n` + varNames.map(n => `$${n} = $__variablesJson.${n}`).join('\n')
    : '';
  const variableCapture = varNames.length > 0
    ? `$__capturedVars = @{\n${varNames.map(n => `    '${n}' = $${n}`).join('\n')}\n}\n$__capturedVars | ConvertTo-Json -Depth 10 | Set-Content -Path "${tempVariablesPath.replace(/\\/g, '\\\\')}"`
    : '';
  // Output = the file at $env:OUTPUT; stdout (Write-Output/Write-Host) is log only.
  const psCode = `${variableLoading}\n$env:INPUT_FILE=${psLiteral(tempInputPath)}\n$env:INPUT=${psLiteral(inputVar)}\n$env:OUTPUT=${psLiteral(tempOutputPath)}\n${code}\n${variableCapture}\n`;
  try { fs.writeFileSync(tempPs1Path, psCode, 'utf8'); }
  catch (err: any) { finish({ output: null, log: null, error: err.message, variables: {} }); return; }
  // Match the worker: real PowerShell Core (`pwsh`) off Windows, Windows
  // PowerShell on Windows, and run non-interactively so a prompt can't hang.
  const psExe = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
  const child = spawn(toShellCommand(psExe, ['-ExecutionPolicy', 'Bypass', '-NonInteractive', '-File', tempPs1Path]), { cwd: execCwd, shell: true });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d: Buffer) => { const t = d.toString(); stdout += t; if (jobId) emitJobLog(jobId, 'log', t, emitNodeId, flowNodeScope); });
  child.stderr.on('data', (d: Buffer) => { const t = d.toString(); stderr += t; if (jobId) emitJobLog(jobId, 'error', t, emitNodeId, flowNodeScope); });
  child.on('close', (exitCode: number | null) => {
    runningProcesses.delete(id); safeUnlinkSync(tempPs1Path); safeUnlinkSync(tempInputPath);
    const outputValue = normalizeOutput(readOutputFile(tempOutputPath));
    let modifiedVariables: Record<string, any> = {};
    try { if (fs.existsSync(tempVariablesPath)) { modifiedVariables = JSON.parse(fs.readFileSync(tempVariablesPath, 'utf8')); safeUnlinkSync(tempVariablesPath); } } catch { }
    finish({ log: stdout.trim() || null, error: computeProcessError(stdout, stderr, exitCode), output: outputValue, variables: modifiedVariables });
  });
  child.on('error', (err: Error) => { runningProcesses.delete(id); safeUnlinkSync(tempPs1Path); finish({ output: null, log: null, error: err.message, variables: {} }); });
  registerProcess(id, child);
  const si = setInterval(() => { if (shouldStopJob(id, jobId)) { clearInterval(si); terminateProcess(id); cleanupStopSignal(id); finish({ output: null, log: 'Process terminated', error: 'Process terminated by user', variables: {} }); } }, STOP_CHECK_INTERVAL_MS);
  child.on('exit', () => clearInterval(si));
}

function processPythonNode(id: string, code: string, input: any, finish: FinishFn, _codeFilePath: string | null, execCwd: string, variables: Record<string, any> = {}, jobId: string | null = null, flowNodeId: string | null = null, flowNodeScope: string | null = null): void {
  const emitNodeId = flowNodeId || id;
  const uid = nowUid();
  const tempPyPath = path.join(INBOX, `node_python_${uid}.py`);
  const tempInputPath = path.join(INBOX, `node_python_${uid}.input`);
  const tempOutputPath = path.join(INBOX, `node_python_${uid}.output`);
  const tempVariablesPath = path.join(INBOX, `node_python_${uid}.variables.json`);
  fs.writeFileSync(tempInputPath, JSON.stringify(input === undefined ? null : input), 'utf8');
  fs.writeFileSync(tempVariablesPath, JSON.stringify(variables), 'utf8');
  const ip = tempInputPath.replace(/\\/g, '/'), op = tempOutputPath.replace(/\\/g, '/'), vp = tempVariablesPath.replace(/\\/g, '/');
  const varNames = Object.keys(variables);
  const variableLoading = varNames.length > 0 ? varNames.map(n => `${n} = __variables.get('${n}')`).join('\n') : '';
  const variableCapture = varNames.length > 0 ? `__captured_vars = {${varNames.map(n => `'${n}': ${n}`).join(', ')}}\nwith open('${vp}', 'w') as __f:\n    json.dump(__captured_vars, __f)` : '';
  const pythonCode = `import json\nwith open('${ip}', 'r') as __f:\n    input = json.load(__f)\nwith open('${vp}', 'r') as __f:\n    __variables = json.load(__f)\n${variableLoading}\noutput = None\n${code}\n${variableCapture}\nwith open('${op}', 'w') as __f:\n    json.dump(output, __f)\n`;
  try { fs.writeFileSync(tempPyPath, pythonCode, 'utf8'); }
  catch (err: any) { finish({ output: null, log: null, error: err.message, variables: {} }); return; }
  const child = spawn(toShellCommand('python', [tempPyPath]), { cwd: execCwd, shell: true });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d: Buffer) => { const t = d.toString(); stdout += t; if (jobId) emitJobLog(jobId, 'log', t, emitNodeId, flowNodeScope); });
  child.stderr.on('data', (d: Buffer) => { const t = d.toString(); stderr += t; if (jobId) emitJobLog(jobId, 'error', t, emitNodeId, flowNodeScope); });
  child.on('close', (exitCode: number | null) => {
    runningProcesses.delete(id); safeUnlinkSync(tempPyPath); safeUnlinkSync(tempInputPath);
    let outputValue: any = null;
    try { if (fs.existsSync(tempOutputPath)) { const r = fs.readFileSync(tempOutputPath, 'utf8').trim(); try { outputValue = JSON.parse(r); } catch { outputValue = r; } safeUnlinkSync(tempOutputPath); } } catch { }
    let modifiedVariables: Record<string, any> = {};
    try { if (fs.existsSync(tempVariablesPath)) { modifiedVariables = JSON.parse(fs.readFileSync(tempVariablesPath, 'utf8')); safeUnlinkSync(tempVariablesPath); } } catch { }
    if (typeof outputValue === 'string') outputValue = outputValue.trim();
    outputValue = normalizeOutput(outputValue);
    finish({ log: stdout.trim() || null, error: computeProcessError(stdout, stderr, exitCode), output: outputValue, variables: modifiedVariables });
  });
  child.on('error', (err: Error) => { runningProcesses.delete(id); safeUnlinkSync(tempPyPath); safeUnlinkSync(tempInputPath); finish({ output: null, log: null, error: err.message, variables: {} }); });
  registerProcess(id, child);
  const si = setInterval(() => { if (shouldStopJob(id, jobId)) { clearInterval(si); terminateProcess(id); cleanupStopSignal(id); finish({ output: null, log: 'Process terminated', error: 'Process terminated by user', variables: {} }); } }, STOP_CHECK_INTERVAL_MS);
  child.on('exit', () => clearInterval(si));
}

function processShellNode(id: string, code: string, input: any, finish: FinishFn, _codeFilePath: string | null, execCwd: string, variables: Record<string, any> = {}, jobId: string | null = null, flowNodeId: string | null = null, flowNodeScope: string | null = null): void {
  const emitNodeId = flowNodeId || id;
  // Mirrors the worker's runShell: Unix-only; on Windows use Powershell/Batch.
  if (process.platform === 'win32') {
    finish({ output: null, log: null, error: 'Shell nodes are not supported on Windows — use Powershell or Batch instead', variables: {} });
    return;
  }
  const uid = nowUid();
  const tempShPath = path.join(INBOX, `node_sh_${uid}.sh`);
  const tempOutputPath = path.join(INBOX, `node_sh_${uid}.output`);
  const tempInputPath = path.join(INBOX, `node_sh_${uid}.input`);
  const emitLog = (m: string) => { if (jobId) emitJobLog(jobId, 'log', m, emitNodeId, flowNodeScope); };
  let envInput = '';
  try { envInput = prepareInput(input, tempInputPath, ENV_INPUT_MAX.shell, emitLog); }
  catch (err: any) { finish({ output: null, log: null, error: err.message, variables: {} }); return; }

  const varExports = Object.entries(variables)
    .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
    .map(([name, val]) => `export ${name}=${JSON.stringify(String(val))}`)
    .join('\n');
  const shellCode = `#!/usr/bin/env bash\nset -e\n${varExports}\nexport INPUT_FILE=${JSON.stringify(tempInputPath)}\nexport INPUT=${JSON.stringify(envInput)}\nexport OUTPUT=${JSON.stringify(tempOutputPath)}\n${code}\n`;

  try { fs.writeFileSync(tempShPath, shellCode, 'utf8'); }
  catch (err: any) { finish({ output: null, log: null, error: err.message, variables: {} }); return; }
  try { fs.chmodSync(tempShPath, '755'); } catch { }

  const child = spawn('bash', [tempShPath], { cwd: execCwd, shell: false });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d: Buffer) => { const t = d.toString(); stdout += t; if (jobId) emitJobLog(jobId, 'log', t, emitNodeId, flowNodeScope); });
  child.stderr.on('data', (d: Buffer) => { const t = d.toString(); stderr += t; if (jobId) emitJobLog(jobId, 'error', t, emitNodeId, flowNodeScope); });
  child.on('error', (err: Error) => { runningProcesses.delete(id); safeUnlinkSync(tempShPath); finish({ output: null, log: null, error: err.message, variables: {} }); });
  child.on('close', (exitCode: number | null) => {
    runningProcesses.delete(id); safeUnlinkSync(tempShPath); safeUnlinkSync(tempInputPath);
    const outputValue = normalizeOutput(readOutputFile(tempOutputPath));
    finish({ log: stdout.trim() || null, error: computeProcessError(stdout, stderr, exitCode), output: outputValue, variables: {} });
  });
  registerProcess(id, child);
  const si = setInterval(() => { if (shouldStopJob(id, jobId)) { clearInterval(si); terminateProcess(id); cleanupStopSignal(id); finish({ output: null, log: 'Process terminated', error: 'Process terminated by user', variables: {} }); } }, STOP_CHECK_INTERVAL_MS);
  child.on('exit', () => clearInterval(si));
}

/* ============================
   Job processing dispatcher
   ============================ */

export function processJob(job: any): void {
  const { jobId, type, codeFilePath, input, timeout } = job;
  job.input = normalizeInput(input);
  job.status = 'running';

  // Refuse local execution when the operator has disabled server-side runs.
  // 'flow' jobs are pure orchestration and remain allowed.
  if (!SERVER_EXECUTION_ENABLED && !job.workerId && type !== 'flow') {
    finalizeJob(jobId, {
      output: null,
      log: null,
      error: `Server execution disabled (ORCHESTRATOR_SERVER_EXECUTION_ENABLED=false). Job ${jobId} (${type}) requires an assigned worker.`,
    });
    return;
  }

  let execCwd = EXECUTION_DIR;
  try {
    // Only honour an ABSOLUTE basePath. A flow-node sub-session has a bogus
    // relative flowPath (e.g. "Flow Session.or"), whose dirname is "." â€” that
    // would resolve against process.cwd() instead of ORCHESTRATOR_EXECUTION_DIR
    // when running a node unitarily inside the sub-session tab (issue 5).
    if (job.basePath && path.isAbsolute(job.basePath) && fs.existsSync(job.basePath)) execCwd = job.basePath;
    else if (codeFilePath && path.isAbsolute(codeFilePath) && fs.existsSync(path.dirname(codeFilePath))) execCwd = path.dirname(codeFilePath);
  } catch { }
  if (!fs.existsSync(execCwd)) { try { fs.mkdirSync(execCwd, { recursive: true }); } catch { execCwd = WORK_DIR; } }

  // Deploy artifacts before running locally. Worker-bound jobs forward the
  // artifacts through dispatchToWorker (below) so they land on the worker
  // instead. 'flow' type jobs are handled by executeInlineFlow which
  // performs its own artifact extraction inside executeOrchestratorFlow.
  // Ad-hoc (editor) runs deploy without a holder: their files stay in place,
  // which keeps the next run instant. Nodes of a flow run (job.execId set) skip
  // this: the flow deployed its artifacts once, before its first node.
  const artifactsReady: Promise<void> = (Array.isArray(job.artifacts) && job.artifacts.length && !job.workerId && type !== 'flow' && !job.execId)
    ? deployArtifacts(job.artifacts, EXECUTION_DIR, null, (m) => emitJobLog(job.execId || jobId, 'log', m, job.nodeId || null, job.parentScope || null))
        .catch((e: any) => { console.warn('[job] artifact deployment warning:', e.message); })
    : Promise.resolve();

  if (codeFilePath) {
    try {
      const resolved = path.isAbsolute(codeFilePath) ? codeFilePath : path.resolve(job.basePath || process.cwd(), codeFilePath);
      if (fs.existsSync(resolved)) job.code = fs.readFileSync(resolved, 'utf8');
    } catch (err: any) { console.error(`Error loading code from file ${codeFilePath}:`, err.message); }
  }

  const effectiveTimeout = timeout && timeout !== Infinity && timeout > 0 ? timeout : 0;
  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  if (effectiveTimeout > 0) {
    timeoutId = setTimeout(() => {
      timedOut = true;
      terminateJobAndChildren(jobId);
      finalizeJob(jobId, { output: null, log: null, error: `Execution timed out after ${effectiveTimeout / 1000}s` });
    }, effectiveTimeout);
  }

  const finish: FinishFn = (result) => {
    if (timedOut) return;
    if (timeoutId) clearTimeout(timeoutId);
    finalizeJob(jobId, result);
  };

  const code = job.code || '';
  const vars = job.variables || {};

  // Worker dispatch path: for script-type nodes with a workerId, send to the
  // assigned worker instead of running locally. JavaScript stays local because
  // it shares flowVariables in-process. Flow type stays here so that the
  // orchestrator parses the sub-graph and dispatches each inner script node.
  const REMOTE_TYPES = new Set(['powershell', 'batch', 'python', 'groovy', 'jsbackend', 'shell', 'bash']);
  if (job.workerId && REMOTE_TYPES.has(type)) {
    (async () => {
      try {
        const { dispatchToWorker } = await import('../workers/workerService');
        const remoteNode = {
          type,
          data: { code, input: job.input, variables: vars, timeout: effectiveTimeout ? Math.ceil(effectiveTimeout / 1000) : 0 },
        };
        const emitChan = job.execId || jobId;
        const emitNode = job.nodeId || jobId;
        emitJobLog(emitChan, 'log', `[remote] dispatching ${type} node to worker ${job.workerId}`, emitNode, job.parentScope || null);
        const { output, variables: workerVars } = await dispatchToWorker(job.workerId, remoteNode, emitChan, emitNode, job.artifacts);
        emitJobLog(emitChan, 'log', `[remote] node ${emitNode} completed on worker`, emitNode, job.parentScope || null);
        finish({ output, log: null, error: null, variables: workerVars || {} });
      } catch (err: any) {
        finish({ output: null, log: null, error: `Worker dispatch failed: ${err.message}` });
      }
    })();
    return;
  }

  if (type === 'flow') {
    const flowContent = code.trim();
    if (!flowContent) { finish({ output: null, log: null, error: 'No flow content provided' }); return; }
    let flowData: any;
    try { flowData = JSON.parse(flowContent); } catch (e: any) { finish({ output: null, log: null, error: `Invalid flow JSON: ${e.message}` }); return; }
    if (!flowData?.nodes || !flowData?.edges) { finish({ output: null, log: null, error: 'Invalid flow: missing nodes/edges' }); return; }
    (async () => {
      const { logs, restore } = createLogCollector();
      let outcome: Parameters<FinishFn>[0];
      try {
        const { executeInlineFlow, parseFlowContent: pfc } = await import('./flowExecutor');
        const tempFlow = pfc(flowContent);
        // For nested flow nodes, the parent execution's jobId is on `job.execId`
        // (set in flowExecutor.executeRegularNode); use it for SSE/log routing so
        // events reach the listener. Top-level flows use the flow job id directly.
        const ssePath = job.execId || jobId;
        // Scope of the inner sub-graph = this flow node's own ancestor chain
        // plus its own id. Top-level flow jobs have no nodeId → empty scope.
        const innerScope = job.nodeId ? scopeKey(job.parentScope || '', job.nodeId) : (job.parentScope || '');
        const result = await executeInlineFlow(tempFlow, job.input, [], job.basePath || EXECUTION_DIR, effectiveTimeout || DEFAULT_FLOW_TIMEOUT_MS, ssePath, job.workerId || null, job.parentNodeId || null, job.artifacts, innerScope, job.triggerUser || null);
        restore();
        const logMessages = logs.map(l => l.type === 'error' ? `ERROR: ${l.message}` : l.message).join('\n');
        outcome = { output: result, log: logMessages || 'Successfully executed flow', error: null };
      } catch (err: any) { restore(); outcome = { output: null, log: null, error: `Error executing flow: ${err.message}` }; }
      // Still part of the run: the job is running and its log open (output files).
      if (job.afterRun && !timedOut && !job.stopRequested) {
        try { await job.afterRun(); } catch (err: any) { console.warn(`[flow] after-run step failed: ${err.message}`); }
      }
      finish(outcome);
    })();
    return;
  }
  // Local script node: run once its artifacts are on disk.
  void artifactsReady.then(() => {
  if (timedOut || jobs.get(jobId)?.stopRequested) return;
  if (type === 'groovy') {
    processGroovyNode(jobId, code, job.input, finish, codeFilePath, execCwd, vars, job.execId || jobId, job.nodeId || null, job.parentScope || null);
  } else if (type === 'batch') {
    processBatchNode(jobId, code, job.input, finish, codeFilePath, execCwd, vars, job.execId || jobId, job.nodeId || null, job.parentScope || null);
  } else if (type === 'jsbackend') {
    processJsBackendNode(jobId, code, job.input, finish, codeFilePath, execCwd, vars, job.execId || jobId, job.nodeId || null, job.parentScope || null);
  } else if (type === 'powershell') {
    processPowershellNode(jobId, code, job.input, finish, codeFilePath, execCwd, vars, job.execId || jobId, job.nodeId || null, job.parentScope || null);
  } else if (type === 'python') {
    processPythonNode(jobId, code, job.input, finish, codeFilePath, execCwd, vars, job.execId || jobId, job.nodeId || null, job.parentScope || null);
  } else if (type === 'shell' || type === 'bash') {
    processShellNode(jobId, code, job.input, finish, codeFilePath, execCwd, vars, job.execId || jobId, job.nodeId || null, job.parentScope || null);
  } else {
    processJsNode(jobId, code, job.input, finish, codeFilePath, execCwd, vars, job.execId || jobId, job.nodeId || null, job.parentScope || null);
  }
  });
}

export function terminateJobAndChildren(jobId: string): void {
  terminateProcess(jobId);
  const job = jobs.get(jobId);
  if (job) job.stopRequested = true;
  // A flow execution spawns transient sub-jobs (one per node run, tagged with
  // execId === the flow's jobId). Flag them and kill their running child
  // processes too, so a kill takes effect immediately even mid-node or mid-retry.
  for (const [id, j] of jobs) {
    if (id !== jobId && j && j.execId === jobId) {
      j.stopRequested = true;
      terminateProcess(id);
    }
  }
}
