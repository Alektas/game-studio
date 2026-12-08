export interface Rng {
  /** Число от 0 включительно до 1 не включая. */
  next(): number;
  range(min: number, max: number): number;
  /** Целое от 0 до n − 1. */
  int(n: number): number;
  pick<T>(items: readonly T[]): T;
}

/** mulberry32: один и тот же seed даёт одну и ту же партию в браузере и в симуляции. */
export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (min, max) => min + next() * (max - min),
    int: (n) => Math.floor(next() * n),
    pick: (items) => items[Math.floor(next() * items.length)]!,
  };
}
