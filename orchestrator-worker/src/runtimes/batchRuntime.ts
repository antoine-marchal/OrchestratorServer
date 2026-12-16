import fs from 'fs';
import path from 'path';
import { runProcess } from './processRunner';
import { INBOX, nowUid, safeUnlink, normalizeOutput, prepareInput, readOutputFile, ENV_INPUT_MAX } from './shared';
import type { LogStreamFn, NodeResult } from './types';

export async function runBatch(code: string, input: any, variables: Record<string, any>, timeoutMs: number, onLog?: LogStreamFn): Promise<NodeResult> {
  if (process.platform !== 'win32') throw new Error('Batch nodes only supported on Windows');
  const uid = nowUid();
  const scriptPath = path.join(INBOX, `worker_bat_${uid}.bat`);
  const inputPath = path.join(INBOX, `worker_bat_${uid}.input`);
  const outputPath = path.join(INBOX, `worker_bat_${uid}.output`);

  const inputVar = prepareInput(input, inputPath, ENV_INPUT_MAX.batch, onLog).replace(/\\"/g, '\\\\\\"');
  const variableEnvVars = Object.entries(variables)
    .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
    .map(([name, val]) => `set ${name}=${String(val).replace(/"/g, '\\"')}`)
    .join('\r\n');

  // Output comes only from the file at %OUTPUT%; echo goes to the log.
  const wrapped = `@echo off\r\n${variableEnvVars}\r\nset INPUT_FILE=${inputPath}\r\nset INPUT="${inputVar}"\r\nset OUTPUT="${outputPath}"\r\n${code}\r\n`;
  fs.writeFileSync(scriptPath, wrapped, 'utf8');
  try {
    const { exitCode, stderr } = await runProcess('cmd.exe', ['/c', scriptPath], { timeoutMs, onLog });
    if (exitCode !== 0) throw new Error(stderr || `Process exited with code ${exitCode}`);
    return { output: normalizeOutput(readOutputFile(outputPath)), variables: {} };
  } finally {
    safeUnlink(scriptPath); safeUnlink(inputPath); safeUnlink(outputPath);
  }
}
