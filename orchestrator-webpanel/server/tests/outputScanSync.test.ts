import { expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

// The server and the worker are separate packages: each has its own copy.
it('server and worker scan output files the same way', () => {
  const read = (p: string) => fs.readFileSync(path.resolve(__dirname, p), 'utf8').replace(/\r\n/g, '\n');
  expect(read('../../../orchestrator-worker/src/jobs/outputScan.ts')).toBe(read('../src/domain/execution/outputScan.ts'));
});
