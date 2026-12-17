import type { ReactNode } from 'react';

// Small, safe Markdown subset for model answers: no HTML, no links followed.
// Fenced code, headings, lists, quotes, rules, bold, italic and inline code.

function inline(text: string): ReactNode[] {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\s][^*\n]*\*)/g).map((piece, i) => {
    if (i % 2 === 0) return piece;
    if (piece.startsWith('`')) return <code key={i}>{piece.slice(1, -1)}</code>;
    if (piece.startsWith('**') || piece.startsWith('__')) return <strong key={i}>{inline(piece.slice(2, -2))}</strong>;
    return <em key={i}>{piece.slice(1, -1)}</em>;
  });
}

type Item = { depth: number; ordered: boolean; start: number; text: string };

function list(items: Item[], key: number): ReactNode {
  // Nest by indentation: items deeper than the first go into the previous item.
  const base = items[0].depth;
  const groups: { item: Item; children: Item[] }[] = [];
  for (const item of items) {
    if (item.depth > base && groups.length) groups[groups.length - 1].children.push(item);
    else groups.push({ item, children: [] });
  }
  if (items[0].ordered) return <ol key={key} start={items[0].start}>{groups.map((g, i) =>
    <li key={i}>{inline(g.item.text)}{g.children.length > 0 && list(g.children, i)}</li>)}</ol>;
  return <ul key={key}>{groups.map((g, i) =>
    <li key={i}>{inline(g.item.text)}{g.children.length > 0 && list(g.children, i)}</li>)}</ul>;
}

export function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let paragraph: string[] = [];
  let items: Item[] = [];
  const flush = () => {
    if (paragraph.length) out.push(<p key={out.length}>{inline(paragraph.join(' '))}</p>);
    if (items.length) out.push(list(items, out.length));
    paragraph = []; items = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*```\s*([\w+-]*)/);
    if (fence) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i]);
      out.push(<pre key={out.length} data-lang={fence[1] || undefined}>{code.join('\n')}</pre>);
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    const item = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (heading) {
      flush();
      const Tag = (heading[1].length <= 2 ? 'h4' : 'h5') as 'h4' | 'h5';
      out.push(<Tag key={out.length}>{inline(heading[2])}</Tag>);
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush(); out.push(<hr key={out.length}/>);
    } else if (/^>\s?/.test(line)) {
      flush(); out.push(<blockquote key={out.length}>{inline(line.replace(/^>\s?/, ''))}</blockquote>);
    } else if (item) {
      if (paragraph.length) { const keep = items; items = []; flush(); items = keep; }
      items.push({ depth: item[1].replace(/\t/g, '  ').length, ordered: /\d/.test(item[2]), start: parseInt(item[2]) || 1, text: item[3] });
    } else if (!line.trim()) {
      flush();
    } else if (items.length && /^\s+/.test(line)) {
      items[items.length - 1].text += ' ' + line.trim();
    } else {
      if (items.length) flush();
      paragraph.push(line.trim());
    }
  }
  flush();
  return <>{out}</>;
}
