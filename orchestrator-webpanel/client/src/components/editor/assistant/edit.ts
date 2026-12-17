import { jsonrepair } from 'jsonrepair';

/*
 * Harness profiles. Small local models (≤ 14B) lose long rule lists and break
 * JSON when whole scripts are escaped inside strings: the compact profile sends
 * fewer rules, asks for scripts in their own fenced blocks and allows one more
 * correction. Large models keep the full rule set.
 */
export type Profile = 'compact' | 'full';
export type ProfileSetting = 'auto' | Profile;

export function detectProfile(model: string): Profile {
  const id = model.toLowerCase();
  if (/\b(?:nano|tiny|mini|small|lite)\b|[-_](?:nano|tiny|mini|small)\b/.test(id)) return 'compact';
  if (/medium|large|\bmax\b|gpt-4|gpt-5|claude|opus|sonnet|gemini|deepseek-(?:v3|r1)(?!.*distill)/.test(id)) return 'full';
  // Mixture of experts such as 30b-a3b: the total size drives instruction following.
  const sizes = [...id.matchAll(/(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)\s*b(?![a-z])/g)].map(m => Number(m[1]));
  if (sizes.length) return Math.max(...sizes) <= 14 ? 'compact' : 'full';
  return 'full';
}

export function resolveProfile(setting: ProfileSetting | undefined, model: string): Profile {
  return setting === 'compact' || setting === 'full' ? setting : detectProfile(model);
}

type Block = { info: string; body: string };

function blocks(text: string): Block[] {
  return [...text.matchAll(/^[ \t]*```([^\n`]*)\n([\s\S]*?)\r?\n[ \t]*```[ \t]*\r?$/gm)]
    .map(m => ({ info: m[1].trim(), body: m[2] }));
}

/** Script blocks are tagged with the node id: ```jsbackend fetch_data``` or ```python id=clean```. */
function scriptId(info: string): string | undefined {
  const explicit = info.match(/\bid\s*[=:]\s*["']?([A-Za-z0-9_-]+)/);
  if (explicit) return explicit[1];
  const words = info.split(/\s+/).filter(Boolean);
  return words.length >= 2 && /^[A-Za-z0-9_-]+$/.test(words[words.length - 1]) ? words[words.length - 1] : undefined;
}

/** Parse JSON, repairing the mistakes small models make, and report where it broke. */
export function parseLenient(source: string): unknown {
  try { return JSON.parse(source); } catch (error) {
    const attempts = [
      () => jsonrepair(source),
      // `},"id":` inside an array: the model forgot to open the next object.
      () => jsonrepair(source.replace(/\}(\s*,\s*)("id"\s*:)/g, '}$1{$2')),
    ];
    for (const attempt of attempts) {
      try { return JSON.parse(attempt()); } catch { /* next */ }
    }
    const message = (error as Error).message;
    const at = Number(message.match(/position (\d+)/)?.[1]);
    const near = Number.isFinite(at) ? ' Near: …' + source.slice(Math.max(0, at - 60), at) + '⟨here⟩' + source.slice(at, at + 30) + '…' : '';
    throw new SyntaxError('Invalid JSON: ' + message + '.' + near);
  }
}

/**
 * Extract a flow edit from a reply: one JSON block (fenced or bare) plus optional
 * script blocks tagged with node ids, merged into the matching nodes and updates.
 */
export function extractEdit(text: string): { raw: any; scripts: number } | undefined {
  const all = blocks(text);
  const json = all.filter(b => /^json/i.test(b.info) || (!b.info && b.body.trim().startsWith('{')));
  let source: string | undefined;
  if (json.length === 1) source = json[0].body;
  else if (json.length > 1) throw new Error('Return ONE json block for the flow edit.');
  else if (!all.length && text.trim().startsWith('{')) source = text;
  else {
    const start = text.indexOf('{'), end = text.lastIndexOf('}');
    if (!all.length || start < 0 || end <= start) return;
    // Bare JSON followed by script blocks.
    const candidate = text.slice(start, text.indexOf('```') > start ? text.indexOf('```') : end + 1).trim();
    if (!candidate.startsWith('{')) return;
    source = candidate.slice(0, candidate.lastIndexOf('}') + 1);
  }
  const raw = parseLenient(source.trim()) as any;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Expected a JSON object for the flow edit.');
  const scripts = new Map<string, string>();
  for (const block of all) {
    if (json.includes(block)) continue;
    const id = scriptId(block.info);
    if (!id) continue;
    if (scripts.has(id)) throw new Error('Two script blocks for ' + id + '. Return one per node.');
    scripts.set(id, block.body);
  }
  let used = 0;
  for (const list of [raw.nodes, raw.update]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item !== 'object' || !scripts.has(item.id)) continue;
      // The tagged block is the script: it wins over any inline placeholder.
      item.code = scripts.get(item.id);
      used++;
    }
  }
  const ids = new Set([...(raw.nodes ?? []), ...(raw.update ?? [])].map((n: any) => n?.id));
  const orphan = [...scripts.keys()].find(id => !ids.has(id));
  if (orphan) throw new Error('Script block "' + orphan + '" has no matching node. Add {"id":"' + orphan + '"} to nodes (new) or update (existing).');
  return { raw, scripts: used };
}
