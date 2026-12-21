// The JavaScript a Playwright brick runs, script by script, so that one can be
// edited on its own.
//
// Generated code: the scripts are those of the steps, and saving regenerates the
// node. Code edited by hand: they are found in the code itself (the functions
// given to evaluate() and the like) and replaced in place, leaving the rest alone.
import { parse } from '@babel/parser';
import { hashCode, isCodeTweaked } from './mdmBrick';
import { generatePlaywrightCode, parseableCode, stepDef, type PlaywrightBrickConfig } from './playwrightBrick';

export interface PwScript {
  id: string;
  title: string;
  /** Where the script runs: in the page, or in the node. */
  side: 'page' | 'node';
  code: string;
  help?: string;
}

/** Syntax error of a node's code, or null. */
export function syntaxError(code: string): string | null {
  try {
    parse(parseableCode(code), { sourceType: 'module', plugins: ['typescript'], allowReturnOutsideFunction: true });
    return null;
  } catch (e) {
    const err = e as { message?: string; loc?: { line: number } };
    const line = err?.loc?.line ? code.split('\n')[err.loc.line - 1]?.trim() : '';
    return `${String(err?.message || e).replace(/\s*\(\d+:\d+\)$/, '')}${line ? ` — ${line.slice(0, 120)}` : ''}`;
  }
}

const PAGE_CALLS = new Set(['evaluate', 'evaluateAll', 'evaluateHandle', '$eval', '$$eval', 'waitForFunction', 'addInitScript']);
const NODE_SIDE = new Set(['code', 'assert']);

interface AstNode { type: string; start: number; end: number; [key: string]: unknown }
const isNode = (v: unknown): v is AstNode => !!v && typeof v === 'object' && typeof (v as AstNode).type === 'string';

/** Functions run in the page, as [start, end] offsets in `code`. */
function pageFunctions(code: string): { start: number; end: number; call: string }[] {
  let ast: unknown;
  try { ast = parse(parseableCode(code), { sourceType: 'module', plugins: ['typescript'], allowReturnOutsideFunction: true }).program; } catch { return []; }
  const found: { start: number; end: number; call: string }[] = [];
  const visit = (node: AstNode) => {
    let skip: unknown;
    if (node.type === 'CallExpression' && isNode(node.callee)) {
      const name = isNode(node.callee.property) ? String(node.callee.property.name ?? '') : '';
      const fn = PAGE_CALLS.has(name) && (node.arguments as AstNode[]).find(a => a.type === 'ArrowFunctionExpression' || a.type === 'FunctionExpression');
      if (fn) { found.push({ start: fn.start, end: fn.end, call: name }); skip = fn; }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key.endsWith('Comments')) continue;
      for (const child of Array.isArray(value) ? value : [value]) if (child !== skip && isNode(child)) visit(child);
    }
  };
  if (isNode(ast)) visit(ast);
  return found.sort((a, b) => a.start - b.start);
}

/** Indentation of the line `offset` is on. */
const indentAt = (code: string, offset: number) => /^[ \t]*/.exec(code.slice(code.lastIndexOf('\n', offset - 1) + 1))![0];
/** The indentation to take off the lines after the first, or '' when one of them does not have it. */
function commonIndent(text: string, indent: string): string {
  return text.split('\n').slice(1).every(l => !l.trim() || l.startsWith(indent)) ? indent : '';
}

export function listScripts(code: string, cfg: PlaywrightBrickConfig): PwScript[] {
  if (isCodeTweaked(code, cfg)) {
    return pageFunctions(code).map(({ start, end, call }, i) => {
      const before = code.slice(0, start).split('\n');
      // The generated comment above the step, when it is still there.
      const step = before.slice(-15).reverse().map(l => /^\s*\/\/ (\d+\. .+)$/.exec(l)?.[1]).find(Boolean);
      const text = code.slice(start, end);
      const pad = commonIndent(text, indentAt(code, start));
      return { id: String(i), side: 'page' as const, title: step || `${call}() · line ${before.length}`, code: pad ? text.split('\n' + pad).join('\n') : text };
    });
  }
  return cfg.steps.flatMap((s, i) => {
    const def = stepDef(s.type);
    return (def?.params || []).filter(p => p.kind === 'js').map(p => ({
      id: `${s.id}:${p.key}`, title: `${i + 1}. ${def!.label}${s.saveAs ? ` → ${s.saveAs}` : ''}${s.disabled ? ' (disabled)' : ''}`,
      side: NODE_SIDE.has(s.type) ? 'node' as const : 'page' as const, code: String(s.params[p.key] ?? ''), help: p.help,
    }));
  });
}

/** Node data once the edited scripts (by id) are put back. */
export function applyScripts(code: string, cfg: PlaywrightBrickConfig, edits: Record<string, string>): { code: string; playwright: PlaywrightBrickConfig } {
  if (isCodeTweaked(code, cfg)) {
    let out = code;
    pageFunctions(code).map((f, i) => ({ ...f, edit: edits[String(i)] })).reverse().forEach(({ start, end, edit }) => {
      if (edit === undefined) return;
      const pad = commonIndent(code.slice(start, end), indentAt(code, start));
      const text = edit.trim().replace(/;+$/, '');
      out = out.slice(0, start) + (pad ? text.replace(/\n(?=.)/g, '\n' + pad) : text) + out.slice(end);
    });
    return { code: out, playwright: cfg };
  }
  const steps = cfg.steps.map(s => {
    const params = { ...s.params };
    for (const p of stepDef(s.type)?.params || []) {
      const edit = p.kind === 'js' ? edits[`${s.id}:${p.key}`] : undefined;
      if (edit !== undefined) params[p.key] = edit;
    }
    return { ...s, params };
  });
  const next = { ...cfg, steps };
  const generated = generatePlaywrightCode(next);
  return { code: generated, playwright: { ...next, codeHash: hashCode(generated) } };
}
