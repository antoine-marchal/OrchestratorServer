import { beforeAll, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { inflateRawSync, crc32 } from 'zlib';

// Before the imports below: the modules read these when they load.
const { TMP, EXEC } = await vi.hoisted(async () => {
  const [{ mkdtempSync, mkdirSync }, { tmpdir }, { join }] = [await import('fs'), await import('os'), await import('path')];
  const TMP = mkdtempSync(join(tmpdir(), 'orch-out-'));
  const EXEC = join(TMP, 'exec');
  mkdirSync(EXEC);
  process.env.ORCHESTRATOR_WORK_DIR = TMP;
  process.env.ORCHESTRATOR_EXECUTION_DIR = EXEC;
  delete process.env.MONGO_URI;
  return { TMP, EXEC };
});

import { connectDB, getCollection } from '../src/data/db/index';
import { artifactChunks, gcArtifacts, putArtifactStream } from '../src/domain/execution/artifactStore';
import { collectOutputs, declareOutputs, deleteOutputs, getOutputs, removeOutputs, toOutputPatterns } from '../src/domain/execution/executionOutputs';
import { listFolder, normalizeOutputPattern, outputPatternRegex, scanOutputs } from '../src/domain/execution/outputScan';
import { jobLogBuffers } from '../src/domain/execution/nodeExecutor';
import { zipArchive } from '../src/domain/execution/zipStream';

const write = (rel: string, body: string | Buffer = rel, root = EXEC) => {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, body);
  return abs;
};
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const read = async (id: string) => { const parts: Buffer[] = []; for await (const c of artifactChunks(id)) parts.push(c); return Buffer.concat(parts); };
const scan = (root: string, patterns: string[], more = {}) => scanOutputs({ root, patterns, since: 0, maxFiles: 100, maxBytes: 1e9, ...more });
const names = async (root: string, ...patterns: string[]) => (await scan(root, patterns)).files.map(f => f.name);

beforeAll(async () => { await connectDB(); });

describe('output paths', () => {
  it('accepts relative paths only', () => {
    expect(normalizeOutputPattern(' out\\sub/ ')).toBe('out/sub');
    expect(normalizeOutputPattern('./a')).toBe('a');
    for (const bad of ['', '/etc', 'C:\\x', '../x', 'a/../../b', '.', 3, null]) expect(normalizeOutputPattern(bad)).toBeNull();
    expect(toOutputPatterns(['a/', 'a', 'b'])).toEqual(['a', 'b']);
    expect(() => toOutputPatterns(['..'])).toThrow(/Invalid output path/);
  });

  it('matches names, folders and globs', () => {
    const m = (p: string, f: string) => outputPatternRegex(p).test(f);
    expect(m('out', 'out/a/b.txt')).toBe(true);
    expect(m('out', 'outside.txt')).toBe(false);
    expect(m('*.csv', 'a.csv')).toBe(true);
    expect(m('*.csv', 'x/a.csv')).toBe(false);
    expect(m('**/*.csv', 'a.csv')).toBe(true);
    expect(m('**/*.csv', 'x/y/a.csv')).toBe(true);
    expect(m('a?.(1).txt', 'ab.(1).txt')).toBe(true);
    expect(m('a.txt', 'abtxt')).toBe(false);
  });
});

