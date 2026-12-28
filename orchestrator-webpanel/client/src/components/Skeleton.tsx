/*
 * Loading placeholders that keep the shape of what is coming, so the page does
 * not jump when the data lands.
 *
 *   Sk                 one bar (text, value, button…)
 *   SkRows             rows inside an existing <tbody>
 *   SkTable / SkList   a whole card
 *   SkCode             a block of text (logs, JSON)
 *   SkPage             a page whose code or data is not there yet
 *
 * They fade in after a short delay: a fast answer shows no placeholder at all.
 * Use them for a first load only; a refresh keeps the rows already on screen.
 */
import { type CSSProperties, type ReactNode } from 'react';
import { tr } from '../i18n';

/** Widths that vary without moving between two renders. */
const W = [72, 48, 86, 60, 40, 78, 54, 92, 66, 44];
const width = (i: number) => `${W[i % W.length]}%`;

export const Sk = ({ w = '100%', h = 10, style }: { w?: number | string; h?: number; style?: CSSProperties }) => (
  <span className="tc-sk" aria-hidden style={{ width: w, height: h, ...style }} />
);

/** Announced once to screen readers; the bars themselves are hidden from them. */
const Busy = ({ className, style, children }: { className?: string; style?: CSSProperties; children: ReactNode }) => (
  <div className={className} style={style} role="status" aria-busy="true"><span className="tc-sr">{tr('Loading…')}</span>{children}</div>
);

export const SkRows = ({ cols, rows = 8 }: { cols: number; rows?: number }) => <>
  {Array.from({ length: rows }, (_, r) => (
    <tr key={r} className="tc-sk-row" aria-hidden={r > 0 || undefined}>
      {Array.from({ length: cols }, (_, c) => <td key={c}>{!r && !c && <span className="tc-sr">{tr('Loading…')}</span>}<Sk w={width(r * 3 + c)} /></td>)}
    </tr>
  ))}
</>;

export const SkTable = ({ cols = 5, rows = 8 }: { cols?: number; rows?: number }) => (
  <Busy className="tc-card"><table className="tc-table" aria-hidden><tbody><SkRows cols={cols} rows={rows} /></tbody></table></Busy>
);

export const SkList = ({ rows = 5 }: { rows?: number }) => (
  <Busy className="tc-sk-list">{Array.from({ length: rows }, (_, i) => <div key={i}><Sk w={14} h={14} /><Sk w={width(i)} /></div>)}</Busy>
);

export const SkCode = ({ lines = 8 }: { lines?: number }) => (
  <Busy className="tc-sk-code">{Array.from({ length: lines }, (_, i) => <Sk key={i} w={width(i)} />)}</Busy>
);

export function SkPage({ kind = 'table' }: { kind?: 'table' | 'canvas' | 'detail' }) {
  if (kind === 'canvas') {
    return (
      <Busy className="tc-sk-canvas">
        <div className="head"><Sk w={150} h={18} /><Sk w={90} h={28} /></div>
        <div className="area tc-grid-bg">{[[8, 16], [38, 10], [68, 22], [20, 56], [52, 62]].map(([x, y]) => <Sk key={x} w={190} h={84} style={{ left: `${x}%`, top: `${y}%` }} />)}</div>
      </Busy>
    );
  }
  return (
    <Busy className="tc-page">
      <div className="tc-sk-head"><div><Sk w={210} h={24} /><Sk w={300} /></div><Sk w={110} h={32} /></div>
      {kind === 'detail'
        ? <div className="tc-sk-cols"><div className="tc-card tc-sk-code">{W.slice(0, 9).map((w, i) => <Sk key={i} w={`${w}%`} />)}</div><div className="tc-card tc-sk-code">{W.slice(3, 8).map((w, i) => <Sk key={i} w={`${w}%`} />)}</div></div>
        : <div className="tc-card"><table className="tc-table" aria-hidden><tbody><SkRows cols={5} rows={9} /></tbody></table></div>}
    </Busy>
  );
}
