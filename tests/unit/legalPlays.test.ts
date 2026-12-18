import { describe, expect, it, vi } from 'vitest';
import { createDeck, dealHands, REGULAR_RANKS, SUITS } from '../../src/engine/deck';
import { canBeat, comparePlays, evaluatePlay } from '../../src/engine/evaluator';
import {
  enumerateLeadPlays,
  findBeatingPlays,
  getHintPlays,
} from '../../src/engine/legalPlays';
import type {
  Card,
  EvalRuleOptions,
  EvaluatedPlay,
  FiveCardPlay,
  FlushTieBreakMode,
  JokerCard,
  RegularCard,
  RegularRank,
  Suit,
} from '../../src/engine/types';
import { createPrng, shuffleWithRng } from '../../src/shared';

function reg(
  suit: Suit,
  rank: RegularRank,
  deckIndex = 0,
  id = `d${deckIndex}-${suit}-${rank}`,
): RegularCard {
  return { id, kind: 'regular', suit, rank, deckIndex };
}

function joker(
  kind: 'small' | 'big',
  deckIndex = 0,
  id = `d${deckIndex}-joker-${kind}`,
): JokerCard {
  return { id, kind: 'joker', joker: kind, deckIndex };
}

function expectOkPlay(
  cards: readonly Card[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): EvaluatedPlay {
  const result = evaluatePlay(cards, trumpRank, options);
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(`Expected valid target play, got ${result.error}`);
  }
  return result.value;
}

function playClassKey(play: EvaluatedPlay, flushTieBreakMode: FlushTieBreakMode): string {
  if (play.road !== 5) {
    return `${play.road}:${play.effectiveRank}`;
  }
  if (play.category === 'flush' && flushTieBreakMode === 'high_card') {
    return `5:flush:${play.compareKey[0] ?? -1}`;
  }
  return `5:${play.category}:${play.compareKey.join(',')}`;
}

function assertValidPlays(
  plays: readonly EvaluatedPlay[],
  hand: readonly Card[],
  target: EvaluatedPlay | null,
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): void {
  const handIds = new Set(hand.map((card) => card.id));
  const flushMode = options?.flushTieBreakMode ?? 'lexicographic';
  const seenKeys = new Set<string>();

  for (const play of plays) {
    const usedIds = new Set<string>();
    for (const card of play.cards) {
      expect(handIds.has(card.id)).toBe(true);
      expect(usedIds.has(card.id)).toBe(false);
      usedIds.add(card.id);
    }

    const reEvaluated = evaluatePlay(play.cards, trumpRank, options);
    expect(reEvaluated).toEqual({ ok: true, value: play });

    if (target !== null) {
      expect(play.road).toBe(target.road);
      expect(canBeat(play, target, options)).toBe(true);
    }

    const key = playClassKey(play, flushMode);
    expect(seenKeys.has(key)).toBe(false);
    seenKeys.add(key);
  }
}

function enumerateCombinations(
  cards: readonly Card[],
  k: number,
  onSubset: (subset: readonly Card[]) => void,
): void {
  const chosen: Card[] = [];
  const visit = (start: number): void => {
    if (chosen.length === k) {
      onSubset(chosen);
      return;
    }
    const need = k - chosen.length;
    for (let i = start; i <= cards.length - need; i += 1) {
      const card = cards[i];
      if (card === undefined) continue;
      chosen.push(card);
      visit(i + 1);
      chosen.pop();
    }
  };
  visit(0);
}

