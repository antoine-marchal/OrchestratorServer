/*
 * First steps: a checklist whose progress is read from the real data, and a
 * pointer that shows on the page the next thing to click or fill in.
 *
 *   GuideChecklist   the steps and their state (home page, help panel)
 *   GuideHost        the pointer, the "step done" card and the help panel; mounted once
 *
 * A step lists its `spots` in the order they appear. Pages mark their controls
 * with data-guide="…" (only while the control is relevant); the last spot of the
 * list present and enabled on the page is the one to show. Nothing is blocked:
 * the page works as usual, and the guide can be stopped, hidden and replayed.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { create } from 'zustand';
import { ArrowRight, Check, Lock, X } from 'lucide-react';
import { tr } from '../i18n';

export interface GuideStep {
  id: string;
  title: string;
  /** Why it matters, one or two sentences. */
  why: string;
  /** Page where the step happens. */
  to: string;
  /** True on that page, or on any other page where the step goes on. */
  here: (path: string) => boolean;
  done: boolean;
  /** Why this person cannot do the step. */
  blocked?: string;
  spots: Array<{ at: string; text: string }>;
  /** Said on the page when none of the spots is there. */
  idle?: string | ((path: string) => string);
  /** Nothing to detect: done when the user says so. */
  manual?: boolean;
}
export interface PageHelp { title: string; what: string; can: string[] }

interface GuideState {
  user: string | null; dismissed: boolean; seen: string[];
  running: string | null; justDone: string | null; help: boolean;
  load: (user: string) => void; run: (id: string) => void; stop: () => void; finish: (id: string) => void;
  see: (id: string) => void; dismiss: (yes: boolean) => void; setHelp: (open: boolean) => void;
}
const keyOf = (user: string) => `onboarding:v1:${user}`;
export const useGuide = create<GuideState>((set, get) => {
  const save = () => { const { user, dismissed, seen } = get(); try { if (user) localStorage.setItem(keyOf(user), JSON.stringify({ dismissed, seen })); } catch { /* storage unavailable */ } };
  return {
    user: null, dismissed: false, seen: [], running: null, justDone: null, help: false,
    load: user => { let s: any = {}; try { s = JSON.parse(localStorage.getItem(keyOf(user)) || '{}'); } catch { /* unreadable: start again */ } set({ user, dismissed: !!s.dismissed, seen: Array.isArray(s.seen) ? s.seen : [] }); },
    run: id => set({ running: id, justDone: null, help: false }),
    stop: () => set({ running: null, justDone: null }),
    finish: id => set({ running: null, justDone: id }),
    see: id => { if (!get().seen.includes(id)) set({ seen: [...get().seen, id] }); save(); },
    dismiss: dismissed => { set({ dismissed, ...(dismissed ? { running: null, justDone: null } : {}) }); save(); },
    setHelp: help => set({ help }),
  };
});

const nextOf = (steps: GuideStep[]) => steps.find(s => !s.done && !s.blocked);

