// Shared pkg-prepare helpers: stage groovyExec.jar (worker + server) and, for
// the server, copy the built web panel into dist/webpanel. Uses only Node
// builtins, so it resolves fine from the repo-root location regardless of caller.
import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';

export function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

// Copy groovyExec.jar into <root>/dist from the first existing candidate path.
export function copyGroovyJar({ root, candidates }) {
  const jarDest = path.join(root, 'dist', 'groovyExec.jar');
  for (const src of candidates.filter(Boolean)) {
    try {
      if (fs.existsSync(src)) {
        fs.mkdirSync(path.dirname(jarDest), { recursive: true });
        fs.copyFileSync(src, jarDest);
        console.log(`[prepare] groovyExec.jar → dist/  (source: ${path.relative(root, src)})`);
        return true;
      }
    } catch (e) {
      console.warn(`[prepare] Could not copy groovyExec.jar from ${src}: ${e.message}`);
    }
  }
  console.warn('[prepare] groovyExec.jar not found — Groovy nodes will not work in the packaged binary.');
  return false;
}

// Copy the built client (clientDist) into <root>/dist/webpanel. Server only.
export function copyClientDist({ root, clientDist }) {
  const dest = path.join(root, 'dist', 'webpanel');
  if (!fs.existsSync(clientDist) || !fs.existsSync(path.join(clientDist, 'index.html'))) {
    console.warn('[prepare] client/dist not found or incomplete.');
    console.warn('[prepare] Run "npm run build" inside orchestrator-webpanel/client first.');
    console.warn('[prepare] The packaged server will serve API only (no web panel).');
    return false;
  }
  if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true });
  copyDir(clientDist, dest);
  console.log(`[prepare] client/dist → dist/webpanel/  (${fs.readdirSync(dest).length} entries)`);
  return true;
}

// Stage Playwright into <root>/dist/playwright-bundle (a pkg asset). At runtime
// playwrightRuntime.ts extracts it to the work dir, because node scripts run in
// a separate process that cannot see pkg's virtual filesystem. Two tweaks:
//   - the inspector shim is loaded first (pkg's Node has no inspector);
//   - `playwright` is a thin alias of `playwright-core` (same API, no test runner).
export function stagePlaywright({ root }) {
  const src = path.join(root, 'node_modules', 'playwright-core');
  if (!fs.existsSync(path.join(src, 'package.json'))) {
    throw new Error('[prepare] playwright-core is not installed — run "npm install" first.');
  }
  const { version } = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
  const bundle = path.join(root, 'dist', 'playwright-bundle');
  fs.rmSync(bundle, { recursive: true, force: true });

  const core = path.join(bundle, 'node_modules', 'playwright-core');
  copyDir(src, core);
  fs.rmSync(path.join(core, 'types'), { recursive: true, force: true });

  const shimSource = fs.readFileSync(new URL('./playwright-inspector-shim.cjs', import.meta.url));
  fs.writeFileSync(path.join(core, 'inspector-shim.cjs'), shimSource);
  for (const entry of ['index.js', 'cli.js']) {
    const file = path.join(core, entry);
    const code = fs.readFileSync(file, 'utf8');
    const shebang = code.match(/^#!.*\r?\n/)?.[0] ?? '';
    fs.writeFileSync(file, `${shebang}require('./inspector-shim.cjs');\n${code.slice(shebang.length)}`);
  }

  const alias = path.join(bundle, 'node_modules', 'playwright');
  fs.mkdirSync(alias, { recursive: true });
  fs.writeFileSync(path.join(alias, 'package.json'), JSON.stringify({ name: 'playwright', version, main: 'index.js' }, null, 2));
  fs.writeFileSync(path.join(alias, 'index.js'), "module.exports = require('playwright-core');\n");

  // The id names the extraction folder: a new Playwright or shim gets a new one.
  const shimId = createHash('sha1').update(shimSource).digest('hex').slice(0, 8);
  fs.writeFileSync(path.join(bundle, 'bundle.json'), JSON.stringify({ id: `${version}-${shimId}`, version }));
  console.log(`[prepare] playwright-core ${version} → dist/playwright-bundle/`);
}
