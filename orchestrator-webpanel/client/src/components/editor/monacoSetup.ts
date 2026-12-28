// Monaco and Prettier set-up shared by the code editors (node code, Playwright scripts).
import { tr } from '../../i18n';
import { secretsApi } from '../../api';
import prettier from 'prettier/standalone';
import parserBabel from 'prettier/plugins/babel';
import pluginEstree from 'prettier/plugins/estree';
import { parseExpression } from '@babel/parser';

// Ambient declarations for what the jsbackend wrapper injects, so hovers and
// completions know them. Flow variables are dynamic, hence semantic checks
// stay off (see configureTypeScript): only syntax errors are reported.
const JSBACKEND_LIB = `declare const input: any;
declare let output: any;
`;

let secretNames: { at: number; names: Promise<string[]> } | null = null;
/** Names of the secrets, read again after a minute. Empty when the user may not list them. */
function listSecretNames(): Promise<string[]> {
  if (!secretNames || Date.now() - secretNames.at > 60_000) {
    secretNames = { at: Date.now(), names: secretsApi.list<any>().then(d => [...new Set<string>((Array.isArray(d) ? d : d.secrets ?? []).map((s: any) => s.name))].filter(n => /^\w+$/.test(n)).sort()).catch(() => []) };
  }
  return secretNames.names;
}

let secretsRegistered = false;
/** Suggest ${{ secrets.NAME }} in every language a node can be written in. */
export function registerSecretCompletions(monaco: any): void {
  if (secretsRegistered) return;
  secretsRegistered = true;
  monaco.languages.registerCompletionItemProvider(['javascript', 'typescript', 'java', 'bat', 'powershell', 'python', 'shell', 'plaintext'], {
    triggerCharacters: ['{', '.'],
    provideCompletionItems: async (model: any, position: any) => {
      const line: string = model.getLineContent(position.lineNumber);
      const typed = /(\$\{?\{?\s*)?(secrets\.)?\w*$/.exec(line.slice(0, position.column - 1))![0];
      if (!/^\$|^s/i.test(typed)) return { suggestions: [] };
      const closing = /^\s*\}{0,2}/.exec(line.slice(position.column - 1))![0];
      const range = {
        startLineNumber: position.lineNumber, endLineNumber: position.lineNumber,
        startColumn: position.column - typed.length, endColumn: position.column + (typed.startsWith('$') && closing.includes('}') ? closing.length : 0),
      };
      return { suggestions: (await listSecretNames()).map(name => ({
        label: { label: `secrets.${name}`, description: tr('secret') }, kind: monaco.languages.CompletionItemKind.Constant,
        insertText: `\${{ secrets.${name} }}`, filterText: `\${{ secrets.${name} }}`, sortText: `1${name}`, range,
      })) };
    },
  });
}

let tsConfigured = false;
export function configureTypeScript(monaco: any): void {
  if (tsConfigured) return;
  const ts = monaco.typescript ?? monaco.languages?.typescript;
  if (!ts?.typescriptDefaults) return;
  tsConfigured = true;
  ts.typescriptDefaults.setCompilerOptions({
    ...ts.typescriptDefaults.getCompilerOptions(),
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.NodeJs,
    allowNonTsExtensions: true,
    strict: false,
    noEmit: true,
    esModuleInterop: true,
  });
  // Semantic validation would flag injected flow variables and unresolved
  // packages; the runtime never type-checks either. Keep syntax errors only.
  ts.typescriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
  ts.typescriptDefaults.addExtraLib(JSBACKEND_LIB, 'file:///orchestrator/jsbackend-globals.d.ts');
}

// Monaco cannot read CSS variables, so the Terminal Cobalt theme is built from
// the computed tokens of the current theme when the editor mounts.
export function defineTerminalCobaltTheme(monaco: any, mode: 'dark' | 'light'): string {
  const css = getComputedStyle(document.documentElement);
  const hex = (name: string, fallback: string) => {
    const v = css.getPropertyValue(name).trim();
    return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
  };
  const dark = mode === 'dark';
  const bg = hex('--bg-2', dark ? '#0E141C' : '#FAFAF7');
  const text = hex('--text', dark ? '#E6ECF2' : '#0E1116');
  const text2 = hex('--text-2', dark ? '#A6B0BD' : '#424A56');
  const text3 = hex('--text-3', dark ? '#6E7889' : '#6A7280');
  const mute = hex('--text-mute', dark ? '#4A5365' : '#9AA1AB');
  const hi = hex('--surface-hi', dark ? '#18202C' : '#F1F1EC');
  const surface = hex('--surface', dark ? '#10161F' : '#FFFFFF');
  const accent = hex('--accent', '#1972DB');
  const name = dark ? 'terminal-cobalt-dark' : 'terminal-cobalt-light';
  monaco.editor.defineTheme(name, {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [{ token: 'comment', foreground: text3.slice(1), fontStyle: 'italic' }],
    colors: {
      'editor.background': bg,
      'editor.foreground': text,
      'editorLineNumber.foreground': mute,
      'editorLineNumber.activeForeground': text2,
      'editor.lineHighlightBackground': hi,
      'editor.lineHighlightBorder': hi,
      'editorCursor.foreground': accent,
      'editor.selectionBackground': accent + '55',
      'editor.inactiveSelectionBackground': accent + '30',
      'editorIndentGuide.background1': hi,
      'editorWidget.background': surface,
      'editorSuggestWidget.background': surface,
      'editorSuggestWidget.selectedBackground': hi,
      'editorGutter.background': bg,
      'minimap.background': bg,
      'scrollbarSlider.background': text3 + '33',
      'scrollbarSlider.hoverBackground': text3 + '55',
      'focusBorder': accent + '80',
    },
  });
  return name;
}

export async function prettierFormat(code: string, language: string): Promise<string> {
  if (language === 'jsbackend') {
    // TypeScript parser (lazy-loaded) — also accepts plain JS.
    const parserTs = await import('prettier/plugins/typescript');
    return prettier.format(code, { parser: 'typescript', plugins: [parserTs, pluginEstree] });
  }
  return prettier.format(code, { parser: 'babel', plugins: [parserBabel, pluginEstree] });
}

/**
 * Format a fragment: an expression, a function, or statements that may hold a
 * top-level return. Secret placeholders are not JavaScript, so they go through
 * as identifiers.
 */
export async function formatSnippet(source: string): Promise<string> {
  const code = source.trim();
  if (!code) return '';
  const secrets: string[] = [];
  const masked = code.replace(/\$\{\{\s*secrets\.\w+\s*\}\}/g, m => `__secret_${secrets.push(m) - 1}__`);
  const unmask = (s: string) => s.replace(/__secret_(\d+)__/g, (_, i) => secrets[Number(i)]);
  const isExpression = (s: string) => {
    try { parseExpression(s, { plugins: ['typescript'], allowAwaitOutsideFunction: true }); return true; } catch { return false; }
  };
  const run = async (s: string) => (await prettier.format(s, { parser: 'babel-ts', plugins: [parserBabel, pluginEstree] })).trim();

  const bare = masked.replace(/;+$/, '');
  if (!isExpression(bare)) return unmask(await run(masked));
  // Parenthesised, an object or an anonymous function is not taken for a statement.
  let out = (await run(`(${bare}\n)`)).replace(/;$/, '');
  if (/^\((\{|(async )?function)/.test(out) && out.endsWith(')') && isExpression(out.slice(1, -1))) out = out.slice(1, -1);
  if (!isExpression(out)) throw new Error(tr('This expression could not be formatted'));
  return unmask(out);
}
