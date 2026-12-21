import { afterEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { extractPlaywright, isEmbeddedNode, nodeChildEnv, shippedPlaywright } from '../src/domain/execution/playwrightRuntime';

const root = path.resolve(__dirname, '../../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-runtime-'));
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('Playwright runtime', () => {
  it('extracts the bundle once', () => {
    const bundle = path.join(tmp, 'bundle');
    fs.mkdirSync(path.join(bundle, 'node_modules', 'playwright'), { recursive: true });
    fs.writeFileSync(path.join(bundle, 'bundle.json'), JSON.stringify({ id: '1-a' }));
    fs.writeFileSync(path.join(bundle, 'node_modules', 'playwright', 'index.js'), 'module.exports = 1;');
    const target = extractPlaywright(bundle, tmp);
    const file = path.join(target, 'node_modules', 'playwright', 'index.js');
    expect(fs.readFileSync(file, 'utf8')).toBe('module.exports = 1;');
    fs.writeFileSync(file, 'kept');
    expect(extractPlaywright(bundle, tmp)).toBe(target);
    expect(fs.readFileSync(file, 'utf8')).toBe('kept');
    expect(fs.readdirSync(path.dirname(target))).toEqual(['1-a']); // no temporary copy left behind
  });

  it('resolves only Playwright, from node_modules when running from source', () => {
    expect(shippedPlaywright('playwright')).toMatch(/playwright[\\/]index\.js$/);
    expect(shippedPlaywright('express')).toBeNull();
    expect(isEmbeddedNode(process.execPath)).toBe(false);
    expect(nodeChildEnv(process.execPath)).toBeUndefined();
  });

  it('is the same in the worker and the server', () => {
    const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n').split('\n').slice(1).join('\n');
    expect(read('orchestrator-worker/src/runtimes/playwrightRuntime.ts')).toBe(read('orchestrator-webpanel/server/src/domain/execution/playwrightRuntime.ts'));
  });
});
