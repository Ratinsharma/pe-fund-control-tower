import type { Rat } from "./rational.ts";
import { addRat, divRat, rat } from "./rational.ts";
import { ZERO } from "./rational.ts";
import type { YMD } from "./calendar.ts";
import {
  cmpYmd,
  inclusiveDays,
  isLeap,
  nextDay,
  quarterBounds,
  thirty360InclusiveDays,
} from "./calendar.ts";

export const DAY_COUNTS = ["ACT/365", "ACT/360", "ACT/ACT", "30/360", "QUARTERLY_1_4"] as const;

export type DayCountResult = { fraction: Rat; detail: string };

export function dayCount(start: YMD, end: YMD, convention: string): DayCountResult {
  if (cmpYmd(end, start) < 0) throw new Error("end before start");
  const conv = convention.trim().toUpperCase();
  if (conv === "ACT/365") {
    const days = inclusiveDays(start, end);
    return { fraction: divRat(rat(days, 1n), rat(365n, 1n)), detail: `${days.toString()}/365` };
  }
  if (conv === "ACT/360") {
    const days = inclusiveDays(start, end);
    return { fraction: divRat(rat(days, 1n), rat(360n, 1n)), detail: `${days.toString()}/360` };
  }
  if (conv === "30/360") {
    const days = thirty360InclusiveDays(start, end);
    return { fraction: divRat(rat(days, 1n), rat(360n, 1n)), detail: `${days.toString()}/360` };
  }
  if (conv === "ACT/ACT") return actAct(start, end);
  if (conv === "QUARTERLY_1_4") return quarterly(start, end);
  throw new Error(`day count ${convention} is not modelled`);
}

function actAct(start: YMD, end: YMD): DayCountResult {
  let total = ZERO;
  let cursor = start;
  const parts: string[] = [];
  while (cmpYmd(cursor, end) <= 0) {
    const yearEnd = { y: cursor.y, m: 12, d: 31 };
    const segEnd = cmpYmd(end, yearEnd) < 0 ? end : yearEnd;
    const yearLen = isLeap(cursor.y) ? 366n : 365n;
    const covered = inclusiveDays(cursor, segEnd);
    total = addRat(total, divRat(rat(covered, 1n), rat(yearLen, 1n)));
    parts.push(`${covered.toString()}/${yearLen.toString()}`);
    cursor = nextDay(segEnd);
  }
  return { fraction: total, detail: parts.join(" + ") };
}

function quarterly(start: YMD, end: YMD): DayCountResult {
  let total = ZERO;
  let cursor = start;
  const parts: string[] = [];
  while (cmpYmd(cursor, end) <= 0) {
    const bounds = quarterBounds(cursor);
    const segEnd = cmpYmd(end, bounds.end) < 0 ? end : bounds.end;
    const covered = inclusiveDays(cursor, segEnd);
    const qLen = inclusiveDays(bounds.start, bounds.end);
    total = addRat(total, divRat(divRat(rat(covered, 1n), rat(qLen, 1n)), rat(4n, 1n)));
    parts.push(`${covered.toString()}/${qLen.toString()}/4`);
    cursor = nextDay(segEnd);
  }
  return { fraction: total, detail: parts.join(" + ") };
}
