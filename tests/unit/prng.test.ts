import { describe, expect, it, vi } from 'vitest';
import { createPrng, err, ok, shuffleWithRng } from '../../src/shared';

function takeNext(seed: number, count: number): number[] {
  const rng = createPrng(seed);
  const values: number[] = [];
  for (let i = 0; i < count; i += 1) {
    values.push(rng.next());
  }
  return values;
}

describe('shared/prng', () => {
  it('produces identical deterministic sequences for the same seed and isolates instances', () => {
    const a = createPrng(123456);
    const b = createPrng(123456);
    const c = createPrng(654321);

    const seqA: number[] = [];
    const seqB: number[] = [];
    const intA: number[] = [];
    const intB: number[] = [];

    for (let i = 0; i < 1000; i += 1) {
      seqA.push(a.next());
      c.next();
      seqB.push(b.next());
      intA.push(a.nextInt(162));
      intB.push(b.nextInt(162));
    }

    expect(seqA).toEqual(seqB);
    expect(intA).toEqual(intB);
  });

  it('normalizes boundary, negative, float, >uint32, and non-finite seeds deterministically', () => {
    const seeds = [
      0,
      -0,
      1,
      42,
      -1,
      -2147483648,
      0.1,
      0.5,
      0.9,
      1.5,
      0xffffffff,
      0x100000000,
      0x100000001,
      Number.MAX_SAFE_INTEGER,
      Number.MIN_SAFE_INTEGER,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];

    for (const seed of seeds) {
      const draws = takeNext(seed, 200);
      for (const value of draws) {
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThan(1);
      }
      expect(takeNext(seed, 20)).toEqual(draws.slice(0, 20));
    }

    expect(takeNext(0, 50)).toEqual(takeNext(-0, 50));

    const distinctPairs: readonly (readonly [number, number])[] = [
      [0, 0x100000000],
      [1, 0x100000001],
      [-1, 0xffffffff],
      [0.1, 0.9],
      [Number.NaN, 0],
      [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
    ];

    for (const [left, right] of distinctPairs) {
      expect(takeNext(left, 20)).not.toEqual(takeNext(right, 20));
    }
  });

  it('produces reasonable uniform distribution on [0, 1)', () => {
    const rng = createPrng(20261218);
    const sampleCount = 10_000;
    const deciles = Array.from({ length: 10 }, () => 0);
    let sum = 0;

    for (let i = 0; i < sampleCount; i += 1) {
      const value = rng.next();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      sum += value;
      const bucket = Math.floor(value * 10);
      deciles[bucket] = (deciles[bucket] ?? 0) + 1;
    }

    const mean = sum / sampleCount;
    expect(mean).toBeGreaterThanOrEqual(0.47);
    expect(mean).toBeLessThanOrEqual(0.53);
    for (const count of deciles) {
      expect(count).toBeGreaterThan(800);
    }
  });

  it('samples unbiased integers across valid nextInt bounds including 1 and 2^32', () => {
    const rng = createPrng(99);
    for (let i = 0; i < 50; i += 1) {
      expect(rng.nextInt(1)).toBe(0);
    }

    for (const bound of [2, 3, 6, 27, 162, 0x100000000]) {
      for (let i = 0; i < 100; i += 1) {
        const value = rng.nextInt(bound);
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThan(bound);
      }
    }

    for (const bound of [3, 6]) {
      const uniformRng = createPrng(777 + bound);
      const total = 12_000;
      const counts = Array.from({ length: bound }, () => 0);
      for (let i = 0; i < total; i += 1) {
        const value = uniformRng.nextInt(bound);
        counts[value] = (counts[value] ?? 0) + 1;
      }
      const expected = total / bound;
      for (const count of counts) {
        expect(Math.abs(count - expected) / expected).toBeLessThan(0.05);
      }
    }
  });

  it('throws RangeError for invalid nextInt maxExclusive values', () => {
    const rng = createPrng(42);
    const invalidBounds = [
      0,
      -1,
      -42,
      0.5,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      0x100000001,
    ];

    for (const bound of invalidBounds) {
      expect(() => rng.nextInt(bound)).toThrow(RangeError);
    }
  });

  it('shuffles purely, deterministically, preserves duplicates/undefined, and covers all permutations', () => {
    const empty: readonly number[] = [];
    const shuffledEmpty = shuffleWithRng(empty, createPrng(1));
    expect(shuffledEmpty).toEqual([]);
    expect(shuffledEmpty).not.toBe(empty);

    const single = [42] as const;
    const shuffledSingle = shuffleWithRng(single, createPrng(1));
    expect(shuffledSingle).toEqual([42]);
    expect(shuffledSingle).not.toBe(single);

    const withUndefined: readonly (number | undefined)[] = [1, undefined, 2, undefined, 1];
    const snapshot = [...withUndefined];
    const shuffledMixed = shuffleWithRng(withUndefined, createPrng(17));
    expect(withUndefined).toEqual(snapshot);
    expect(shuffledMixed).toHaveLength(withUndefined.length);
    expect(shuffledMixed.filter((item) => item === 1)).toHaveLength(2);
    expect(shuffledMixed.filter((item) => item === 2)).toHaveLength(1);
    expect(shuffledMixed.filter((item) => item === undefined)).toHaveLength(2);

    const deck54 = Array.from({ length: 54 }, (_, index) => index);
    const s1 = shuffleWithRng(deck54, createPrng(100));
    const s2 = shuffleWithRng(deck54, createPrng(100));
    const s3 = shuffleWithRng(deck54, createPrng(101));
    expect(s1).toEqual(s2);
    expect(s1).not.toEqual(s3);
    expect(s1).not.toEqual(deck54);

    const seenPermutations = new Set<string>();
    for (let seed = 0; seed < 600; seed += 1) {
      const perm = shuffleWithRng([0, 1, 2], createPrng(seed));
      seenPermutations.add(perm.join(','));
    }
    expect(seenPermutations.size).toBe(6);
  });

  it('never calls Math.random()', () => {
    const spy = vi.spyOn(Math, 'random');
    try {
      const rng = createPrng(42);
      for (let i = 0; i < 100; i += 1) {
        rng.next();
        rng.nextInt(54);
      }
      shuffleWithRng([1, 2, 3, 4, 5], rng);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('exports ok and err Result constructors cleanly from shared barrel', () => {
    const success = ok(42);
    const failure = err('INVALID');
    expect(success).toEqual({ ok: true, value: 42 });
    expect(failure).toEqual({ ok: false, error: 'INVALID' });
  });
});
