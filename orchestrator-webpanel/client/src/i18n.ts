/*
 * Interface language. English is the source: its text is the key, so the code
 * stays readable and a missing translation shows English instead of a code.
 *
 *   tr('Delete {0}?', name)                 text
 *   trx('Add one in {0}.', <Link … />)      text around elements
 *   trMsg(error.message)                    messages written by the server
 *   trv(contract.status)                    values of a closed list
 *
 * The French dictionary (fr.ts) is a chunk of its own, loaded before the app
 * (main.tsx) and only when needed. Changing the language reloads the page: labels
 * held in module constants follow, and nothing has to subscribe to the language.
 */
import { Fragment, createElement, type ReactNode } from 'react';

export type Lang = 'en' | 'fr';
export type LangChoice = Lang | 'auto';
const KEY = 'orchestrator_lang';

const read = (): string | null => { try { return localStorage.getItem(KEY); } catch { return null; } };
const browserLang = (): Lang => (typeof navigator !== 'undefined' && /^fr\b/i.test(navigator.language ?? '') ? 'fr' : 'en');

const saved = read();
/** What the user chose; `auto` follows the browser. */
export const langChoice: LangChoice = saved === 'en' || saved === 'fr' ? saved : 'auto';
export const lang: Lang = langChoice === 'auto' ? browserLang() : langChoice;
/** For Intl and toLocale…: the browser's own regional format when it speaks the chosen language. */
export const locale: string = typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith(lang) ? navigator.language : lang;

let dict: Record<string, string> = {};
let server: Record<string, string> = {};
let values: Record<string, string> = {};
let patterns: Array<[RegExp, string]> = [];

export async function loadLang(): Promise<void> {
  document.documentElement.lang = lang;
  if (lang !== 'fr') return;
  const fr = await import('./fr');
  dict = fr.default;
  // The most specific sentence first: "Commit {0} not found" before "{0} not found".
  const literal = (k: string) => k.replace(/\{\d+\}/g, '').length;
  patterns = Object.entries(fr.server).filter(([k]) => k.includes('{0}')).sort(([a], [b]) => literal(b) - literal(a)).map(([k, v]) => [
    new RegExp('^' + k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d+\}/g, '([\\s\\S]*?)') + '$'), v,
  ]);
  server = fr.server;
  values = fr.values;
  dict = { ...fr.server, ...dict };
}

export function setLang(choice: LangChoice): void {
  try { if (choice === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, choice); } catch { /* storage unavailable */ }
  window.location.reload();
}

const fill = (s: string, args: unknown[]) => s.replace(/\{(\d+)\}/g, (m, i) => (+i < args.length ? String(args[+i] ?? '') : m));

export function tr(text: string, ...args: unknown[]): string {
  const s = Object.hasOwn(dict, text) ? dict[text] : text;
  return args.length ? fill(s, args) : s;
}

/** A value of a closed list (status, kind, severity…) as shown on screen; stored and sent values stay in English. */
export const trv = (value: string): string => (Object.hasOwn(values, value) ? values[value] : value);

export function trx(text: string, ...args: ReactNode[]): ReactNode {
  const parts = (Object.hasOwn(dict, text) ? dict[text] : text).split(/\{(\d+)\}/);
  return parts.map((p, i) => createElement(Fragment, { key: i }, i % 2 ? args[+p] : p));
}

/** A message composed by the server: known sentences are translated, anything else is shown as it came. */
export function trMsg(text: string): string {
  if (lang === 'en' || !text) return text;
  if (Object.hasOwn(dict, text)) return dict[text];
  for (const [re, to] of patterns) { const m = re.exec(text); if (m) return fill(to, m.slice(1).map(a => (Object.hasOwn(server, a) ? server[a] : a))); }
  return text;
}
