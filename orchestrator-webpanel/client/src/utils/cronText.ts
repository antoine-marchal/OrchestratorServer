import { locale, tr } from '../i18n';

const num = (s: string, max: number): number | null => (/^\d{1,2}$/.test(s) && +s <= max ? +s : null);
// 2024-01-07 was a Sunday, day 0 (and 7) of cron.
const weekday = (d: number) => new Date(2024, 0, 7 + (d % 7)).toLocaleDateString(locale, { weekday: 'long' });

/** A usual cron expression in words; any other one as it is written. */
export function describeCron(expr: string): string {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return expr;
  const [m, h, day, month, dow] = parts;
  if (month !== '*') return expr;
  const everyDay = day === '*' && dow === '*';
  const every = (s: string) => (/^\*\/\d{1,2}$/.test(s) ? +s.slice(2) : null);

  if (everyDay && h === '*') {
    if (m === '*' || every(m) === 1) return tr('every minute');
    if (every(m)) return tr('every {0} min', every(m));
    const at = num(m, 59);
    if (at !== null) return at === 0 ? tr('every hour') : tr('every hour at {0}', `:${String(at).padStart(2, '0')}`);
  }
  if (everyDay && m === '0' && every(h)) return every(h) === 1 ? tr('every hour') : tr('every {0} hours', every(h));

  const min = num(m, 59), hour = num(h, 23);
  if (min === null || hour === null) return expr;
  const at = `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  if (everyDay) return tr('every day {0}', at);
  if (day === '*') {
    if (dow === '1-5') return tr('weekdays {0}', at);
    const d = num(dow, 7);
    return d === null ? expr : tr('every {0} {1}', weekday(d), at);
  }
  const d = num(day, 31);
  return d && dow === '*' ? tr('day {0} of the month {1}', d, at) : expr;
}