describe('engine/legalPlays', () => {
  describe('boundary conditions, purity, permutation invariance and unbeatable targets', () => {
    it('handles empty hands, undersized hands, 4-card non-road hands, ties, and theoretical maximum targets', () => {
      const targetFive = expectOkPlay(
        [reg('spades', 14), reg('hearts', 2), reg('clubs', 3), reg('diamonds', 4), reg('spades', 5)],
        2,
      );

      expect(enumerateLeadPlays([], 2)).toEqual([]);
      expect(findBeatingPlays([], targetFive, 2)).toEqual([]);
      expect(getHintPlays([], null, 2)).toEqual([]);
      expect(getHintPlays([], targetFive, 2)).toEqual([]);

      const fourSevens = [
        reg('spades', 7),
        reg('hearts', 7),
        reg('clubs', 7),
        reg('diamonds', 7),
      ];
      expect(findBeatingPlays(fourSevens, targetFive, 2)).toEqual([]);
      const fourSevensLeads = enumerateLeadPlays(fourSevens, 2);
      assertValidPlays(fourSevensLeads, fourSevens, null, 2);
      expect(fourSevensLeads.map((play) => play.road)).toEqual([3, 2, 1]);

      const exactTieSingle = expectOkPlay([reg('hearts', 9)], 2);
      expect(findBeatingPlays([reg('spades', 9)], exactTieSingle, 2)).toEqual([]);

      const maxSingle = expectOkPlay([joker('big', 0)], 2);
      const maxPair = expectOkPlay([joker('big', 0), joker('big', 1)], 2);
      const maxTriple = expectOkPlay([joker('big', 0), joker('big', 1), joker('big', 2)], 2);
      const maxFiveDaguai = expectOkPlay(
        [joker('big', 0), joker('big', 1), joker('big', 2), joker('small', 0), joker('small', 1)],
        2,
      );

      const loadedHand: readonly Card[] = [
        joker('big', 0),
        joker('big', 1),
        joker('big', 2),
        joker('small', 0),
        joker('small', 1),
        joker('small', 2),
        reg('spades', 2, 0),
        reg('hearts', 2, 0),
        reg('clubs', 2, 0),
        reg('diamonds', 2, 0),
        reg('spades', 2, 1),
      ];
      expect(findBeatingPlays(loadedHand, maxSingle, 2)).toEqual([]);
      expect(findBeatingPlays(loadedHand, maxPair, 2)).toEqual([]);
      expect(findBeatingPlays(loadedHand, maxTriple, 2)).toEqual([]);
      expect(findBeatingPlays(loadedHand, maxFiveDaguai, 2)).toEqual([]);
    });

    it('is pure, permutation-invariant, deduplicates malformed duplicate IDs, and never calls Math.random', () => {
      const spy = vi.spyOn(Math, 'random');
      try {
        const hand: Card[] = [
          reg('diamonds', 9),
          joker('big', 0),
          reg('spades', 9),
          reg('hearts', 7),
          joker('small', 0),
          reg('clubs', 14),
          reg('spades', 9),
        ];
        const snapshot = [...hand];
        const targetPair = expectOkPlay([reg('clubs', 6), reg('diamonds', 6)], 2);

        const forwardBeating = findBeatingPlays(hand, targetPair, 2);
        const reversedBeating = findBeatingPlays([...hand].reverse(), targetPair, 2);
        expect(hand).toEqual(snapshot);
        expect(forwardBeating).toEqual(reversedBeating);
        assertValidPlays(forwardBeating, hand, targetPair, 2);

        const forwardLeads = enumerateLeadPlays(hand, 2);
        const reversedLeads = enumerateLeadPlays([...hand].reverse(), 2);
        expect(forwardLeads).toEqual(reversedLeads);
        assertValidPlays(forwardLeads, hand, null, 2);

        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('roads 1, 2, 3 beating order and wildcard conservation', () => {
    it('orders natural pairs before wildcard pairs, conserves 大怪 over 小怪, and handles asymmetric joker pairs/triples', () => {
      const pairTen = expectOkPlay([reg('clubs', 10), reg('diamonds', 10)], 2);
      const hand: readonly Card[] = [
        reg('spades', 11),
        reg('spades', 12),
        reg('hearts', 12),
        joker('big', 0),
        joker('small', 0),
      ];

      const beating = findBeatingPlays(hand, pairTen, 2);
      assertValidPlays(beating, hand, pairTen, 2);

      expect(beating.map((play) => (play.road === 2 ? play.effectiveRank : null))).toEqual([
        12,
        11,
        'small_joker',
      ]);

      const wildJackPair = beating[1];
      expect(wildJackPair?.cards.some((c) => c.id === 'd0-joker-small')).toBe(true);
      expect(wildJackPair?.cards.some((c) => c.id === 'd0-joker-big')).toBe(false);

      const trumpPair = expectOkPlay([reg('spades', 2), reg('hearts', 2)], 2);
      const asymmetricBeats = findBeatingPlays([joker('big', 0), joker('small', 0)], trumpPair, 2);
      expect(asymmetricBeats).toHaveLength(1);
      expect(asymmetricBeats[0]).toMatchObject({
        road: 2,
        effectiveRank: 'small_joker',
        power: 13,
      });

      const smallPairTarget = expectOkPlay([joker('small', 1), joker('small', 2)], 2);
      expect(findBeatingPlays([joker('big', 0), joker('small', 0)], smallPairTarget, 2)).toEqual([]);
      const bigPairBeats = findBeatingPlays(
        [joker('big', 0), joker('big', 1), joker('small', 0)],
        smallPairTarget,
        2,
      );
      expect(bigPairBeats).toHaveLength(1);
      expect(bigPairBeats[0]).toMatchObject({ road: 2, effectiveRank: 'big_joker', power: 14 });

      const trumpTriple = expectOkPlay([reg('spades', 2), reg('hearts', 2), reg('clubs', 2)], 2);
      const tripleBeats = findBeatingPlays(
        [joker('big', 0), joker('big', 1), joker('small', 0)],
        trumpTriple,
        2,
      );
      expect(tripleBeats).toHaveLength(1);
      expect(tripleBeats[0]).toMatchObject({
        road: 3,
        effectiveRank: 'small_joker',
        power: 13,
      });
    });
  });

  describe('road 5 completeness corner cases', () => {
    it('finds exact minimal beating multi-deck flushes and emits both plain flush and SF when top 5 are a straight flush', () => {
      const targetFlush = expectOkPlay(
        [reg('hearts', 14), reg('hearts', 13), reg('hearts', 8), reg('hearts', 5), reg('hearts', 3)],
        2,
      );

      const spadeHand: readonly Card[] = [
        reg('spades', 14),
        reg('spades', 13),
        reg('spades', 9),
        reg('spades', 7),
        reg('spades', 6),
        reg('spades', 4),
        reg('spades', 3),
        reg('spades', 2),
      ];
      const lexBeats = findBeatingPlays(spadeHand, targetFlush, 2, {
        flushTieBreakMode: 'lexicographic',
      });
      assertValidPlays(lexBeats, spadeHand, targetFlush, 2, { flushTieBreakMode: 'lexicographic' });
      expect(lexBeats[0]).toMatchObject({
        road: 5,
        category: 'flush',
        compareKey: [11, 10, 6, 1, 0],
      });

      const highBeats = findBeatingPlays(spadeHand, targetFlush, 2, {
        flushTieBreakMode: 'high_card',
      });
      assertValidPlays(highBeats, spadeHand, targetFlush, 2, { flushTieBreakMode: 'high_card' });
      expect(highBeats).toHaveLength(1);
      expect(highBeats[0]).toMatchObject({
        road: 5,
        category: 'flush',
        compareKey: [12],
      });

      const sfPlusLow: readonly Card[] = [
        reg('spades', 10),
        reg('spades', 11),
        reg('spades', 12),
        reg('spades', 13),
        reg('spades', 14),
        reg('spades', 3),
      ];
      const weakFlush = expectOkPlay(
        [reg('hearts', 10), reg('hearts', 9), reg('hearts', 7), reg('hearts', 5), reg('hearts', 3)],
        2,
      );
      const mixedTierBeats = findBeatingPlays(sfPlusLow, weakFlush, 2);
      assertValidPlays(mixedTierBeats, sfPlusLow, weakFlush, 2);
      expect(mixedTierBeats[0]).toMatchObject({ road: 5, category: 'flush' });
      expect(mixedTierBeats.some((play) => play.road === 5 && play.category === 'straight_flush')).toBe(
        true,
      );
    });

    it('emits both plain mixed-suit straight and straight flush, and honors wildcardRankMode for straights, flushes, full houses and 3-wild 4+1', () => {
      const straightAndSfHand: readonly Card[] = [
        reg('spades', 3),
        reg('hearts', 3),
        reg('spades', 4),
        reg('spades', 5),
        reg('spades', 6),
        reg('spades', 7),
      ];
      const lowStraight = expectOkPlay(
        [reg('spades', 14), reg('hearts', 2), reg('clubs', 3), reg('diamonds', 4), reg('spades', 5)],
        2,
      );
      const beats = findBeatingPlays(straightAndSfHand, lowStraight, 2);
      assertValidPlays(beats, straightAndSfHand, lowStraight, 2);
      expect(beats.map((play) => (play.road === 5 ? play.category : null))).toEqual([
        'straight',
        'straight_flush',
      ]);

      const wildStraightHand: readonly Card[] = [
        reg('spades', 3),
        reg('hearts', 4),
        reg('clubs', 5),
        reg('diamonds', 6),
        joker('small', 0),
      ];
      const straight6 = expectOkPlay(
        [reg('spades', 2), reg('hearts', 3), reg('clubs', 4), reg('diamonds', 5), reg('spades', 6)],
        2,
      );
      expect(
        findBeatingPlays(wildStraightHand, straight6, 2, { wildcardRankMode: 'strongest' }),
      ).toHaveLength(1);
      expect(
        findBeatingPlays(wildStraightHand, straight6, 2, { wildcardRankMode: 'weakest' }),
      ).toEqual([]);

      const oneWildFhHand: readonly Card[] = [
        reg('spades', 7),
        reg('hearts', 7),
        reg('clubs', 13),
        reg('diamonds', 13),
        joker('small', 0),
      ];
      const fhAce = expectOkPlay(
        [reg('spades', 14), reg('hearts', 14), reg('clubs', 14), reg('spades', 3), reg('hearts', 3)],
        7,
      );
      const fhTen = expectOkPlay(
        [reg('spades', 10), reg('hearts', 10), reg('clubs', 10), reg('spades', 3), reg('hearts', 3)],
        7,
      );
      const fhStrong = findBeatingPlays(oneWildFhHand, fhAce, 7, { wildcardRankMode: 'strongest' });
      expect(fhStrong).toHaveLength(1);
      expect(fhStrong[0]).toMatchObject({ road: 5, category: 'full_house', compareKey: [12] });

      expect(findBeatingPlays(oneWildFhHand, fhAce, 7, { wildcardRankMode: 'weakest' })).toEqual([]);
      const fhWeak = findBeatingPlays(oneWildFhHand, fhTen, 7, { wildcardRankMode: 'weakest' });
      expect(fhWeak).toHaveLength(1);
      expect(fhWeak[0]).toMatchObject({ road: 5, category: 'full_house', compareKey: [10] });

      const threeWildStrongHand: readonly Card[] = [
        reg('spades', 7),
        reg('spades', 3),
        reg('hearts', 3),
        joker('small', 0),
        joker('small', 1),
        joker('big', 0),
      ];
      const quadSix = expectOkPlay(
        [reg('spades', 6), reg('hearts', 6), reg('clubs', 6), reg('diamonds', 6), reg('spades', 4)],
        2,
      );
      const strongQuadBeats = findBeatingPlays(threeWildStrongHand, quadSix, 2, {
        wildcardRankMode: 'strongest',
      });
      assertValidPlays(strongQuadBeats, threeWildStrongHand, quadSix, 2, {
        wildcardRankMode: 'strongest',
      });
      expect(
        strongQuadBeats.some(
          (play) =>
            play.road === 5 && play.category === 'four_plus_one' && play.compareKey[0] === 4,
        ),
      ).toBe(true);

      const threeWildWeakHand: readonly Card[] = [
        reg('spades', 7),
        reg('spades', 8),
        reg('hearts', 8),
        joker('small', 0),
        joker('small', 1),
        joker('big', 0),
      ];
      const weakQuadBeats = findBeatingPlays(threeWildWeakHand, quadSix, 2, {
        wildcardRankMode: 'weakest',
      });
      assertValidPlays(weakQuadBeats, threeWildWeakHand, quadSix, 2, {
        wildcardRankMode: 'weakest',
      });
      expect(
        weakQuadBeats.some(
          (play) =>
            play.road === 5 && play.category === 'four_plus_one' && play.compareKey[0] === 4,
        ),
      ).toBe(true);

      const fiveKindHand: readonly Card[] = [
        reg('spades', 7),
        reg('hearts', 7),
        reg('clubs', 7),
        reg('diamonds', 7),
        joker('big', 0),
      ];
      const quadAce = expectOkPlay(
        [reg('spades', 14), reg('hearts', 14), reg('clubs', 14), reg('diamonds', 14), reg('spades', 3)],
        2,
      );
      const fiveKindBeat = findBeatingPlays(fiveKindHand, quadAce, 2);
      expect(fiveKindBeat).toHaveLength(1);
      expect(fiveKindBeat[0]).toMatchObject({ road: 5, category: 'five_of_a_kind', compareKey: [4] });
    });
  });

  describe('brute-force combinatorial oracle completeness proof', () => {
    it('matches exhaustive subset enumeration across seeded multi-joker subhands, modes, trumps and all 4 option combos', () => {
      const rng = createPrng(20261218);
      const daguaiDeck = createDeck('daguai');
      const zhongguaiDeck = createDeck('zhongguai');

      const daguaiJokers = daguaiDeck.filter((c) => c.kind === 'joker');
      const daguaiRegulars = daguaiDeck.filter((c) => c.kind === 'regular');
      const zhongguaiJokers = zhongguaiDeck.filter((c) => c.kind === 'joker');
      const zhongguaiRegulars = zhongguaiDeck.filter((c) => c.kind === 'regular');

      const subhands: (readonly Card[])[] = [
        shuffleWithRng(daguaiDeck, rng).slice(0, 10),
        shuffleWithRng(zhongguaiDeck, rng).slice(0, 10),
        [
          ...daguaiJokers.slice(0, 3),
          ...shuffleWithRng(daguaiRegulars, rng).slice(0, 6),
        ],
        [
          ...zhongguaiJokers.slice(0, 4),
          ...shuffleWithRng(zhongguaiRegulars, rng).slice(0, 5),
        ],
        [
          ...daguaiJokers.slice(0, 5),
          ...shuffleWithRng(daguaiRegulars, rng).slice(0, 4),
        ],
        [
          reg('spades', 14, 0),
          reg('spades', 14, 1),
          reg('spades', 13, 0),
          reg('spades', 12, 0),
          reg('spades', 11, 0),
          reg('spades', 10, 0),
          reg('spades', 7, 0),
          reg('spades', 3, 0),
          joker('small', 0),
        ],
        [
          reg('spades', 7, 0),
          reg('hearts', 7, 0),
          reg('spades', 8, 0),
          reg('hearts', 8, 0),
          reg('clubs', 12, 0),
          reg('diamonds', 12, 0),
          joker('small', 0),
          joker('small', 1),
          joker('big', 0),
        ],
        [
          reg('spades', 4, 0),
          reg('spades', 5, 0),
          reg('hearts', 5, 0),
          reg('spades', 9, 0),
          reg('diamonds', 9, 0),
          reg('clubs', 2, 0),
          joker('small', 0),
          joker('small', 1),
          joker('big', 0),
        ],
        [
          reg('hearts', 2, 0),
          reg('hearts', 2, 1),
          reg('hearts', 7, 0),
          reg('hearts', 7, 1),
          reg('hearts', 13, 0),
          reg('hearts', 9, 0),
          reg('hearts', 3, 0),
          joker('small', 0),
          joker('big', 0),
        ],
      ];

      const optionMatrix: readonly EvalRuleOptions[] = [
        { wildcardRankMode: 'strongest', flushTieBreakMode: 'lexicographic' },
        { wildcardRankMode: 'strongest', flushTieBreakMode: 'high_card' },
        { wildcardRankMode: 'weakest', flushTieBreakMode: 'lexicographic' },
        { wildcardRankMode: 'weakest', flushTieBreakMode: 'high_card' },
      ];

      const trumpRanks: readonly RegularRank[] = [2, 7, 14];

      for (const trumpRank of trumpRanks) {
        for (const options of optionMatrix) {
          const targets: readonly EvaluatedPlay[] = [
            expectOkPlay([reg('clubs', 8)], trumpRank, options),
            expectOkPlay([reg('clubs', 8), reg('diamonds', 8)], trumpRank, options),
            expectOkPlay([reg('clubs', 8), reg('diamonds', 8), reg('hearts', 8)], trumpRank, options),
            expectOkPlay(
              [reg('spades', 3), reg('hearts', 4), reg('clubs', 5), reg('diamonds', 6), reg('spades', 7)],
              trumpRank,
              options,
            ),
            expectOkPlay(
              [reg('clubs', 13), reg('clubs', 11), reg('clubs', 9), reg('clubs', 6), reg('clubs', 4)],
              trumpRank,
              options,
            ),
            expectOkPlay(
              [reg('spades', 6), reg('hearts', 6), reg('clubs', 6), reg('spades', 4), reg('hearts', 4)],
              trumpRank,
              options,
            ),
            expectOkPlay(
              [reg('spades', 6), reg('hearts', 6), reg('clubs', 6), reg('diamonds', 6), reg('spades', 4)],
              trumpRank,
              options,
            ),
            expectOkPlay(
              [reg('hearts', 4), reg('hearts', 5), reg('hearts', 6), reg('hearts', 7), reg('hearts', 8)],
              trumpRank,
              options,
            ),
            expectOkPlay(
              [reg('spades', 5, 0), reg('hearts', 5, 0), reg('clubs', 5, 0), reg('diamonds', 5, 0), reg('spades', 5, 1)],
              trumpRank,
              options,
            ),
          ];

          for (const hand of subhands) {
            const oracleByRoad: Record<1 | 2 | 3 | 5, EvaluatedPlay[]> = {
              1: [],
              2: [],
              3: [],
              5: [],
            };
            for (const road of [1, 2, 3, 5] as const) {
              enumerateCombinations(hand, road, (subset) => {
                const res = evaluatePlay(subset, trumpRank, options);
                if (res.ok) {
                  oracleByRoad[road].push(res.value);
                }
              });
            }

            const leads = enumerateLeadPlays(hand, trumpRank, options);
            assertValidPlays(leads, hand, null, trumpRank, options);
            const leadKeys = new Set(leads.map((play) => playClassKey(play, options.flushTieBreakMode)));
            const leadCategories = new Set(
              leads.filter((p): p is FiveCardPlay => p.road === 5).map((p) => p.category),
            );
            for (const road of [1, 2, 3, 5] as const) {
              for (const oraclePlay of oracleByRoad[road]) {
                if (oraclePlay.road === 5 && oraclePlay.category === 'flush') {
                  expect(leadCategories.has('flush')).toBe(true);
                } else {
                  expect(leadKeys.has(playClassKey(oraclePlay, options.flushTieBreakMode))).toBe(true);
                }
              }
            }

            for (const target of targets) {
              const oracleBeats = oracleByRoad[target.road].filter((play) =>
                canBeat(play, target, options),
              );
              const actual = findBeatingPlays(hand, target, trumpRank, options);
              assertValidPlays(actual, hand, target, trumpRank, options);

              expect(actual.length > 0).toBe(oracleBeats.length > 0);

              const actualKeys = new Set(
                actual.map((play) => playClassKey(play, options.flushTieBreakMode)),
              );
              const actualCategories = new Set(
                actual.filter((p): p is FiveCardPlay => p.road === 5).map((p) => p.category),
              );

              let oracleMinFlush: FiveCardPlay | null = null;
              for (const beat of oracleBeats) {
                if (beat.road === 5) {
                  expect(actualCategories.has(beat.category)).toBe(true);
                  if (beat.category === 'flush') {
                    if (
                      oracleMinFlush === null ||
                      comparePlays(beat, oracleMinFlush, options) === -1
                    ) {
                      oracleMinFlush = beat;
                    }
                  } else {
                    expect(actualKeys.has(playClassKey(beat, options.flushTieBreakMode))).toBe(true);
                  }
                } else {
                  expect(actualKeys.has(playClassKey(beat, options.flushTieBreakMode))).toBe(true);
                }
              }

              if (oracleMinFlush !== null) {
                const actualFlushes = actual.filter(
                  (play): play is FiveCardPlay => play.road === 5 && play.category === 'flush',
                );
                expect(actualFlushes.length).toBeGreaterThan(0);
                let actualMinFlush: FiveCardPlay | null = null;
                for (const flush of actualFlushes) {
                  if (
                    actualMinFlush === null ||
                    comparePlays(flush, actualMinFlush, options) === -1
                  ) {
                    actualMinFlush = flush;
                  }
                }
                expect(actualMinFlush).not.toBeNull();
                if (actualMinFlush !== null) {
                  expect(comparePlays(actualMinFlush, oracleMinFlush, options)).toBe(0);
                }
              }
            }
          }
        }
      }
    });
  });

  describe('ordering policy and getHintPlays one-shot finish promotion', () => {
    it('delegates to findBeatingPlays when responding and promotes one-shot finishes when leading', () => {
      const fiveFinishHand: readonly Card[] = [
        reg('spades', 7),
        reg('hearts', 7),
        reg('clubs', 7),
        reg('diamonds', 7),
        joker('small', 0),
      ];
      const fiveHints = getHintPlays(fiveFinishHand, null, 2);
      assertValidPlays(fiveHints, fiveFinishHand, null, 2);
      expect(fiveHints[0]).toMatchObject({
        road: 5,
        category: 'five_of_a_kind',
        compareKey: [4],
      });

      const twoFinishHand: readonly Card[] = [reg('spades', 7), joker('small', 0)];
      const twoHints = getHintPlays(twoFinishHand, null, 2);
      assertValidPlays(twoHints, twoFinishHand, null, 2);
      expect(twoHints[0]).toMatchObject({ road: 2, effectiveRank: 7 });

      const threeFinishHand: readonly Card[] = [reg('spades', 7), reg('hearts', 7), joker('small', 0)];
      const threeHints = getHintPlays(threeFinishHand, null, 2);
      assertValidPlays(threeHints, threeFinishHand, null, 2);
      expect(threeHints[0]).toMatchObject({ road: 3, effectiveRank: 7 });

      const targetSingle = expectOkPlay([reg('hearts', 5)], 2);
      expect(getHintPlays(fiveFinishHand, targetSingle, 2)).toEqual(
        findBeatingPlays(fiveFinishHand, targetSingle, 2),
      );
    });

    it('orders natural multi-card leads ahead of wildcard plays and singles on 27-card opening hands', () => {
      const hands = dealHands('daguai', 42);
      const firstHand = hands[0];
      expect(firstHand).toBeDefined();
      if (firstHand === undefined) return;

      const leads = enumerateLeadPlays(firstHand, 2);
      assertValidPlays(leads, firstHand, null, 2);
      expect(leads.length).toBeGreaterThan(0);

      const firstNaturalSingleIdx = leads.findIndex(
        (play) => play.road === 1 && play.cards.every((c) => c.kind === 'regular'),
      );
      const firstWildIdx = leads.findIndex((play) =>
        play.cards.some((c) => c.kind === 'joker'),
      );
      if (firstNaturalSingleIdx !== -1 && firstWildIdx !== -1) {
        expect(firstNaturalSingleIdx).toBeLessThan(firstWildIdx);
      }
      expect(leads[0]?.road).toBeGreaterThanOrEqual(2);
    });
  });

  describe('27-card dealt hands and adversarial stress tests', () => {
    it('stays sound, bounded (<300 plays), and fast across dealt hands and 4 adversarial 27-card hands', () => {
      const daguaiHands = dealHands('daguai', 2026);
      const zhongguaiHands = dealHands('zhongguai', 2026);

      const sixJokers: readonly Card[] = [
        joker('big', 0),
        joker('big', 1),
        joker('big', 2),
        joker('small', 0),
        joker('small', 1),
        joker('small', 2),
      ];

      const sixJokersDiverse: readonly Card[] = [
        ...sixJokers,
        ...Array.from({ length: 21 }, (_, idx) => {
          const suit = SUITS[idx % SUITS.length] ?? 'spades';
          const rank = REGULAR_RANKS[idx % REGULAR_RANKS.length] ?? 2;
          return reg(suit, rank, Math.floor(idx / 13), `adv1-${idx}`);
        }),
      ];

      const monoSuit27: Card[] = [];
      for (let d = 0; d < 3; d += 1) {
        for (let i = 0; i < 9; i += 1) {
          const rank = REGULAR_RANKS[i] ?? 2;
          monoSuit27.push(reg('spades', rank, d, `adv2-${d}-${rank}`));
        }
      }

      const sixJokersMonoSuit: readonly Card[] = [
        ...sixJokers,
        ...monoSuit27.slice(0, 21).map((c, idx) => ({ ...c, id: `adv3-${idx}` })),
      ];

      const thirteenPairsPlusOne: readonly Card[] = [
        ...REGULAR_RANKS.flatMap((rank) => [
          reg('spades', rank, 0, `adv4-s-${rank}`),
          reg('hearts', rank, 0, `adv4-h-${rank}`),
        ]),
        reg('clubs', 14, 1, 'adv4-extra-ace'),
      ];

      const allHands: readonly (readonly Card[])[] = [
        ...daguaiHands,
        ...zhongguaiHands,
        sixJokersDiverse,
        monoSuit27,
        sixJokersMonoSuit,
        thirteenPairsPlusOne,
      ];

      const targets: readonly EvaluatedPlay[] = [
        expectOkPlay([reg('clubs', 7)], 5),
        expectOkPlay([reg('clubs', 7), reg('diamonds', 7)], 5),
        expectOkPlay([reg('clubs', 7), reg('diamonds', 7), reg('hearts', 7)], 5),
        expectOkPlay(
          [reg('spades', 4), reg('hearts', 5), reg('clubs', 6), reg('diamonds', 7), reg('spades', 8)],
          5,
        ),
        expectOkPlay(
          [reg('hearts', 14), reg('hearts', 12), reg('hearts', 9), reg('hearts', 6), reg('hearts', 3)],
          5,
        ),
        expectOkPlay(
          [reg('spades', 9), reg('hearts', 9), reg('clubs', 9), reg('spades', 3), reg('hearts', 3)],
          5,
        ),
      ];

      const start = performance.now();
      for (const hand of allHands) {
        expect(hand).toHaveLength(27);
        const leads = enumerateLeadPlays(hand, 5);
        expect(leads.length).toBeGreaterThan(0);
        expect(leads.length).toBeLessThan(300);
        assertValidPlays(leads, hand, null, 5);

        for (const target of targets) {
          const beats = findBeatingPlays(hand, target, 5);
          expect(beats.length).toBeLessThan(300);
          assertValidPlays(beats, hand, target, 5);
        }
      }
      const elapsedMs = performance.now() - start;
      expect(elapsedMs).toBeLessThan(2000);
    });
  });
});