describe('scan', () => {
  const root = path.join(TMP, 'scan');
  beforeAll(() => {
    for (const f of ['a.csv', 'out/b.csv', 'out/deep/c.txt', '.env', '.hidden/x.txt', 'node_modules/m/i.js', 'data/flows.db', 'out/x.orch-12-ab.tmp']) write(f, f, root);
  });

  it('takes folders whole, and leaves out what is hidden, internal or protected', async () => {
    expect(await names(root, 'out')).toEqual(['out/b.csv', 'out/deep/c.txt']);
    expect(await names(root, '**')).toEqual(['a.csv', 'data/flows.db', 'out/b.csv', 'out/deep/c.txt']);
    expect((await scan(root, ['**', 'data', 'data/flows.db'], { protect: [path.join(root, 'data')] })).files.map(f => f.name)).not.toContain('data/flows.db');
    expect(await names(root, '.env')).toEqual([]);
    expect(await names(root, '.hidden')).toEqual(['.hidden/x.txt']);
    expect(await names(root, 'node_modules/m')).toEqual(['node_modules/m/i.js']);
  });

  it('reports what matched nothing, what the run did not write, and what is over the limits', async () => {
    expect((await scan(root, ['nope', 'out'])).unmatched).toEqual(['nope']);
    const old = await scan(root, ['out'], { since: Date.now() + 60_000 });
    expect([old.files.length, old.unchanged, old.unmatched]).toEqual([0, 2, []]);
    expect((await scan(root, ['out'], { maxFiles: 1 })).over).toHaveLength(1);
    expect((await scan(root, ['out'], { maxBytes: 10 })).files).toHaveLength(1);
  });

  it('does not claim the files of a run that ended just before, unless times are rounded', async () => {
    const dir = path.join(TMP, 'times'); const file = write('f.txt', 'f', dir);
    const at = fs.statSync(file).ctimeMs;
    if (at % 1000) expect((await scan(dir, ['f.txt'], { since: at + 100 })).unchanged).toBe(1);
    const rounded = (Math.ceil(Date.now() / 1000) + 10) * 1000; // later than ctime, which cannot be set
    fs.utimesSync(file, rounded / 1000, rounded / 1000);
    expect((await scan(dir, ['f.txt'], { since: rounded + 1500 })).files).toHaveLength(1);
    expect((await scan(dir, ['f.txt'], { since: rounded + 2500 })).files).toHaveLength(0);
  });

  it('leaves out input artifacts the run did not change', async () => {
    const dir = path.join(TMP, 'inputs');
    const st = fs.statSync(write('in.txt', 'in', dir)); write('changed.txt', 'new', dir);
    write('.orchestrator-artifacts.json', JSON.stringify({ files: { 'in.txt': { size: st.size, mtimeMs: st.mtimeMs }, 'changed.txt': { size: 1, mtimeMs: 1 } } }), dir);
    expect(await names(dir, '**')).toEqual(['changed.txt']);
  });

  it('never leaves the folder through a link', async () => {
    const dir = path.join(TMP, 'links'); const secret = path.join(TMP, 'secret');
    write('s.txt', 's', secret); fs.mkdirSync(dir);
    fs.symlinkSync(secret, path.join(dir, 'link'), 'junction');
    expect(await names(dir, 'link', 'link/s.txt', '**')).toEqual([]);
    expect(await listFolder(dir, 'link')).toBeNull();
    expect(await listFolder(dir, '../secret')).toBeNull();
  });

  it('lists one level, folders first', async () => {
    const l = await listFolder(root, '', [path.join(root, 'data')]);
    expect(l!.entries.map(e => e.name)).toEqual(['node_modules', 'out', 'a.csv']);
  });
});

