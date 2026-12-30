/** Counts failures per key in a sliding window. In memory, which is enough for one API process. */
export class AttemptLimiter {
  private readonly failures = new Map<string, number[]>();
  constructor(private readonly max: number, private readonly windowMs: number) {}

  private recent(key: string, now: number) {
    const kept = (this.failures.get(key) ?? []).filter((at) => now - at < this.windowMs);
    if (kept.length) this.failures.set(key, kept);
    else this.failures.delete(key);
    return kept;
  }
  /** Seconds to wait, or 0 when allowed. */
  retryAfter(key: string, now: number) {
    const kept = this.recent(key, now);
    return kept.length < this.max ? 0 : Math.ceil((kept[kept.length - this.max]! + this.windowMs - now) / 1000);
  }
  fail(key: string, now: number) {
    if (this.failures.size > 10_000) for (const k of [...this.failures.keys()]) this.recent(k, now);
    this.failures.set(key, [...this.recent(key, now), now]);
  }
  clear(key: string) {
    this.failures.delete(key);
  }
}
