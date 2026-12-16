import fs from 'fs';
import path from 'path';
import { runProcess } from './processRunner';
import { INBOX, nowUid, safeUnlink, normalizeOutput, prepareInput, readOutputFile, ENV_INPUT_MAX } from './shared';
import type { LogStreamFn, NodeResult } from './types';

export async function runShell(code: string, input: any, variables: Record<string, any>, timeoutMs: number, onLog?: LogStreamFn): Promise<NodeResult> {
  if (process.platform === 'win32') throw new Error('Shell nodes are not supported on Windows workers — use Powershell or Batch instead');
  const uid = nowUid();
  const scriptPath = path.join(INBOX, `worker_sh_${uid}.sh`);
  const inputPath = path.join(INBOX, `worker_sh_${uid}.input`);
  const outputPath  = path.join(INBOX, `worker_sh_${uid}.output`);

  const envInput = prepareInput(input, inputPath, ENV_INPUT_MAX.shell, onLog);
  const varExports = Object.entries(variables)
    .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
    .map(([name, val]) => `export ${name}=${JSON.stringify(String(val))}`)
    .join('\n');

  // Output comes only from the file at $OUTPUT; echo goes to the log.
  const wrapped = `#!/usr/bin/env bash\nset -e\n${varExports}\nexport INPUT_FILE=${JSON.stringify(inputPath)}\nexport INPUT=${JSON.stringify(envInput)}\nexport OUTPUT=${JSON.stringify(outputPath)}\n${code}\n`;
  fs.writeFileSync(scriptPath, wrapped, 'utf8');
  try { fs.chmodSync(scriptPath, '755'); } catch {}

  try {
    const { exitCode, stderr } = await runProcess('bash', [scriptPath], { timeoutMs, onLog });
    if (exitCode !== 0) throw new Error(stderr || `Process exited with code ${exitCode}`);
    return { output: normalizeOutput(readOutputFile(outputPath)), variables: {} };
  } finally {
    safeUnlink(scriptPath); safeUnlink(inputPath); safeUnlink(outputPath);
  }
}
