import { execFileSync } from 'child_process';

/* Mirror of orchestrator-webpanel/server/src/domain/execution/nodeTypeScript.ts
   — keep both in sync.
   ── TypeScript support for jsbackend nodes ─────────────────────────────────
   The wrapped user script is written as `.mts` when the target Node can strip
   TypeScript types natively, so a node may freely mix JS and TS (types,
   interfaces, generics, `as`, `satisfies`, `import type`). Plain JS is valid
   TS, so existing nodes keep working. Only *erasable* syntax is supported:
   `enum`, `namespace` and constructor parameter properties are rejected by
   Node with a clear error. Type checking is NOT performed.

     Node >= 22.18 / >= 23.6   → .mts, native
     Node 22.6–22.17, 23.0–23.5 → .mts + --experimental-strip-types
     older / unknown            → .mjs (plain JS only, as before)

   ORCHESTRATOR_JS_TYPESCRIPT=false forces the legacy .mjs behaviour. */

export interface NodeScriptMode {
  ext: '.mts' | '.mjs';
  args: string[];
  typescript: boolean;
}

const LEGACY: NodeScriptMode = { ext: '.mjs', args: [], typescript: false };

export function scriptModeForVersion(version: string | null | undefined): NodeScriptMode {
  const m = /^v?(\d+)\.(\d+)/.exec((version || '').trim());
  if (!m) return LEGACY;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  // --disable-warning keeps the "Type Stripping is an experimental feature"
  // notice off stderr, where it would pollute logs / error triggers.
  const quiet = '--disable-warning=ExperimentalWarning';
  if (major > 23 || (major === 23 && minor >= 6) || (major === 22 && minor >= 18)) {
    return { ext: '.mts', args: [quiet], typescript: true };
  }
  if ((major === 22 && minor >= 6) || major === 23) {
    return { ext: '.mts', args: ['--experimental-strip-types', quiet], typescript: true };
  }
  return LEGACY;
}

const cache = new Map<string, NodeScriptMode>();

/** Mode for the given Node executable (version probed once, then cached). */
export function scriptModeFor(nodeExecutable: string): NodeScriptMode {
  if (process.env.ORCHESTRATOR_JS_TYPESCRIPT === 'false') return LEGACY;
  const hit = cache.get(nodeExecutable);
  if (hit) return hit;
  let version: string | null = null;
  // Also true in a pkg binary running scripts on its own embedded Node — never
  // probe that one with --version, it would start the program itself.
  if (nodeExecutable === process.execPath) {
    version = process.version;
  } else {
    try {
      version = execFileSync(nodeExecutable, ['--version'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch { /* unknown → legacy */ }
  }
  const mode = scriptModeForVersion(version);
  cache.set(nodeExecutable, mode);
  return mode;
}

/** Drops type-only imports/exports (`import type …`, `export type … from`) and
 *  inline `type X` specifiers, so the import rewriters never turn a type into
 *  a runtime binding. A no-op on plain JS. */
export function stripTypeOnlyImports(code: string): string {
  return code
    .replace(/^[ \t]*(?:import|export)\s+type\s+[^'";]*?\s+from\s+['"][^'"]+['"][ \t]*;?[ \t]*$/gm, '')
    .replace(/^([ \t]*import\s+(?:[A-Za-z_$][\w$]*\s*,\s*)?)\{([^}]*)\}(\s+from\s+['"][^'"]+['"])/gm, (m, head: string, inner: string, tail: string) => {
      const items = inner.split(',').map(s => s.trim()).filter(Boolean);
      const kept = items.filter(it => !/^type\s+/.test(it));
      if (kept.length === items.length) return m;
      if (kept.length) return `${head}{ ${kept.join(', ')} }${tail}`;
      // Only type specifiers left: keep a default import if any, else drop.
      const def = head.match(/import\s+([A-Za-z_$][\w$]*)\s*,/);
      return def ? `${head.replace(/\s*,\s*$/, '')}${tail}` : '';
    });
}
