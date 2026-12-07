/**
 * Accounting dates are calendar days stored as an integer "epoch day" (days since 1970-01-01),
 * independent of time zone. Helpers below never use the device time zone except in today().
 */
export type EpochDay = number;
const MS_PER_DAY = 86_400_000;

export const epochDayOf = (y: number, m: number, d: number): EpochDay => Math.floor(Date.UTC(y, m - 1, d) / MS_PER_DAY);
export const toParts = (day: EpochDay) => {
  const dt = new Date(day * MS_PER_DAY);
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate(), weekday: dt.getUTCDay() };
};
export const toIso = (day: EpochDay) => new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
export const fromIso = (iso: string): EpochDay => {
  const [y, m, d] = iso.split('-').map(Number);
  return epochDayOf(y, m, d);
};
/** Today's date in the device's local time zone. */
export const todayEpochDay = (now: Date = new Date()): EpochDay =>
  epochDayOf(now.getFullYear(), now.getMonth() + 1, now.getDate());
/** A UTC Date at midnight of that day (for formatting with Intl). */
export const toUtcDate = (day: EpochDay) => new Date(day * MS_PER_DAY);

export interface DateRange { start: EpochDay; end: EpochDay } // inclusive

export const dayRange = (d: EpochDay): DateRange => ({ start: d, end: d });
/** Monday–Sunday week containing d. */
export const weekRange = (d: EpochDay): DateRange => {
  const wd = toParts(d).weekday; // 0 = Sunday
  const start = d - ((wd + 6) % 7);
  return { start, end: start + 6 };
};
export const monthRange = (d: EpochDay): DateRange => {
  const { year, month } = toParts(d);
  const start = epochDayOf(year, month, 1);
  const end = epochDayOf(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1, 1) - 1;
  return { start, end };
};
/** Indian financial year: 1 April – 31 March. */
export const financialYearRange = (d: EpochDay): DateRange => {
  const { year, month } = toParts(d);
  const y = month >= 4 ? year : year - 1;
  return { start: epochDayOf(y, 4, 1), end: epochDayOf(y + 1, 3, 31) };
};
export const lastNDays = (today: EpochDay, n: number): DateRange => ({ start: today - (n - 1), end: today });
export const daysIn = (r: DateRange): EpochDay[] => Array.from({ length: r.end - r.start + 1 }, (_, i) => r.start + i);

export function formatDay(day: EpochDay, locale: string): string {
  return new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(toUtcDate(day));
}
