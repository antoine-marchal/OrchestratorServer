// Filesystem layout + small helpers shared by every language runtime.
import fs from 'fs';
import path from 'path';

export const WORK_DIR = process.env.ORCHESTRATOR_WORK_DIR || process.cwd();
export const EXECUTION_DIR = process.env.ORCHESTRATOR_EXECUTION_DIR || WORK_DIR;
// Scratch directory for generated wrapper scripts and their I/O sidecar files.
export const INBOX = path.join(WORK_DIR, 'inbox');
export const GROOVY_JAR = process.env.GROOVY_JAR || path.join(WORK_DIR, 'groovyExec.jar');

if (!fs.existsSync(INBOX)) fs.mkdirSync(INBOX, { recursive: true });
// Every job spawns with cwd=EXECUTION_DIR; a missing dir makes spawn fail with
// a misleading "spawn cmd.exe ENOENT". Create it up front.
try {
  if (!fs.existsSync(EXECUTION_DIR)) fs.mkdirSync(EXECUTION_DIR, { recursive: true });
} catch (e: any) {
  console.warn(`[worker] cannot create execution dir ${EXECUTION_DIR}: ${e?.message ?? e}`);
}

export function nowUid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

export function safeUnlink(f: string): void {
  try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch { /* non-fatal */ }
}

// Node input as the text handed to a script: strings as-is, anything else as
// JSON (String(obj) used to yield "[object Object]"), null/undefined as ''.
export function inputAsText(input: any): string {
  if (input === undefined || input === null) return '';
  return typeof input === 'string' ? input : JSON.stringify(input);
}

// Largest INPUT still exported as an environment variable. Windows caps one
// variable at 32767 chars and a cmd.exe line at 8191; Linux caps one env string
// at 128 KiB. Past these, INPUT is left empty and the script reads the full
// value from the file named by INPUT_FILE, which is always set.
export const ENV_INPUT_MAX = { powershell: 32_000, batch: 7_000, shell: 100_000 } as const;

// Write the input sidecar and return the value to export as INPUT ('' when too
// large, with a log line telling the user to read INPUT_FILE instead).
export function prepareInput(
  input: any,
  inputPath: string,
  max: number,
  onLog?: (type: 'log' | 'error', message: string) => void,
): string {
  const text = inputAsText(input);
  fs.writeFileSync(inputPath, text, 'utf8');
  if (text.length <= max) return text;
  onLog?.('log', `[worker] INPUT is ${text.length} chars (> ${max}): not exported as an environment variable — read it from INPUT_FILE`);
  return '';
}

// Read a node's value from its $OUTPUT file. stdout is the node's log and is
// never promoted to output: a chatty Write-Output/echo used to become the
// output and then overflow the next node's INPUT environment variable.
export function readOutputFile(outputPath: string): any {
  if (!fs.existsSync(outputPath)) return null;
  const raw = fs.readFileSync(outputPath, 'utf8').replace(/^﻿/, '').trim();
  try { return JSON.parse(raw); } catch { return raw; }
}

// Coerce a runner's raw output into a value: parse JSON when it looks like JSON,
// otherwise keep the trimmed string; empty becomes null.
export function normalizeOutput(v: any): any {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'string') {
    const t = v.trim();
    try { return JSON.parse(t); } catch { return t || null; }
  }
  return v;
}