export function GuideChecklist({ steps, title = tr('First steps'), children, onHide }: { steps: GuideStep[]; title?: string; children?: ReactNode; onHide?: () => void }) {
  const run = useGuide(s => s.run);
  const navigate = useNavigate();
  const next = nextOf(steps);
  const n = steps.filter(s => s.done).length;
  const start = (s: GuideStep) => { run(s.id); navigate(s.to); };
  return (
    <section className="tc-card tc-guide" aria-label={title}>
      <header>
        <h2>{title}</h2>
        <span className="tc-guide-count">{tr('{0} of {1} done', n, steps.length)}</span>
        <span className="tc-guide-bar" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={n} aria-label={tr('Progress')}><i style={{ transform: `scaleX(${n / steps.length})` }} /></span>
        {onHide && <button type="button" className="tc-btn ghost sm" onClick={onHide}>{tr('Hide')}</button>}
      </header>
      {children}
      <ol>
        {steps.map((s, i) => {
          const current = s === next;
          return (
            <li key={s.id} className={s.done ? 'done' : current ? 'current' : s.blocked ? 'blocked' : ''} aria-current={current ? 'step' : undefined}>
              <span className="mark" aria-hidden>{s.done ? <Check size={12} /> : s.blocked ? <Lock size={11} /> : i + 1}</span>
              <span className="txt">
                <b>{s.title}{s.done && <span className="tc-sr"> ({tr('done')})</span>}</b>
                {current && <span>{s.why}</span>}
                {s.blocked && !s.done && <span>{s.blocked}</span>}
              </span>
              {!s.blocked && <button type="button" className={`tc-btn sm ${current ? 'primary' : 'ghost'}`} onClick={() => start(s)} aria-label={`${s.done ? tr('Show again') : tr('Show me')}: ${s.title}`}>{s.done ? tr('Show again') : tr('Show me')}</button>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

type Box = { left: number; top: number; width: number; height: number };
const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
const find = (at: string) => [...document.querySelectorAll<HTMLElement>(`[data-guide="${at}"]`)].find(el => !(el as HTMLButtonElement).disabled && visible(el));

/** Follows the control to use now. A text being typed is not interrupted by the next hint. */
function useSpot(step: GuideStep | undefined) {
  const [state, setState] = useState<{ at: string; text: string; box: Box; isButton: boolean } | null>(null);
  const cur = useRef<{ at: string; el: HTMLElement } | null>(null);
  useEffect(() => {
    cur.current = null;
    setState(null);
    if (!step) return;
    let raf = 0, typed = 0, sig = '';
    const onInput = () => { typed = performance.now(); };
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const c = cur.current;
      const typing = !!c && c.el.isConnected && c.el.contains(document.activeElement) && performance.now() - typed < 900;
      let spot = typing ? step.spots.find(s => s.at === c.at) : undefined, el: HTMLElement | undefined = typing ? c!.el : undefined;
      if (!el) for (let i = step.spots.length - 1; i >= 0 && !el; i--) { el = find(step.spots[i].at); spot = step.spots[i]; }
      if (!el || !spot) { if (sig) { sig = ''; cur.current = null; setState(null); } return; }
      if (cur.current?.el !== el) {
        cur.current = { at: spot.at, el };
        const r = el.getBoundingClientRect();
        if (r.top < 44 || r.bottom > innerHeight) el.scrollIntoView({ block: 'center' });
      }
      const r = el.getBoundingClientRect();
      const s = [spot.at, r.left, r.top, r.width, r.height, innerWidth, innerHeight].map(x => (typeof x === 'number' ? Math.round(x) : x)).join();
      if (s !== sig) { sig = s; setState({ at: spot.at, text: spot.text, box: { left: r.left, top: r.top, width: r.width, height: r.height }, isButton: el.tagName === 'BUTTON' || el.tagName === 'A' }); }
    };
    document.addEventListener('input', onInput, true);
    tick();
    return () => { cancelAnimationFrame(raf); document.removeEventListener('input', onInput, true); };
    // the texts of a step do not change while it runs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step?.id, step?.to]);
  return state;
}

const CARD = 300, GAP = 14;
/** Beside a field (the next ones stay readable), under or above a button. */
function place(b: Box, isButton: boolean, h: number): { left: number; top: number } {
  const x = Math.min(Math.max(12, b.left + b.width - CARD), innerWidth - CARD - 12), y = Math.min(Math.max(12, b.top), innerHeight - h - 12);
  if (!isButton && b.left > CARD + GAP + 12) return { left: b.left - CARD - GAP, top: y };
  if (!isButton && innerWidth - b.left - b.width > CARD + GAP + 12) return { left: b.left + b.width + GAP, top: y };
  return b.top + b.height + GAP + h < innerHeight ? { left: x, top: b.top + b.height + GAP } : { left: x, top: Math.max(12, b.top - h - GAP) };
}

export function GuideHost({ steps, help }: { steps: GuideStep[]; help: PageHelp | null }) {
  const g = useGuide();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const step = steps.find(s => s.id === g.running);
  const spot = useSpot(step);
  const card = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(130);
  useLayoutEffect(() => { if (card.current && card.current.offsetHeight !== h) setH(card.current.offsetHeight); });

  // The step ends when the data says so; a step replayed after it was done ends by hand.
  const before = useRef<{ id: string; done: boolean } | null>(null);
  useEffect(() => {
    const was = before.current;
    before.current = step ? { id: step.id, done: step.done } : null;
    if (step && was?.id === step.id && !was.done && step.done) g.finish(step.id);
  });
  const active = !!step || !!g.justDone || g.help;
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { g.stop(); g.setHelp(false); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (s: GuideStep) => { g.run(s.id); navigate(s.to); };
  const finished = steps.find(s => s.id === g.justDone);
  const next = (finished && nextOf(steps.slice(steps.indexOf(finished) + 1))) || nextOf(steps); // a skipped step comes back last
  const here = !!step?.here(pathname);
  // Nothing to point at (another app, missing data): the person can move on and come back.
  const later = step && steps.slice(steps.indexOf(step) + 1).find(s => !s.done && !s.blocked);
  return <>
    {step && spot && <div className="tc-guide-ring" aria-hidden style={{ left: spot.box.left - 5, top: spot.box.top - 5, width: spot.box.width + 10, height: spot.box.height + 10 }} />}
    {step && (
      <div ref={card} className={`tc-guide-card ${spot ? '' : 'docked'}`} role="status" style={spot ? place(spot.box, spot.isButton, h) : undefined}>
        <div className="top"><span>{tr('Step {0} of {1}', steps.indexOf(step) + 1, steps.length)} · {step.title}</span><button type="button" className="tc-icon-btn" onClick={g.stop} aria-label={tr('Stop the guide')} title={tr('Stop the guide')}><X size={13} /></button></div>
        <p>{spot ? spot.text : here ? (typeof step.idle === 'function' ? step.idle(pathname) : step.idle) ?? step.why : step.why}</p>
        {!spot && !here && <div className="act"><button type="button" className="tc-btn sm primary" onClick={() => navigate(step.to)}>{tr('Take me there')}<ArrowRight size={12} /></button></div>}
        {!spot && here && !step.manual && later && <div className="act"><button type="button" className="tc-btn sm ghost" onClick={() => go(later)}>{tr('Skip for now')}<ArrowRight size={12} /></button></div>}
        {step.manual && here && <div className="act"><button type="button" className="tc-btn sm primary" onClick={() => { g.see(step.id); g.finish(step.id); }}>{tr('Got it')}</button></div>}
      </div>
    )}
    {finished && (
      <div className="tc-guide-card docked" role="status">
        <div className="top"><span className="ok"><Check size={13} />{finished.title}</span><button type="button" className="tc-icon-btn" onClick={g.stop} aria-label={tr('Close')}><X size={13} /></button></div>
        <p>{next ? tr('Done. Next: {0}.', next.title) : tr('Every step is done. This guide stays available from the help button.')}</p>
        <div className="act">
          {next ? <><button type="button" className="tc-btn sm ghost" onClick={g.stop}>{tr('Stop here')}</button><button type="button" className="tc-btn sm primary" onClick={() => go(next)}>{tr('Next step')}<ArrowRight size={12} /></button></> : <button type="button" className="tc-btn sm primary" onClick={g.stop}>{tr('Close')}</button>}
        </div>
      </div>
    )}
    {g.help && <HelpPanel steps={steps} help={help} />}
  </>;
}

function HelpPanel({ steps, help }: { steps: GuideStep[]; help: PageHelp | null }) {
  const setHelp = useGuide(s => s.setHelp);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => { const back = document.activeElement as HTMLElement | null; close.current?.focus(); return () => back?.focus?.(); }, []);
  return (
    <aside className="tc-help" role="dialog" aria-label={tr('Help')}>
      <header><h2>{help?.title ?? tr('Help')}</h2><button ref={close} type="button" className="tc-icon-btn" onClick={() => setHelp(false)} aria-label={tr('Close')}><X size={14} /></button></header>
      <div className="body">
        {help && <><p>{help.what}</p><h3>{tr('What you can do here')}</h3><ul>{help.can.map(c => <li key={c}>{c}</li>)}</ul></>}
        {steps.length > 0 && <GuideChecklist steps={steps} />}
      </div>
    </aside>
  );
}
