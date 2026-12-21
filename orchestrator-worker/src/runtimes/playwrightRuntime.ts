/* Mirror of orchestrator-webpanel/server/src/domain/execution/playwrightRuntime.ts
   — keep both in sync.
   ── Playwright and Node for jsbackend nodes ───────────────────────────────
   jsbackend scripts run in a separate Node process, so `import 'playwright'`
   has to resolve to real files. Where they come from:

     from source   → the node_modules of this package
     pkg binary    → the copy embedded as an asset (scripts/lib/prepare-pkg.mjs),
                     extracted once to <WORK_DIR>/.playwright-runtime/<id>

   A pkg binary can also stand in for a missing system Node: started with
   PKG_EXECPATH=PKG_INVOKE_NODEJS it behaves like `node`. That Node has no
   inspector, which Playwright requires at load time; the embedded copy is
   patched for it, so it wins over a user-installed one in that case. */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const IS_PKG = !!(process as any).pkg;
const PLAYWRIGHT_SPECS = new Set(['playwright', 'playwright-core']);

export const isPlaywrightSpec = (spec: string): boolean => PLAYWRIGHT_SPECS.has(spec);

/** True when scripts run on the Node embedded in this very binary. */
export const isEmbeddedNode = (nodeExecutable: string): boolean => IS_PKG && nodeExecutable === process.execPath;

/** Environment for a script process, or undefined to inherit ours. */
export function nodeChildEnv(nodeExecutable: string): NodeJS.ProcessEnv | undefined {
  return isEmbeddedNode(nodeExecutable) ? { ...process.env, PKG_EXECPATH: 'PKG_INVOKE_NODEJS' } : undefined;
}

function copyTree(src: string, dst: string): void {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const from = path.join(src, name);
    const to = path.join(dst, name);
    if (fs.statSync(from).isDirectory()) copyTree(from, to);
    // read + write: pkg's virtual filesystem does not support copyFile everywhere.
    else fs.writeFileSync(to, fs.readFileSync(from));
  }
}

/** Extracts a staged bundle under `workDir` (once per bundle id); returns its folder. */
export function extractPlaywright(bundle: string, workDir: string): string {
  const { id } = JSON.parse(fs.readFileSync(path.join(bundle, 'bundle.json'), 'utf8'));
  const target = path.join(workDir, '.playwright-runtime', id);
  const complete = () => fs.existsSync(path.join(target, 'bundle.json'));
  if (complete()) return target;
  // Copy aside then rename: a server and a worker may share the work dir, and
  // neither must ever see the other's half-written copy.
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
    copyTree(bundle, tmp);
    for (let attempt = 1; ; attempt++) {
      try { fs.renameSync(tmp, target); break; } catch (e) {
        if (complete()) break;
        // Windows: an antivirus may briefly hold the files just written.
        if (attempt === 10) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * attempt);
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return target;
}

function findBundle(): string | null {
  for (let dir = __dirname; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'playwright-bundle');
    if (fs.existsSync(path.join(candidate, 'bundle.json'))) return candidate;
    if (path.dirname(dir) === dir) return null;
  }
}

let anchor: string | null | undefined;

/** Path of the Playwright shipped with this program, or null when there is none. */
export function shippedPlaywright(spec: string): string | null {
  if (!isPlaywrightSpec(spec)) return null;
  if (anchor === undefined) {
    anchor = __filename;
    if (IS_PKG) {
      anchor = null;
      try {
        const bundle = findBundle();
        if (bundle) anchor = path.join(extractPlaywright(bundle, process.env.ORCHESTRATOR_WORK_DIR || process.cwd()), 'noop.js');
        else console.warn('[playwright] this binary was built without Playwright');
      } catch (e: any) {
        console.warn(`[playwright] could not extract the embedded Playwright: ${e.message}`);
      }
    }
  }
  if (!anchor) return null;
  try { return createRequire(anchor).resolve(spec); } catch { return null; }
}
