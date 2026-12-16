import { describe, it, expect, beforeAll } from 'vitest';
import os from 'os';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'orch-folders-'));
process.env.ORCHESTRATOR_WORK_DIR = TMP;
delete process.env.MONGO_URI;

import { connectDB, getCollection } from '../src/data/db/index';
import {
  putArtifactBuffer, findMissingShas, packHeader, parsePack, putArtifactPack,
  putArtifactManifest, getArtifactManifest, serverBodySource,
} from '../src/domain/execution/artifactStore';
import { commitFlowState, flowFieldsAtCommit, activeRef } from '../src/infra/git/flowCommit';
import { getObject, getRef } from '../src/infra/git/gitStore';
import { parseCommit, parseTree } from '../src/infra/git/gitObjects';
import { ArtifactDeployer } from '../src/domain/execution/artifactDeploy';

const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const pack = (bodies: Buffer[]) => Buffer.concat(bodies.flatMap((b) => [packHeader(sha(b), b.length), b]));

beforeAll(async () => { await connectDB(); });

describe('artifact pack + missing', () => {
  it('stores every body of a pack and reports nothing missing afterwards', async () => {
    const a = Buffer.from('alpha'), b = Buffer.alloc(3000, 9), empty = Buffer.alloc(0);
    expect((await findMissingShas([sha(a), sha(b), sha(empty)])).length).toBe(3);
    expect(await putArtifactPack(pack([a, b, empty]))).toBe(3);
    expect(await findMissingShas([sha(a), sha(b), sha(empty), 'f'.repeat(64)])).toEqual(['f'.repeat(64)]);
    expect([...parsePack(pack([a]))][0].data.toString()).toBe('alpha');
  });

  it('rejects a body that does not match its declared sha', async () => {
    const lie = Buffer.concat([packHeader('0'.repeat(64), 3), Buffer.from('abc')]);
    await expect(putArtifactPack(lie)).rejects.toThrow(/sha mismatch/);
  });

  it('gives a manifest the same id whatever the entry order', async () => {
    const x = { name: 'b/x', sha: '1'.repeat(64) }, y = { name: 'a', sha: '2'.repeat(64) };
    const id1 = await putArtifactManifest([x, y]);
    const id2 = await putArtifactManifest([y, x]);
    expect(id1).toBe(id2);
    expect((await getArtifactManifest(id1))!.map((e) => e.name)).toEqual(['a', 'b/x']);
  });
});

describe('folders in git', () => {
  it('commits nested artifact paths as nested trees and reads them back as refs', async () => {
    const files: Record<string, Buffer> = {
      'root.txt': Buffer.from('root'),
      'lib/a.js': Buffer.from('a'),
      'lib/sub/b.js': Buffer.from('b'),
      'node_modules/@scope/pkg/index.js': Buffer.from('module.exports=1'),
    };
    const artifacts = [];
    for (const [name, body] of Object.entries(files)) artifacts.push({ name, ...(await putArtifactBuffer(body)) });
    const flowId = 'flow-folders';
    await getCollection('flows').insert({ _id: flowId, name: 'f', namespace: 'default', nodes: [], edges: [], artifacts, activeBranch: 'main' });

    const commitSha = await commitFlowState(flowId, { login: 't' }, 'folders');
    const tree = parseTree((await getObject(flowId, parseCommit((await getObject(flowId, commitSha!))!.data).tree))!.data);
    const art = parseTree((await getObject(flowId, tree.find((e) => e.name === 'artifacts')!.sha))!.data);
    expect(art.map((e) => `${e.mode}:${e.name}`).sort()).toEqual(['100644:root.txt', '40000:lib', '40000:node_modules']);

    const fields = await flowFieldsAtCommit(flowId, (await getRef(flowId, activeRef({ activeBranch: 'main' })))!);
    const byName = Object.fromEntries(fields.artifacts.map((a) => [a.name, a.sha]));
    for (const [name, body] of Object.entries(files)) expect(byName[name]).toBe(sha(body));

    // An unchanged save is a no-op (no artifact bytes involved).
    expect(await commitFlowState(flowId, { login: 't' }, 'again')).toBeNull();
  });
});

describe('ArtifactDeployer', () => {
  const dir = path.join(TMP, 'exec');
  const bodies: Record<string, Buffer> = { 'x.txt': Buffer.from('x1'), 'deep/a/b.txt': Buffer.from('b1'), 'deep/c.txt': Buffer.from('c1') };
  const refs = () => Object.entries(bodies).map(([name, b]) => ({ name, sha: sha(b), size: b.length }));

  beforeAll(async () => { for (const b of Object.values(bodies)) await putArtifactBuffer(b); });

  it('writes missing files, then reuses them without fetching', async () => {
    const d = new ArtifactDeployer(dir, false);
    const s1 = await d.deploy(refs(), 'run1', serverBodySource);
    expect(s1).toMatchObject({ total: 3, written: 3, reused: 0, failed: 0 });
    expect(fs.readFileSync(path.join(dir, 'deep/a/b.txt'), 'utf8')).toBe('b1');

    let fetched = 0;
    const counting: typeof serverBodySource = async (needs, sink) => { fetched += needs.length; await serverBodySource(needs, sink); };
    const s2 = await new ArtifactDeployer(dir, false).deploy(refs(), 'run2', counting); // fresh instance: reads the on-disk cache
    expect(s2).toMatchObject({ written: 0, reused: 3 });
    expect(fetched).toBe(0);
  });

  it('rewrites a file whose content changed on disk', async () => {
    fs.writeFileSync(path.join(dir, 'x.txt'), 'tampered');
    const s = await new ArtifactDeployer(dir, false).deploy(refs(), null, serverBodySource);
    expect(s).toMatchObject({ written: 1, reused: 2 });
    expect(fs.readFileSync(path.join(dir, 'x.txt'), 'utf8')).toBe('x1');
  });

  it('only deletes files once no holder needs them, and prunes emptied folders', async () => {
    const d = new ArtifactDeployer(dir, false);
    await d.deploy(refs(), 'A', serverBodySource);
    await d.deploy(refs().filter((r) => r.name === 'deep/c.txt'), 'B', serverBodySource);
    d.release('A');
    expect(fs.existsSync(path.join(dir, 'x.txt'))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'deep/a'))).toBe(false); // emptied → pruned
    expect(fs.existsSync(path.join(dir, 'deep/c.txt'))).toBe(true); // still held by B
    d.release('B');
    expect(fs.existsSync(path.join(dir, 'deep'))).toBe(false);
    expect(fs.existsSync(dir)).toBe(true); // root kept
  });

  it('keeps everything in keep mode', async () => {
    const d = new ArtifactDeployer(dir, true);
    await d.deploy(refs(), 'K', serverBodySource);
    d.release('K');
    expect(fs.existsSync(path.join(dir, 'deep/a/b.txt'))).toBe(true);
  });

  it('refuses paths escaping the target dir', async () => {
    const s = await new ArtifactDeployer(dir, false).deploy([{ name: '../evil.txt', sha: sha(bodies['x.txt']) }], null, serverBodySource);
    expect(s.total).toBe(0);
    expect(fs.existsSync(path.join(TMP, 'evil.txt'))).toBe(false);
  });
});
