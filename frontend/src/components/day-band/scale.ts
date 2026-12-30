import { zoneOffset } from "@/lib/time";

export type Range = { start: number; end: number };

const HOUR = 3_600_000;
const STEP = HOUR / 4;
/** Finishing seconds after the shift ends should not redraw the scale. */
const SLACK = 60_000;

/** The span a band covers: the shift, widened in quarter hours around anything that falls outside it. */
export function domainFor(shift: Range, instants: readonly number[]): Range {
  const start = Math.min(shift.start, ...instants);
  const end = Math.max(shift.end, ...instants);
  return {
    start: shift.start - start > SLACK ? shift.start - Math.ceil((shift.start - start) / STEP) * STEP : shift.start,
    end: end - shift.end > SLACK ? shift.end + Math.ceil((end - shift.end) / STEP) * STEP : shift.end,
  };
}

export function toPercent(at: number, domain: Range) {
  return Math.min(100, Math.max(0, ((at - domain.start) / (domain.end - domain.start)) * 100));
}

/** Pushes neighbouring positions apart to a minimum gap, keeping their order and staying within 0 to max. */
export function spread(positions: readonly number[], gap: number, max: number): number[] {
  const out = [...positions];
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i]!, out[i - 1]! + gap);
  for (let i = out.length - 1; i >= 0; i--) {
    out[i] = Math.min(out[i]!, i === out.length - 1 ? max : out[i + 1]! - gap);
  }
  return out;
}

/** Hour marks inside the domain, on the organization's clock hours. */
export function hourTicks(domain: Range, everyHours: number, zoneOffsetMs = zoneOffset(domain.start)) {
  const step = everyHours * HOUR;
  const first = Math.ceil((domain.start + zoneOffsetMs) / step) * step - zoneOffsetMs;
  const ticks: number[] = [];
  for (let at = first; at <= domain.end; at += step) ticks.push(at);
  return ticks;
}