describe('storage', () => {
  it('streams bodies of any size, once, and refuses what does not match', async () => {
    for (const size of [0, 10, 8 * 1024 * 1024, 20 * 1024 * 1024 + 3]) {
      const body = crypto.randomBytes(size); const file = write('big.bin', body);
      await Promise.all([1, 2].map(() => putArtifactStream(fs.createReadStream(file), sha(body), size)));
      expect((await read(sha(body))).equals(body)).toBe(true);
    }
    const file = write('bad.bin', crypto.randomBytes(9 * 1024 * 1024));
    const wrong = 'a'.repeat(64);
    await expect(putArtifactStream(fs.createReadStream(file), wrong, 9 * 1024 * 1024)).rejects.toThrow(/changed/);
    expect(await getCollection('artifact_chunks').count({ sha: wrong })).toBe(0);
  });

  it('saves the files of a run with it, keeps them from GC, then lets them go', async () => {
    const exec = await getCollection('executions').insert({ flowId: 'f', status: 'RUNNING' });
    write('old/before.txt'); const past = new Date(Date.now() - 3600_000);
    fs.utimesSync(path.join(EXEC, 'old/before.txt'), past, past);
    write('run/a.txt', 'same'); write('run/sub/b.txt', 'same'); write('run/c.txt', 'other');
    await collectOutputs({ execId: exec._id, patterns: ['run', 'missing.txt'], startedAt: Date.now() - 1000, workerId: null, jobId: 'job1', stopped: () => false });

    expect((await getOutputs(exec._id)).map(f => f.name)).toEqual(['run/a.txt', 'run/c.txt', 'run/sub/b.txt']);
    expect((await getCollection('executions').findOne({ _id: exec._id })).outputFiles).toEqual({ count: 3, size: 13 });
    const log = JSON.stringify(jobLogBuffers.get('job1'));
    expect(log).toContain('3 file(s) saved'); expect(log).toContain('missing.txt');

    const [a, c] = await getOutputs(exec._id);
    await gcArtifacts(0);
    expect((await read(a.sha)).toString()).toBe('same');

    // Same body under two names: it goes with the last one.
    await removeOutputs(exec._id, ['run/a.txt'], []); await gcArtifacts(0);
    expect((await read(a.sha)).toString()).toBe('same');
    await removeOutputs(exec._id, [], ['run/sub']); await gcArtifacts(0);
    expect(await getCollection('artifact_blobs').findOne({ _id: a.sha })).toBeNull();
    expect((await getCollection('executions').findOne({ _id: exec._id })).outputFiles).toEqual({ count: 1, size: 5 });

    await deleteOutputs([exec._id]); await gcArtifacts(0);
    expect(await getCollection('artifact_blobs').findOne({ _id: c.sha })).toBeNull();
    expect(await getOutputs(exec._id)).toEqual([]);
  });

  it('refuses a manifest naming anything outside the folder', async () => {
    const ok = { name: 'a', sha: 'b'.repeat(64), size: 1 };
    await expect(declareOutputs('x', [{ ...ok, name: '../a' }])).rejects.toThrow(/invalid/);
    await expect(declareOutputs('x', [{ ...ok, sha: 'zz' }])).rejects.toThrow(/invalid/);
    await expect(declareOutputs('x', [{ ...ok, size: -1 }])).rejects.toThrow(/invalid/);
    expect(await declareOutputs('x', [ok])).toEqual([ok.sha]);
  });
});

describe('archive', () => {
  it('is a readable ZIP', async () => {
    const files = [{ name: 'dossier/é.txt', body: Buffer.from('hello '.repeat(500)) }, { name: 'empty', body: Buffer.alloc(0) }];
    const parts: Buffer[] = [];
    for await (const b of zipArchive(files.map(f => ({ name: f.name, size: f.body.length, body: async function* () { yield f.body; } })))) parts.push(b);
    const zip = Buffer.concat(parts);
    const end = zip.length - 22;
    expect([zip.readUInt32LE(end), zip.readUInt16LE(end + 10)]).toEqual([0x06054b50, 2]);
    let at = zip.readUInt32LE(end + 16);
    for (const f of files) {
      expect(zip.readUInt32LE(at)).toBe(0x02014b50);
      const [crc, packed, size, n, start] = [zip.readUInt32LE(at + 16), zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 24), zip.readUInt16LE(at + 28), zip.readUInt32LE(at + 42)];
      expect(zip.subarray(at + 46, at + 46 + n).toString()).toBe(f.name);
      const body = inflateRawSync(zip.subarray(start + 30 + n, start + 30 + n + packed));
      expect(body.equals(f.body)).toBe(true);
      expect([crc, size]).toEqual([crc32(f.body), f.body.length]);
      at += 46 + n;
    }
    expect(at).toBe(end);
  });

  it('fails rather than sending a truncated file', async () => {
    const broken = zipArchive([{ name: 'a', size: 5, body: async function* () { yield Buffer.from('abc'); } }]);
    await expect((async () => { for await (const chunk of broken) void chunk; })()).rejects.toThrow(/incomplete/);
  });
});
