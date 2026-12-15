import { describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { scriptModeFor, scriptModeForVersion, stripTypeOnlyImports } from '../src/domain/execution/nodeTypeScript';

describe('scriptModeForVersion', () => {
  it('uses native .mts on Node >= 22.18 / 23.6', () => {
    expect(scriptModeForVersion('v26.13.0')).toMatchObject({ ext: '.mts', typescript: true });
    expect(scriptModeForVersion('v22.18.0').args).not.toContain('--experimental-strip-types');
    expect(scriptModeForVersion('v23.6.0').args).not.toContain('--experimental-strip-types');
  });

  it('adds --experimental-strip-types on 22.6–22.17 and 23.0–23.5', () => {
    expect(scriptModeForVersion('v22.6.0').args).toContain('--experimental-strip-types');
    expect(scriptModeForVersion('v23.5.0\n').args).toContain('--experimental-strip-types');
  });

  it('falls back to plain .mjs on older or unknown Node', () => {
    expect(scriptModeForVersion('v20.11.0')).toEqual({ ext: '.mjs', args: [], typescript: false });
    expect(scriptModeForVersion('v22.5.1').ext).toBe('.mjs');
    expect(scriptModeForVersion(null).ext).toBe('.mjs');
  });

  it('honours ORCHESTRATOR_JS_TYPESCRIPT=false', () => {
    const old = process.env.ORCHESTRATOR_JS_TYPESCRIPT;
    process.env.ORCHESTRATOR_JS_TYPESCRIPT = 'false';
    try { expect(scriptModeFor(process.execPath).ext).toBe('.mjs'); }
    finally { if (old === undefined) delete process.env.ORCHESTRATOR_JS_TYPESCRIPT; else process.env.ORCHESTRATOR_JS_TYPESCRIPT = old; }
  });
});

describe('stripTypeOnlyImports', () => {
  it('removes type-only imports and inline type specifiers', () => {
    const out = stripTypeOnlyImports([
      "import type { A } from './a';",
      "export type { Z } from './z';",
      "import { type B, c } from 'pkg';",
      "import D, { type E } from 'd';",
      "import { type F } from 'f';",
      "import { g } from 'g';",
    ].join('\n'));
    expect(out).not.toMatch(/import type|export type/);
    expect(out).toContain("import { c } from 'pkg';");
    expect(out).toContain("import D from 'd';");
    expect(out).not.toContain("'f'");
    expect(out).toContain("import { g } from 'g';");
  });

  it('leaves plain JS untouched', () => {
    const js = "import fs from 'fs';\nimport { a, b as c } from 'x';\nconst type = 1;";
    expect(stripTypeOnlyImports(js)).toBe(js);
  });
});

describe('jsbackend script with TypeScript (real Node run)', () => {
  const mode = scriptModeFor(process.execPath);
  it.runIf(mode.typescript)('runs typed code mixed with JS in the wrapper', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-ts-'));
    const user = stripTypeOnlyImports([
      "import type { Stats } from 'fs';",
      'interface Item { name: string; qty: number }',
      'type Total = { total: number };',
      'const items: Item[] = input.map((n: string, i: number) => ({ name: n, qty: i + 1 }));',
      'function sum<T extends Item>(xs: T[]): number { return xs.reduce((a, x) => a + x.qty, 0); }',
      'const s: Stats | null = null;',
      'output = { total: sum(items), names: items.map(i => i.name) } satisfies Total & { names: string[] };',
      'counter = (counter as number) + 1;',
    ].join('\n'));
    const script = `let output = "";\nconst input = ${JSON.stringify(['a', 'b'])};\nimport fs from 'fs';\nlet counter = 41;\n${user}\nconsole.log(JSON.stringify({ output, counter }));\n`;
    const file = path.join(dir, `node_jsbackend${mode.ext}`);
    fs.writeFileSync(file, script, 'utf8');
    try {
      const out = execFileSync(process.execPath, [...mode.args, file], { encoding: 'utf8' });
      expect(JSON.parse(out)).toEqual({ output: { total: 3, names: ['a', 'b'] }, counter: 42 });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
