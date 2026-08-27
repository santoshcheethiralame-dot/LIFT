/**
 * A seeded generator, so a batch is a fact rather than a mood.
 *
 * Every number in a run traces back to one integer seed. Re-run with the same
 * seed and you get the same batch, the same arm assignment and the same
 * outcomes, which is the only way "we recovered X" is a claim anyone can check.
 */

/** mulberry32. Small, fast, and good enough for a simulation of this size. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer in [lo, hi], inclusive both ends. */
export function intBetween(r: () => number, lo: number, hi: number): number {
  return lo + Math.floor(r() * (hi - lo + 1));
}

/** True with probability p. */
export function chance(r: () => number, p: number): boolean {
  return r() < p;
}

/** One item, chosen by weight. Weights need not sum to anything in particular. */
export function weighted<T>(r: () => number, table: readonly (readonly [T, number])[]): T {
  let total = 0;
  for (const [, w] of table) total += w;
  let x = r() * total;
  for (const [item, w] of table) {
    x -= w;
    if (x <= 0) return item;
  }
  const last = table[table.length - 1];
  /* istanbul ignore next -- only reachable on a zero-weight table */
  if (!last) throw new Error('weighted() called with an empty table');
  return last[0];
}

/**
 * Draw the first day on which a per-day hazard fires, or null if it never does
 * within the horizon. Used for "when would this have healed on its own".
 */
export function firstHazardDay(
  r: () => number,
  hazardByDay: readonly number[],
  horizon: number,
): number | null {
  for (let day = 0; day < horizon; day++) {
    const h = hazardByDay[day] ?? hazardByDay[hazardByDay.length - 1] ?? 0;
    if (chance(r, h)) return day;
  }
  return null;
}
