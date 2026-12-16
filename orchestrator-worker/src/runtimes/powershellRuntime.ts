import fs from 'fs';
import path from 'path';
import { runProcess } from './processRunner';
import { INBOX, nowUid, safeUnlink, normalizeOutput, prepareInput, readOutputFile, ENV_INPUT_MAX } from './shared';
import type { LogStreamFn, NodeResult } from './types';

// PowerShell single-quoted literal: no $/backtick interpolation, ' doubled.
const psLiteral = (s: string) => `'${s.replace(/'/g, "''")}'`;

export async function runPowershell(code: string, input: any, variables: Record<string, any>, timeoutMs: number, onLog?: LogStreamFn): Promise<NodeResult> {
  const uid = nowUid();
  const scriptPath = path.join(INBOX, `worker_ps_${uid}.ps1`);
  const inputPath = path.join(INBOX, `worker_ps_${uid}.input`);
  const outputPath = path.join(INBOX, `worker_ps_${uid}.output`);
  const variablesPath = path.join(INBOX, `worker_ps_${uid}.variables.json`);

  fs.writeFileSync(variablesPath, JSON.stringify(variables), 'utf8');
  const envInput = prepareInput(input, inputPath, ENV_INPUT_MAX.powershell, onLog);
  const varNames = Object.keys(variables);

  const varLoad = varNames.length > 0
    ? `$__variablesJson = Get-Content -LiteralPath ${psLiteral(variablesPath)} -Raw | ConvertFrom-Json\n` + varNames.map(n => `$${n} = $__variablesJson.${n}`).join('\n')
    : '';
  const varCapture = varNames.length > 0
    ? `$__captured = @{\n${varNames.map(n => `    '${n}' = $${n}`).join('\n')}\n}\n$__captured | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath ${psLiteral(variablesPath)}`
    : '';

  // The node's output is whatever the script writes to the file at $env:OUTPUT.
  // stdout (Write-Output, Write-Host, …) is streamed as the log only.
  const wrapped = `${varLoad}
$env:INPUT_FILE=${psLiteral(inputPath)}
$env:INPUT=${psLiteral(envInput)}
$env:OUTPUT=${psLiteral(outputPath)}
${code}
${varCapture}
`;

  fs.writeFileSync(scriptPath, wrapped, 'utf8');
  try {
    const cmd = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
    const { exitCode, stderr } = await runProcess(cmd, ['-ExecutionPolicy', 'Bypass', '-NonInteractive', '-File', scriptPath], { timeoutMs, onLog, shell: true });
    if (exitCode !== 0) throw new Error(stderr || `Process exited with code ${exitCode}`);

    const output = readOutputFile(outputPath);
    let updatedVars: Record<string, any> = {};
    if (fs.existsSync(variablesPath)) {
      try { updatedVars = JSON.parse(fs.readFileSync(variablesPath, 'utf8')); } catch { }
    }
    return { output: normalizeOutput(output), variables: updatedVars };
  } finally {
    safeUnlink(scriptPath); safeUnlink(inputPath); safeUnlink(outputPath); safeUnlink(variablesPath);
  }
}
