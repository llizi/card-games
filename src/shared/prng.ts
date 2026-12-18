export interface Rng {
  next(): number;
  nextInt(maxExclusive: number): number;
}

const UINT32_RANGE = 0x100000000;

function normalizeSeed(seed: number): number {
  if (!Number.isFinite(seed)) {
    if (Number.isNaN(seed)) {
      return 0x9e3779b9;
    }
    return seed > 0 ? 0x7f800000 : 0xff800000;
  }
  if (Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff) {
    return seed >>> 0;
  }
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, seed, false);
  const hi = view.getUint32(0, false);
  const lo = view.getUint32(4, false);
  return (Math.imul(hi ^ (hi >>> 16), 0x85ebca6b) ^ Math.imul(lo ^ (lo >>> 13), 0xc2b2ae35)) >>> 0;
}

export function createPrng(seed: number): Rng {
  let state = normalizeSeed(seed);

  function nextUint32(): number {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }

  function next(): number {
    return nextUint32() / UINT32_RANGE;
  }

  function nextInt(maxExclusive: number): number {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0 || maxExclusive > UINT32_RANGE) {
      throw new RangeError(
        `maxExclusive must be an integer in [1, ${UINT32_RANGE}], received ${String(maxExclusive)}`,
      );
    }
    const limit = UINT32_RANGE - (UINT32_RANGE % maxExclusive);
    let value = nextUint32();
    while (value >= limit) {
      value = nextUint32();
    }
    return value % maxExclusive;
  }

  return { next, nextInt };
}

export function shuffleWithRng<T>(items: readonly T[], rng: Rng): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = rng.nextInt(i + 1);
    const current = result[i] as T;
    result[i] = result[j] as T;
    result[j] = current;
  }
  return result;
}
