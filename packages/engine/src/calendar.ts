/** Proleptic Gregorian dates. Same ordinals as datetime.date. No Date timezone. */

export type YMD = { y: number; m: number; d: number };

const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const DAYS_BEFORE_MONTH = [0n, 0n, 31n, 59n, 90n, 120n, 151n, 181n, 212n, 243n, 273n, 304n, 334n];

export function isLeap(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2 && isLeap(year)) return 29;
  return DAYS_IN_MONTH[month] ?? 0;
}

export function parseYmd(raw: string): YMD | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (match === null) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!Number.isInteger(y) || y < 1 || y > 9999 || m < 1 || m > 12) return null;
  const dim = daysInMonth(y, m);
  if (d < 1 || d > dim) return null;
  return { y, m, d };
}

export function formatYmd(dt: YMD): string {
  const y = dt.y.toString().padStart(4, "0");
  const m = dt.m < 10 ? `0${dt.m}` : `${dt.m}`;
  const d = dt.d < 10 ? `0${dt.d}` : `${dt.d}`;
  return `${y}-${m}-${d}`;
}

export function cmpYmd(a: YMD, b: YMD): number {
  if (a.y !== b.y) return a.y < b.y ? -1 : 1;
  if (a.m !== b.m) return a.m < b.m ? -1 : 1;
  if (a.d !== b.d) return a.d < b.d ? -1 : 1;
  return 0;
}

/** Python date.toordinal: 0001-01-01 is day 1. 1970-01-01 is 719163. */
export function ymdToOrd(dt: YMD): bigint {
  const yy = BigInt(dt.y - 1);
  let days = yy * 365n + yy / 4n - yy / 100n + yy / 400n;
  const before = DAYS_BEFORE_MONTH[dt.m];
  if (before === undefined) throw new Error("month");
  days += before;
  if (dt.m > 2 && isLeap(dt.y)) days += 1n;
  return days + BigInt(dt.d);
}

export function inclusiveDays(start: YMD, end: YMD): bigint {
  return ymdToOrd(end) - ymdToOrd(start) + 1n;
}

export function nextDay(dt: YMD): YMD {
  const dim = daysInMonth(dt.y, dt.m);
  if (dt.d < dim) return { y: dt.y, m: dt.m, d: dt.d + 1 };
  if (dt.m < 12) return { y: dt.y, m: dt.m + 1, d: 1 };
  return { y: dt.y + 1, m: 1, d: 1 };
}

export function prevDay(dt: YMD): YMD {
  if (dt.d > 1) return { y: dt.y, m: dt.m, d: dt.d - 1 };
  if (dt.m > 1) {
    const m = dt.m - 1;
    return { y: dt.y, m, d: daysInMonth(dt.y, m) };
  }
  return { y: dt.y - 1, m: 12, d: 31 };
}

export function quarterBounds(dt: YMD): { start: YMD; end: YMD } {
  const startMonth = Math.floor((dt.m - 1) / 3) * 3 + 1;
  const start = { y: dt.y, m: startMonth, d: 1 };
  if (startMonth === 10) return { start, end: { y: dt.y, m: 12, d: 31 } };
  return { start, end: prevDay({ y: dt.y, m: startMonth + 3, d: 1 }) };
}

/** Day 31 counts as day 30. Matches money._thirty_360_day_number. */
export function thirty360DayNumber(dt: YMD): bigint {
  const day = dt.d === 31 ? 30 : dt.d;
  return BigInt(dt.y) * 360n + BigInt(dt.m) * 30n + BigInt(day);
}

export function thirty360InclusiveDays(start: YMD, end: YMD): bigint {
  return thirty360DayNumber(nextDay(end)) - thirty360DayNumber(start);
}
