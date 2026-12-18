import { describe, expect, it, vi } from 'vitest';
import { REGULAR_RANKS, SUITS } from '../../src/engine/deck';
import {
  canBeat,
  comparePlays,
  evaluateAllInterpretations,
  evaluatePlay,
} from '../../src/engine/evaluator';
import type {
  Card,
  EvalRuleOptions,
  EvaluatedPlay,
  FiveCardCategory,
  FiveCardPlay,
  JokerCard,
  RegularCard,
  RegularRank,
  Suit,
} from '../../src/engine/types';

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
    throw new Error(`Expected ok play, got error ${result.error}`);
  }
  return result.value;
}

function expectFiveCardPlay(
  cards: readonly Card[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): FiveCardPlay {
  const play = expectOkPlay(cards, trumpRank, options);
  expect(play.road).toBe(5);
  if (play.road !== 5) {
    throw new Error(`Expected road 5 play, got road ${play.road}`);
  }
  return play;
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) {
    return [[...items]];
  }
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += 1) {
    const current = items[i];
    if (current === undefined) continue;
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const tail of permutations(rest)) {
      result.push([current, ...tail]);
    }
  }
  return result;
}

function materializePlay(play: EvaluatedPlay): readonly Card[] {
  const subsById = new Map(play.substitutions.map((sub) => [sub.cardId, sub] as const));
  let fallbackSuitIndex = 0;

  return play.cards.map((card, index): Card => {
    const sub = subsById.get(card.id);
    if (sub === undefined) {
      return card;
    }
    if (sub.asKind === 'small_joker') {
      return {
        id: `mat-${index}-${card.id}`,
        kind: 'joker',
        joker: 'small',
        deckIndex: 10 + index,
      };
    }
    const suit = sub.asSuit ?? SUITS[fallbackSuitIndex++ % SUITS.length] ?? 'spades';
    return {
      id: `mat-${index}-${card.id}`,
      kind: 'regular',
      suit,
      rank: sub.asRank,
      deckIndex: 10 + index,
    };
  });
}

describe('engine/evaluator', () => {
  describe('input validation precedence, purity and immutability', () => {
    it('rejects illegal card counts (0, 4, 6, 7, 27) before duplicate ID checks', () => {
      const cardA = reg('spades', 7, 0, 'dup-id');
      const invalidCountInputs: readonly (readonly Card[])[] = [
        [],
        [reg('spades', 7), reg('hearts', 7), reg('clubs', 7), reg('diamonds', 7)],
        [joker('big', 0), joker('big', 1), joker('small', 0), joker('small', 1)],
        [cardA, cardA, cardA, cardA],
        [
          reg('spades', 2),
          reg('hearts', 3),
          reg('clubs', 4),
          reg('diamonds', 5),
          reg('spades', 6),
          reg('hearts', 7),
        ],
        [cardA, cardA, cardA, cardA, cardA, cardA],
        Array.from({ length: 27 }, (_, idx) => reg('spades', 7, idx, `c-${idx}`)),
      ];

      for (const cards of invalidCountInputs) {
        expect(evaluatePlay(cards, 2)).toEqual({ ok: false, error: 'INVALID_CARD_COUNT' });
        expect(evaluateAllInterpretations(cards, 2)).toEqual([]);
      }
    });

    it('rejects duplicate card IDs on legal road lengths (2, 3, 5) before pattern validation', () => {
      const sameIdPair = [reg('spades', 7, 0, 'dup'), reg('spades', 7, 0, 'dup')];
      const mismatchedFaceSameId = [reg('spades', 3, 0, 'dup'), reg('hearts', 9, 0, 'dup')];
      const sameIdTriple = [reg('spades', 7, 0, 'dup'), reg('hearts', 7, 0), reg('clubs', 7, 0, 'dup')];
      const sameIdFive = [
        reg('spades', 3, 0, 'dup'),
        reg('hearts', 4, 0),
        reg('clubs', 5, 0),
        reg('diamonds', 6, 0),
        reg('spades', 9, 0, 'dup'),
      ];

      for (const cards of [sameIdPair, mismatchedFaceSameId, sameIdTriple, sameIdFive]) {
        expect(evaluatePlay(cards, 2)).toEqual({ ok: false, error: 'DUPLICATE_CARD_ID' });
        expect(evaluateAllInterpretations(cards, 2)).toEqual([]);
      }
    });

    it('accepts multi-deck identical faces with distinct IDs and never mutates caller input', () => {
      const input: Card[] = [reg('spades', 7, 0), reg('spades', 7, 1)];
      const snapshot = [...input];
      const play = expectOkPlay(input, 2);

      expect(play.road).toBe(2);
      if (play.road === 2) {
        expect(play.effectiveRank).toBe(7);
        expect(play.substitutions).toEqual([]);
      }
      expect(input).toEqual(snapshot);

      input.push(reg('hearts', 9, 0));
      expect(play.cards).toHaveLength(2);
    });

    it('never calls Math.random during evaluation or comparison', () => {
      const spy = vi.spyOn(Math, 'random');
      try {
        const a = expectOkPlay([joker('big', 0), reg('spades', 3), reg('hearts', 4), reg('clubs', 5), reg('diamonds', 6)], 5);
        const b = expectOkPlay([joker('small', 0), reg('hearts', 13), reg('hearts', 9), reg('hearts', 6), reg('hearts', 3)], 5);
        evaluateAllInterpretations(a.cards, 5);
        comparePlays(a, b);
        canBeat(b, a);
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('roads 1, 2, 3 and asymmetric joker substitutions', () => {
    it('evaluates singles across trump ranks with empty substitutions and 1-tuple cards', () => {
      const big = expectOkPlay([joker('big', 0)], 7);
      const small = expectOkPlay([joker('small', 0)], 7);
      const trump = expectOkPlay([reg('hearts', 7)], 7);
      const ace = expectOkPlay([reg('spades', 14)], 7);
      const two = expectOkPlay([reg('clubs', 2)], 7);

      expect(big).toMatchObject({ road: 1, effectiveRank: 'big_joker', power: 14, substitutions: [] });
      expect(small).toMatchObject({ road: 1, effectiveRank: 'small_joker', power: 13, substitutions: [] });
      expect(trump).toMatchObject({ road: 1, effectiveRank: 7, power: 12, substitutions: [] });
      expect(ace).toMatchObject({ road: 1, effectiveRank: 14, power: 11, substitutions: [] });
      expect(two).toMatchObject({ road: 1, effectiveRank: 2, power: 0, substitutions: [] });

      expect(canBeat(big, small)).toBe(true);
      expect(canBeat(small, trump)).toBe(true);
      expect(canBeat(trump, ace)).toBe(true);
      expect(canBeat(ace, two)).toBe(true);
    });

    it('covers all 7 pair compositions including asymmetric [大怪, 小怪] = Pair(small_joker)', () => {
      const natPair = expectOkPlay([reg('spades', 7, 0), reg('hearts', 7, 0)], 5);
      expect(natPair).toMatchObject({ road: 2, effectiveRank: 7, substitutions: [] });

      expect(evaluatePlay([reg('spades', 7), reg('hearts', 8)], 5)).toEqual({
        ok: false,
        error: 'INVALID_PATTERN',
      });

      const smallWildPair = expectOkPlay([joker('small', 0), reg('hearts', 13)], 5);
      expect(smallWildPair).toMatchObject({
        road: 2,
        effectiveRank: 13,
        substitutions: [{ cardId: 'd0-joker-small', asKind: 'regular', asRank: 13 }],
      });
      expect('asSuit' in (smallWildPair.substitutions[0] ?? {})).toBe(false);

      const bigWildPair = expectOkPlay([joker('big', 0), reg('hearts', 13)], 5);
      expect(bigWildPair).toMatchObject({
        road: 2,
        effectiveRank: 13,
        substitutions: [{ cardId: 'd0-joker-big', asKind: 'regular', asRank: 13 }],
      });
      expect('asSuit' in (bigWildPair.substitutions[0] ?? {})).toBe(false);

      const pairSmall = expectOkPlay([joker('small', 0), joker('small', 1)], 5);
      const pairMixed = expectOkPlay([joker('big', 0), joker('small', 0)], 5);
      const pairBig = expectOkPlay([joker('big', 0), joker('big', 1)], 5);

      expect(pairSmall).toMatchObject({
        road: 2,
        effectiveRank: 'small_joker',
        power: 13,
        substitutions: [],
      });
      expect(pairMixed).toMatchObject({
        road: 2,
        effectiveRank: 'small_joker',
        power: 13,
        substitutions: [{ cardId: 'd0-joker-big', asKind: 'small_joker', asRank: 'small_joker' }],
      });
      expect('asSuit' in (pairMixed.substitutions[0] ?? {})).toBe(false);
      expect(pairBig).toMatchObject({
        road: 2,
        effectiveRank: 'big_joker',
        power: 14,
        substitutions: [],
      });

      expect(comparePlays(pairMixed, pairSmall)).toBe(0);
      expect(canBeat(pairMixed, pairSmall)).toBe(false);
      expect(canBeat(pairBig, pairMixed)).toBe(true);
    });

    it('covers all 13 triple compositions including 2-deck and 3-deck joker triples', () => {
      const natTriple = expectOkPlay([reg('spades', 9), reg('hearts', 9), reg('clubs', 9)], 2);
      expect(natTriple).toMatchObject({ road: 3, effectiveRank: 9, substitutions: [] });

      expect(evaluatePlay([reg('spades', 9), reg('hearts', 9), reg('clubs', 10)], 2)).toEqual({
        ok: false,
        error: 'INVALID_PATTERN',
      });
      expect(evaluatePlay([joker('small', 0), reg('spades', 9), reg('hearts', 10)], 2)).toEqual({
        ok: false,
        error: 'INVALID_PATTERN',
      });
      expect(evaluatePlay([joker('big', 0), reg('spades', 9), reg('hearts', 10)], 2)).toEqual({
        ok: false,
        error: 'INVALID_PATTERN',
      });

      const oneSmall = expectOkPlay([joker('small', 0), reg('spades', 9), reg('hearts', 9)], 2);
      expect(oneSmall).toMatchObject({
        road: 3,
        effectiveRank: 9,
        substitutions: [{ cardId: 'd0-joker-small', asKind: 'regular', asRank: 9 }],
      });

      const oneBig = expectOkPlay([joker('big', 0), reg('spades', 9), reg('hearts', 9)], 2);
      expect(oneBig).toMatchObject({
        road: 3,
        effectiveRank: 9,
        substitutions: [{ cardId: 'd0-joker-big', asKind: 'regular', asRank: 9 }],
      });

      const twoWildsMixed = expectOkPlay([joker('small', 0), joker('big', 0), reg('spades', 9)], 2);
      expect(twoWildsMixed).toMatchObject({
        road: 3,
        effectiveRank: 9,
        substitutions: [
          { cardId: 'd0-joker-big', asKind: 'regular', asRank: 9 },
          { cardId: 'd0-joker-small', asKind: 'regular', asRank: 9 },
        ],
      });

      const twoSmalls = expectOkPlay([joker('small', 1), joker('small', 0), reg('spades', 9)], 2);
      expect(twoSmalls.substitutions.map((sub) => sub.cardId)).toEqual([
        'd0-joker-small',
        'd1-joker-small',
      ]);

      const twoBigs = expectOkPlay([joker('big', 1), joker('big', 0), reg('spades', 9)], 2);
      expect(twoBigs.substitutions.map((sub) => sub.cardId)).toEqual([
        'd0-joker-big',
        'd1-joker-big',
      ]);

      const tripleSmall = expectOkPlay([joker('small', 0), joker('small', 1), joker('small', 2)], 2);
      const oneBigTwoSmall = expectOkPlay([joker('big', 0), joker('small', 0), joker('small', 1)], 2);
      const twoBigOneSmall = expectOkPlay([joker('big', 1), joker('big', 0), joker('small', 0)], 2);
      const tripleBig = expectOkPlay([joker('big', 0), joker('big', 1), joker('big', 2)], 2);

      expect(tripleSmall).toMatchObject({ effectiveRank: 'small_joker', power: 13, substitutions: [] });
      expect(oneBigTwoSmall).toMatchObject({
        effectiveRank: 'small_joker',
        power: 13,
        substitutions: [{ cardId: 'd0-joker-big', asKind: 'small_joker', asRank: 'small_joker' }],
      });
      expect(twoBigOneSmall).toMatchObject({
        effectiveRank: 'small_joker',
        power: 13,
        substitutions: [
          { cardId: 'd0-joker-big', asKind: 'small_joker', asRank: 'small_joker' },
          { cardId: 'd1-joker-big', asKind: 'small_joker', asRank: 'small_joker' },
        ],
      });
      expect(tripleBig).toMatchObject({ effectiveRank: 'big_joker', power: 14, substitutions: [] });

      expect(comparePlays(twoBigOneSmall, tripleSmall)).toBe(0);
      expect(canBeat(tripleBig, twoBigOneSmall)).toBe(true);
    });
  });

  describe('straights and straight flushes: windows, wrap-around and trump reversion', () => {
    it('evaluates all 10 valid straight windows in strictly ascending order with trump reversion', () => {
      const windows: readonly (readonly [RegularRank, RegularRank, RegularRank, RegularRank, RegularRank])[] = [
        [14, 2, 3, 4, 5],
        [2, 3, 4, 5, 6],
        [3, 4, 5, 6, 7],
        [4, 5, 6, 7, 8],
        [5, 6, 7, 8, 9],
        [6, 7, 8, 9, 10],
        [7, 8, 9, 10, 11],
        [8, 9, 10, 11, 12],
        [9, 10, 11, 12, 13],
        [10, 11, 12, 13, 14],
      ];

      for (const trumpRank of [2, 5, 7, 14] as const) {
        const straights = windows.map(([r0, r1, r2, r3, r4]) =>
          expectFiveCardPlay(
            [
              reg('spades', r0),
              reg('hearts', r1),
              reg('clubs', r2),
              reg('diamonds', r3),
              reg('spades', r4),
            ],
            trumpRank,
          ),
        );
        const straightFlushes = windows.map((ranks) =>
          expectFiveCardPlay(
            ranks.map((rank) => reg('hearts', rank)),
            trumpRank,
          ),
        );

        for (let i = 0; i < windows.length; i += 1) {
          const st = straights[i];
          const sf = straightFlushes[i];
          expect(st?.category).toBe('straight');
          expect(st?.categoryTier).toBe(1);
          expect(st?.compareKey).toEqual([5 + i]);

          expect(sf?.category).toBe('straight_flush');
          expect(sf?.categoryTier).toBe(5);
          expect(sf?.compareKey).toEqual([5 + i]);

          if (i > 0) {
            const prevSt = straights[i - 1];
            const prevSf = straightFlushes[i - 1];
            if (st !== undefined && prevSt !== undefined) {
              expect(canBeat(st, prevSt)).toBe(true);
            }
            if (sf !== undefined && prevSf !== undefined) {
              expect(canBeat(sf, prevSf)).toBe(true);
            }
          }
        }
      }
    });

    it('rejects wrap-around straights and duplicate-rank straights, downgrading same-suit to flush', () => {
      const invalidMixed: readonly (readonly Card[])[] = [
        [reg('spades', 12), reg('hearts', 13), reg('clubs', 14), reg('diamonds', 2), reg('spades', 3)],
        [reg('spades', 11), reg('hearts', 12), reg('clubs', 13), reg('diamonds', 14), reg('spades', 2)],
        [reg('spades', 13), reg('hearts', 14), reg('clubs', 2), reg('diamonds', 3), reg('spades', 4)],
        [joker('big', 0), reg('spades', 12), reg('hearts', 13), reg('clubs', 14), reg('diamonds', 2)],
        [joker('big', 0), joker('small', 0), reg('spades', 13), reg('hearts', 14), reg('clubs', 2)],
        [reg('spades', 3), reg('hearts', 3), reg('clubs', 4), reg('diamonds', 5), reg('spades', 6)],
        [reg('spades', 5), reg('hearts', 5), reg('clubs', 6), reg('diamonds', 7), joker('big', 0)],
      ];

      for (const cards of invalidMixed) {
        expect(evaluatePlay(cards, 2)).toEqual({ ok: false, error: 'INVALID_PATTERN' });
      }

      const suitedWrap = expectFiveCardPlay(
        [reg('spades', 12), reg('spades', 13), reg('spades', 14), reg('spades', 2), reg('spades', 3)],
        2,
      );
      expect(suitedWrap.category).toBe('flush');
      expect(suitedWrap.categoryTier).toBe(2);

      const suitedWildWrap = expectFiveCardPlay(
        [joker('big', 0), reg('spades', 12), reg('spades', 13), reg('spades', 14), reg('spades', 2)],
        5,
      );
      expect(suitedWildWrap.category).toBe('flush');

      const suitedDupRank = expectFiveCardPlay(
        [reg('spades', 5, 0), reg('spades', 5, 1), reg('spades', 6), reg('spades', 7), joker('big', 0)],
        2,
      );
      expect(suitedDupRank.category).toBe('flush');
    });
  });

  describe('five-card 6-tier hierarchy, auto-max traps and theoretical maximums', () => {
    it('strictly orders all 6 tiers (strongest tier k loses to weakest tier k+1)', () => {
      const topStraight = expectFiveCardPlay(
        [reg('spades', 10), reg('hearts', 11), reg('clubs', 12), reg('diamonds', 13), reg('spades', 14)],
        2,
      );
      const lowFlush = expectFiveCardPlay(
        [reg('spades', 3), reg('spades', 4), reg('spades', 5), reg('spades', 6), reg('spades', 8)],
        2,
      );
      const topFlush = expectFiveCardPlay(
        [reg('hearts', 2, 0), reg('hearts', 2, 1), reg('hearts', 2, 2), reg('hearts', 14), reg('hearts', 13)],
        2,
      );
      const lowFullHouse = expectFiveCardPlay(
        [reg('spades', 3), reg('hearts', 3), reg('clubs', 3), reg('spades', 4), reg('hearts', 4)],
        2,
      );
      const topFullHouse = expectFiveCardPlay(
        [reg('spades', 2), reg('hearts', 2), reg('clubs', 2), reg('spades', 14), reg('hearts', 14)],
        2,
      );
      const lowFourPlusOne = expectFiveCardPlay(
        [reg('spades', 3), reg('hearts', 3), reg('clubs', 3), reg('diamonds', 3), reg('spades', 4)],
        2,
      );
      const topFourPlusOne = expectFiveCardPlay(
        [reg('spades', 2), reg('hearts', 2), reg('clubs', 2), reg('diamonds', 2), reg('spades', 14)],
        2,
      );
      const lowStraightFlush = expectFiveCardPlay(
        [reg('clubs', 14), reg('clubs', 2), reg('clubs', 3), reg('clubs', 4), reg('clubs', 5)],
        2,
      );
      const topStraightFlush = expectFiveCardPlay(
        [reg('diamonds', 10), reg('diamonds', 11), reg('diamonds', 12), reg('diamonds', 13), reg('diamonds', 14)],
        2,
      );
      const lowFiveKind = expectFiveCardPlay(
        [reg('spades', 3, 0), reg('hearts', 3, 0), reg('clubs', 3, 0), reg('diamonds', 3, 0), reg('spades', 3, 1)],
        2,
      );

      expect(canBeat(lowFlush, topStraight)).toBe(true);
      expect(canBeat(lowFullHouse, topFlush)).toBe(true);
      expect(canBeat(lowFourPlusOne, topFullHouse)).toBe(true);
      expect(canBeat(lowStraightFlush, topFourPlusOne)).toBe(true);
      expect(canBeat(lowFiveKind, topStraightFlush)).toBe(true);
    });

    it('enforces the Auto-Max rule on every classic multi-tier trap in both strongest and weakest modes', () => {
      const traps: readonly {
        readonly cards: readonly Card[];
        readonly trump: RegularRank;
        readonly expectedCategory: FiveCardCategory;
        readonly expectedTier: 1 | 2 | 3 | 4 | 5 | 6;
      }[] = [
        {
          cards: [reg('spades', 3), reg('hearts', 3), reg('clubs', 3), joker('big', 0), reg('diamonds', 4)],
          trump: 2,
          expectedCategory: 'four_plus_one',
          expectedTier: 4,
        },
        {
          cards: [reg('spades', 4, 0), reg('spades', 4, 1), reg('spades', 4, 2), reg('spades', 3, 0), reg('spades', 3, 1)],
          trump: 2,
          expectedCategory: 'full_house',
          expectedTier: 3,
        },
        {
          cards: [reg('spades', 7), reg('hearts', 7), reg('clubs', 7), reg('diamonds', 7), joker('big', 0)],
          trump: 2,
          expectedCategory: 'five_of_a_kind',
          expectedTier: 6,
        },
        {
          cards: [joker('big', 0), joker('small', 0), joker('small', 1), reg('spades', 2), reg('hearts', 2)],
          trump: 5,
          expectedCategory: 'five_of_a_kind',
          expectedTier: 6,
        },
        {
          cards: [joker('big', 0), joker('big', 1), joker('big', 2), reg('spades', 3), reg('hearts', 3)],
          trump: 5,
          expectedCategory: 'five_of_a_kind',
          expectedTier: 6,
        },
        {
          cards: [reg('spades', 3), reg('spades', 5), joker('big', 0), joker('big', 1), joker('small', 0)],
          trump: 2,
          expectedCategory: 'straight_flush',
          expectedTier: 5,
        },
        {
          cards: [reg('spades', 3), reg('spades', 9), joker('big', 0), joker('big', 1), joker('small', 0)],
          trump: 2,
          expectedCategory: 'four_plus_one',
          expectedTier: 4,
        },
        {
          cards: [reg('spades', 3), reg('hearts', 5), joker('big', 0), joker('big', 1), joker('small', 0)],
          trump: 2,
          expectedCategory: 'four_plus_one',
          expectedTier: 4,
        },
        {
          cards: [joker('big', 0), joker('big', 1), joker('big', 2), joker('small', 0), reg('spades', 3)],
          trump: 5,
          expectedCategory: 'five_of_a_kind',
          expectedTier: 6,
        },
      ];

      for (const mode of ['strongest', 'weakest'] as const) {
        for (const trap of traps) {
          const play = expectFiveCardPlay(trap.cards, trap.trump, { wildcardRankMode: mode });
          expect(play.category).toBe(trap.expectedCategory);
          expect(play.categoryTier).toBe(trap.expectedTier);
        }
      }
    });

    it('handles theoretical maximums for 2-deck zhongguai, 3-deck daguai, and synthetic 5 jokers', () => {
      const zhongguaiMax = expectFiveCardPlay(
        [joker('big', 0), joker('big', 1), joker('small', 0), joker('small', 1), reg('hearts', 7)],
        7,
      );
      expect(zhongguaiMax.category).toBe('five_of_a_kind');
      expect(zhongguaiMax.compareKey).toEqual([12]);
      expect(zhongguaiMax.substitutions).toHaveLength(4);

      const daguaiMaxA = expectFiveCardPlay(
        [joker('big', 0), joker('big', 1), joker('big', 2), joker('small', 0), joker('small', 1)],
        7,
      );
      const daguaiMaxB = expectFiveCardPlay(
        [joker('big', 0), joker('big', 1), joker('small', 0), joker('small', 1), joker('small', 2)],
        7,
      );
      expect(daguaiMaxA.category).toBe('five_of_a_kind');
      expect(daguaiMaxA.compareKey).toEqual([13]);
      expect(daguaiMaxA.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'small_joker', asRank: 'small_joker' },
        { cardId: 'd1-joker-big', asKind: 'small_joker', asRank: 'small_joker' },
        { cardId: 'd2-joker-big', asKind: 'small_joker', asRank: 'small_joker' },
      ]);
      expect(daguaiMaxB.compareKey).toEqual([13]);
      expect(daguaiMaxB.substitutions).toHaveLength(2);
      expect(comparePlays(daguaiMaxA, daguaiMaxB)).toBe(0);
      expect(canBeat(daguaiMaxA, zhongguaiMax)).toBe(true);

      const syntheticFiveSmall = expectFiveCardPlay(
        [0, 1, 2, 3, 4].map((d) => joker('small', d)),
        7,
      );
      expect(syntheticFiveSmall.compareKey).toEqual([13]);
      expect(syntheticFiveSmall.substitutions).toEqual([]);

      const syntheticFiveBig = expectFiveCardPlay(
        [0, 1, 2, 3, 4].map((d) => joker('big', d)),
        7,
      );
      expect(syntheticFiveBig.compareKey).toEqual([14]);
      expect(syntheticFiveBig.substitutions).toEqual([]);
      expect(canBeat(syntheticFiveBig, daguaiMaxA)).toBe(true);
    });

    it('rejects illegal 5-card patterns with or without wildcards', () => {
      const invalidHands: readonly (readonly Card[])[] = [
        [joker('big', 0), joker('big', 1), reg('spades', 3), reg('hearts', 7), reg('clubs', 13)],
        [reg('spades', 13), reg('hearts', 13), reg('clubs', 13), reg('diamonds', 9), reg('spades', 3)],
        [reg('spades', 14), reg('hearts', 14), reg('clubs', 13), reg('diamonds', 13), reg('spades', 3)],
        [joker('big', 0), reg('spades', 3), reg('hearts', 4), reg('clubs', 7), reg('diamonds', 13)],
      ];

      for (const hand of invalidHands) {
        expect(evaluatePlay(hand, 2)).toEqual({ ok: false, error: 'INVALID_PATTERN' });
        expect(evaluateAllInterpretations(hand, 2)).toEqual([]);
      }
    });
  });

  describe('evaluateAllInterpretations ordering and tier rules', () => {
    it('emits interpretations best-first, restricts Tier 1 straight to mixed suits, and aligns with evaluatePlay', () => {
      const suitedFullHouse = evaluateAllInterpretations(
        [reg('spades', 4, 0), reg('spades', 4, 1), reg('spades', 4, 2), reg('spades', 3, 0), reg('spades', 3, 1)],
        2,
      );
      expect(suitedFullHouse.map((play) => (play.road === 5 ? play.category : null))).toEqual([
        'full_house',
        'flush',
      ]);

      const bombAndFullHouse = evaluateAllInterpretations(
        [reg('spades', 3), reg('hearts', 3), reg('clubs', 3), joker('big', 0), reg('diamonds', 4)],
        2,
      );
      expect(bombAndFullHouse.map((play) => (play.road === 5 ? play.category : null))).toEqual([
        'four_plus_one',
        'full_house',
      ]);

      const suitedWildCards = [
        reg('spades', 3),
        reg('spades', 4),
        reg('spades', 5),
        reg('spades', 6),
        joker('small', 0),
      ];
      const suitedWildRun = evaluateAllInterpretations(suitedWildCards, 5);
      expect(
        suitedWildRun.map((play) =>
          play.road === 5 ? `${play.category}:${play.compareKey.join(',')}` : '',
        ),
      ).toEqual([
        'straight_flush:7',
        'straight_flush:6',
        'flush:12,12,3,2,1',
        'flush:12,3,2,1,0',
      ]);
      expect(suitedWildRun.some((play) => play.road === 5 && play.category === 'straight')).toBe(false);
      expect(evaluatePlay(suitedWildCards, 5, { wildcardRankMode: 'strongest' })).toEqual({
        ok: true,
        value: suitedWildRun[0],
      });
      expect(evaluatePlay(suitedWildCards, 5, { wildcardRankMode: 'weakest' })).toEqual({
        ok: true,
        value: suitedWildRun[1],
      });

      for (let i = 1; i < suitedWildRun.length; i += 1) {
        const prev = suitedWildRun[i - 1];
        const curr = suitedWildRun[i];
        if (prev !== undefined && curr !== undefined) {
          expect(comparePlays(prev, curr)).toBeGreaterThanOrEqual(0);
        }
      }

      const mixedWildCards = [
        reg('spades', 3),
        reg('hearts', 4),
        reg('clubs', 5),
        reg('diamonds', 6),
        joker('small', 0),
      ];
      const mixedWildRun = evaluateAllInterpretations(mixedWildCards, 5);
      expect(
        mixedWildRun.map((play) =>
          play.road === 5 ? `${play.category}:${play.compareKey.join(',')}` : '',
        ),
      ).toEqual(['straight:7', 'straight:6']);
      expect(evaluatePlay(mixedWildCards, 5, { wildcardRankMode: 'strongest' })).toEqual({
        ok: true,
        value: mixedWildRun[0],
      });
      expect(evaluatePlay(mixedWildCards, 5, { wildcardRankMode: 'weakest' })).toEqual({
        ok: true,
        value: mixedWildRun[1],
      });
    });
  });

  describe('wildcardRankMode: strongest vs weakest full matrix', () => {
    it('resolves every ambiguous wildcard tier deterministically across strongest and weakest modes', () => {
      const st3456S = expectFiveCardPlay(
        [joker('big', 0), reg('spades', 3), reg('hearts', 4), reg('clubs', 5), reg('diamonds', 6)],
        5,
        { wildcardRankMode: 'strongest' },
      );
      const st3456W = expectFiveCardPlay(
        [joker('big', 0), reg('spades', 3), reg('hearts', 4), reg('clubs', 5), reg('diamonds', 6)],
        5,
        { wildcardRankMode: 'weakest' },
      );
      expect(st3456S.compareKey).toEqual([7]);
      expect(st3456S.substitutions).toEqual([{ cardId: 'd0-joker-big', asKind: 'regular', asRank: 7 }]);
      expect(st3456W.compareKey).toEqual([6]);
      expect(st3456W.substitutions).toEqual([{ cardId: 'd0-joker-big', asKind: 'regular', asRank: 2 }]);

      const st2345S = expectFiveCardPlay(
        [joker('big', 0), reg('spades', 2), reg('hearts', 3), reg('clubs', 4), reg('diamonds', 5)],
        2,
        { wildcardRankMode: 'strongest' },
      );
      const st2345W = expectFiveCardPlay(
        [joker('big', 0), reg('spades', 2), reg('hearts', 3), reg('clubs', 4), reg('diamonds', 5)],
        2,
        { wildcardRankMode: 'weakest' },
      );
      expect(st2345S.compareKey).toEqual([6]);
      expect(st2345S.substitutions).toEqual([{ cardId: 'd0-joker-big', asKind: 'regular', asRank: 6 }]);
      expect(st2345W.compareKey).toEqual([5]);
      expect(st2345W.substitutions).toEqual([{ cardId: 'd0-joker-big', asKind: 'regular', asRank: 14 }]);

      const twoWildRunS = expectFiveCardPlay(
        [joker('big', 0), joker('big', 1), reg('spades', 3), reg('hearts', 4), reg('clubs', 5)],
        2,
        { wildcardRankMode: 'strongest' },
      );
      const twoWildRunW = expectFiveCardPlay(
        [joker('big', 0), joker('big', 1), reg('spades', 3), reg('hearts', 4), reg('clubs', 5)],
        2,
        { wildcardRankMode: 'weakest' },
      );
      expect(twoWildRunS.compareKey).toEqual([7]);
      expect(twoWildRunS.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'regular', asRank: 6 },
        { cardId: 'd1-joker-big', asKind: 'regular', asRank: 7 },
      ]);
      expect(twoWildRunW.compareKey).toEqual([5]);
      expect(twoWildRunW.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'regular', asRank: 14 },
        { cardId: 'd1-joker-big', asKind: 'regular', asRank: 2 },
      ]);

      const st10JQKS = expectFiveCardPlay(
        [joker('big', 0), reg('spades', 10), reg('hearts', 11), reg('clubs', 12), reg('diamonds', 13)],
        2,
        { wildcardRankMode: 'strongest' },
      );
      const st10JQKW = expectFiveCardPlay(
        [joker('big', 0), reg('spades', 10), reg('hearts', 11), reg('clubs', 12), reg('diamonds', 13)],
        2,
        { wildcardRankMode: 'weakest' },
      );
      expect(st10JQKS.compareKey).toEqual([14]);
      expect(st10JQKW.compareKey).toEqual([13]);

      const uniqueLowS = expectFiveCardPlay(
        [joker('big', 0), reg('spades', 14), reg('hearts', 2), reg('clubs', 3), reg('diamonds', 4)],
        14,
        { wildcardRankMode: 'strongest' },
      );
      const uniqueLowW = expectFiveCardPlay(
        [joker('big', 0), reg('spades', 14), reg('hearts', 2), reg('clubs', 3), reg('diamonds', 4)],
        14,
        { wildcardRankMode: 'weakest' },
      );
      expect(uniqueLowS.compareKey).toEqual([5]);
      expect(uniqueLowW.compareKey).toEqual([5]);

      const sfThreeWildS = expectFiveCardPlay(
        [joker('big', 0), joker('small', 0), joker('small', 1), reg('spades', 4), reg('spades', 5)],
        2,
        { wildcardRankMode: 'strongest' },
      );
      const sfThreeWildW = expectFiveCardPlay(
        [joker('big', 0), joker('small', 0), joker('small', 1), reg('spades', 4), reg('spades', 5)],
        2,
        { wildcardRankMode: 'weakest' },
      );
      expect(sfThreeWildS.category).toBe('straight_flush');
      expect(sfThreeWildS.compareKey).toEqual([8]);
      expect(sfThreeWildS.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'regular', asRank: 6, asSuit: 'spades' },
        { cardId: 'd0-joker-small', asKind: 'regular', asRank: 7, asSuit: 'spades' },
        { cardId: 'd1-joker-small', asKind: 'regular', asRank: 8, asSuit: 'spades' },
      ]);
      expect(sfThreeWildW.category).toBe('straight_flush');
      expect(sfThreeWildW.compareKey).toEqual([5]);
      expect(sfThreeWildW.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'regular', asRank: 14, asSuit: 'spades' },
        { cardId: 'd0-joker-small', asKind: 'regular', asRank: 2, asSuit: 'spades' },
        { cardId: 'd1-joker-small', asKind: 'regular', asRank: 3, asSuit: 'spades' },
      ]);

      const flushTrump5S = expectFiveCardPlay(
        [joker('big', 0), reg('hearts', 13), reg('hearts', 9), reg('hearts', 6), reg('hearts', 3)],
        5,
        { wildcardRankMode: 'strongest' },
      );
      const flushTrump5W = expectFiveCardPlay(
        [joker('big', 0), reg('hearts', 13), reg('hearts', 9), reg('hearts', 6), reg('hearts', 3)],
        5,
        { wildcardRankMode: 'weakest' },
      );
      expect(flushTrump5S.compareKey).toEqual([12, 10, 6, 3, 1]);
      expect(flushTrump5S.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'regular', asRank: 5, asSuit: 'hearts' },
      ]);
      expect(flushTrump5W.compareKey).toEqual([10, 6, 3, 1, 0]);
      expect(flushTrump5W.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'regular', asRank: 2, asSuit: 'hearts' },
      ]);

      const flushTrump2S = expectFiveCardPlay(
        [joker('big', 0), reg('hearts', 13), reg('hearts', 9), reg('hearts', 6), reg('hearts', 3)],
        2,
        { wildcardRankMode: 'strongest' },
      );
      const flushTrump2W = expectFiveCardPlay(
        [joker('big', 0), reg('hearts', 13), reg('hearts', 9), reg('hearts', 6), reg('hearts', 3)],
        2,
        { wildcardRankMode: 'weakest' },
      );
      expect(flushTrump2S.compareKey).toEqual([12, 10, 6, 3, 0]);
      expect(flushTrump2S.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'regular', asRank: 2, asSuit: 'hearts' },
      ]);
      expect(flushTrump2W.compareKey).toEqual([10, 6, 3, 0, 0]);
      expect(flushTrump2W.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'regular', asRank: 3, asSuit: 'hearts' },
      ]);

      const dupFlushTrump5S = expectFiveCardPlay(
        [joker('big', 0), reg('hearts', 5, 0), reg('hearts', 5, 1), reg('hearts', 9), reg('hearts', 3)],
        5,
        { wildcardRankMode: 'strongest' },
      );
      const dupFlushTrump5W = expectFiveCardPlay(
        [joker('big', 0), reg('hearts', 5, 0), reg('hearts', 5, 1), reg('hearts', 9), reg('hearts', 3)],
        5,
        { wildcardRankMode: 'weakest' },
      );
      expect(dupFlushTrump5S.compareKey).toEqual([12, 12, 12, 6, 1]);
      expect(dupFlushTrump5W.compareKey).toEqual([12, 12, 6, 1, 0]);

      const twoWildFlushS = expectFiveCardPlay(
        [joker('big', 0), joker('small', 0), reg('hearts', 13), reg('hearts', 9), reg('hearts', 3)],
        5,
        { wildcardRankMode: 'strongest' },
      );
      const twoWildFlushW = expectFiveCardPlay(
        [joker('big', 0), joker('small', 0), reg('hearts', 13), reg('hearts', 9), reg('hearts', 3)],
        5,
        { wildcardRankMode: 'weakest' },
      );
      expect(twoWildFlushS.compareKey).toEqual([12, 12, 10, 6, 1]);
      expect(twoWildFlushW.compareKey).toEqual([10, 6, 1, 0, 0]);

      const fhTrump7S = expectFiveCardPlay(
        [joker('big', 0), reg('spades', 7), reg('hearts', 7), reg('clubs', 13), reg('diamonds', 13)],
        7,
        { wildcardRankMode: 'strongest' },
      );
      const fhTrump7W = expectFiveCardPlay(
        [joker('big', 0), reg('spades', 7), reg('hearts', 7), reg('clubs', 13), reg('diamonds', 13)],
        7,
        { wildcardRankMode: 'weakest' },
      );
      expect(fhTrump7S.compareKey).toEqual([12]);
      expect(fhTrump7S.substitutions).toEqual([{ cardId: 'd0-joker-big', asKind: 'regular', asRank: 7 }]);
      expect(fhTrump7W.compareKey).toEqual([10]);
      expect(fhTrump7W.substitutions).toEqual([{ cardId: 'd0-joker-big', asKind: 'regular', asRank: 13 }]);

      const quad3WildTrump7S = expectFiveCardPlay(
        [joker('big', 0), joker('big', 1), joker('small', 0), reg('spades', 7), reg('hearts', 13)],
        7,
        { wildcardRankMode: 'strongest' },
      );
      const quad3WildTrump7W = expectFiveCardPlay(
        [joker('big', 0), joker('big', 1), joker('small', 0), reg('spades', 7), reg('hearts', 13)],
        7,
        { wildcardRankMode: 'weakest' },
      );
      expect(quad3WildTrump7S.category).toBe('four_plus_one');
      expect(quad3WildTrump7S.compareKey).toEqual([12]);
      expect(quad3WildTrump7W.category).toBe('four_plus_one');
      expect(quad3WildTrump7W.compareKey).toEqual([10]);
    });

    it('satisfies strongest >= weakest within the exact same categoryTier across all trump ranks 2..14', () => {
      const corpus: readonly (readonly Card[])[] = [
        [joker('big', 0), reg('spades', 3), reg('hearts', 4), reg('clubs', 5), reg('diamonds', 6)],
        [joker('big', 0), reg('hearts', 13), reg('hearts', 9), reg('hearts', 6), reg('hearts', 3)],
        [joker('big', 0), reg('spades', 7), reg('hearts', 7), reg('clubs', 13), reg('diamonds', 13)],
        [joker('big', 0), joker('big', 1), joker('small', 0), reg('spades', 4), reg('hearts', 11)],
        [joker('big', 0), joker('small', 0), reg('spades', 5), reg('spades', 6), reg('spades', 7)],
        [joker('big', 0), joker('big', 1), joker('big', 2), joker('small', 0), joker('small', 1)],
      ];

      for (const trumpRank of REGULAR_RANKS) {
        for (const cards of corpus) {
          const strong = expectFiveCardPlay(cards, trumpRank, { wildcardRankMode: 'strongest' });
          const weak = expectFiveCardPlay(cards, trumpRank, { wildcardRankMode: 'weakest' });
          expect(strong.categoryTier).toBe(weak.categoryTier);
          expect(comparePlays(strong, weak)).toBeGreaterThanOrEqual(0);
        }
      }
    });
  });

  describe('comparePlays, canBeat, multi-deck flushes and total preorder invariants', () => {
    it('returns null/false across every cross-road pair and ignores secondary cards and suits', () => {
      const road1 = expectOkPlay([reg('spades', 3)], 2);
      const road2 = expectOkPlay([reg('spades', 3), reg('hearts', 3)], 2);
      const road3 = expectOkPlay([reg('spades', 3), reg('hearts', 3), reg('clubs', 3)], 2);
      const road5 = expectOkPlay(
        [joker('big', 0), joker('big', 1), joker('big', 2), joker('small', 0), joker('small', 1)],
        2,
      );
      const byRoad = [road1, road2, road3, road5] as const;

      for (const a of byRoad) {
        for (const b of byRoad) {
          if (a.road !== b.road) {
            expect(comparePlays(a, b)).toBeNull();
            expect(canBeat(a, b)).toBe(false);
          } else {
            expect(comparePlays(a, b)).toBe(0);
            expect(canBeat(a, b)).toBe(false);
          }
        }
      }

      const fhHighPair = expectFiveCardPlay(
        [reg('spades', 8), reg('hearts', 8), reg('clubs', 8), reg('spades', 14), reg('hearts', 14)],
        2,
      );
      const fhLowPair = expectFiveCardPlay(
        [reg('spades', 8), reg('hearts', 8), reg('diamonds', 8), reg('spades', 3), reg('hearts', 3)],
        2,
      );
      expect(comparePlays(fhHighPair, fhLowPair)).toBe(0);
      expect(canBeat(fhHighPair, fhLowPair)).toBe(false);

      const quadHighKicker = expectFiveCardPlay(
        [reg('spades', 7), reg('hearts', 7), reg('clubs', 7), reg('diamonds', 7), reg('spades', 14)],
        2,
      );
      const quadLowKicker = expectFiveCardPlay(
        [reg('spades', 7), reg('hearts', 7), reg('clubs', 7), reg('diamonds', 7), reg('hearts', 3)],
        2,
      );
      expect(comparePlays(quadHighKicker, quadLowKicker)).toBe(0);
      expect(canBeat(quadHighKicker, quadLowKicker)).toBe(false);

      const sfSpades = expectFiveCardPlay(
        [reg('spades', 10), reg('spades', 11), reg('spades', 12), reg('spades', 13), reg('spades', 14)],
        2,
      );
      const sfHearts = expectFiveCardPlay(
        [reg('hearts', 10), reg('hearts', 11), reg('hearts', 12), reg('hearts', 13), reg('hearts', 14)],
        2,
      );
      expect(comparePlays(sfSpades, sfHearts)).toBe(0);
      expect(canBeat(sfSpades, sfHearts)).toBe(false);
    });

    it('compares multi-deck flushes accurately under both lexicographic and high_card calling conventions', () => {
      const dupAceFlushCards = [
        reg('spades', 14, 0),
        reg('spades', 14, 1),
        reg('spades', 13, 0),
        reg('spades', 8, 0),
        reg('spades', 3, 0),
      ];
      const broadwayFlushCards = [
        reg('hearts', 14, 0),
        reg('hearts', 13, 0),
        reg('hearts', 12, 0),
        reg('hearts', 11, 0),
        reg('hearts', 9, 0),
      ];

      const dupLex = expectFiveCardPlay(dupAceFlushCards, 2);
      const broadLex = expectFiveCardPlay(broadwayFlushCards, 2);
      expect(dupLex.compareKey).toEqual([11, 11, 10, 5, 0]);
      expect(broadLex.compareKey).toEqual([11, 10, 9, 8, 6]);

      expect(comparePlays(dupLex, broadLex)).toBe(1);
      expect(canBeat(dupLex, broadLex)).toBe(true);
      expect(comparePlays(dupLex, broadLex, { flushTieBreakMode: 'high_card' })).toBe(0);
      expect(canBeat(dupLex, broadLex, { flushTieBreakMode: 'high_card' })).toBe(false);

      const dupHigh = expectFiveCardPlay(dupAceFlushCards, 2, { flushTieBreakMode: 'high_card' });
      const broadHigh = expectFiveCardPlay(broadwayFlushCards, 2, { flushTieBreakMode: 'high_card' });
      expect(dupHigh.compareKey).toEqual([11]);
      expect(broadHigh.compareKey).toEqual([11]);
      expect(comparePlays(dupHigh, broadHigh)).toBe(0);
      expect(canBeat(dupHigh, broadHigh)).toBe(false);

      const trumpFlush = expectFiveCardPlay(
        [reg('hearts', 2), reg('hearts', 9), reg('hearts', 7), reg('hearts', 5), reg('hearts', 3)],
        2,
      );
      expect(canBeat(trumpFlush, broadLex)).toBe(true);
      expect(canBeat(trumpFlush, broadLex, { flushTieBreakMode: 'high_card' })).toBe(true);

      const threePlusOnePlusOneFlush = expectFiveCardPlay(
        [reg('spades', 13, 0), reg('spades', 13, 1), reg('spades', 13, 2), reg('spades', 9), reg('spades', 3)],
        2,
      );
      expect(threePlusOnePlusOneFlush.category).toBe('flush');

      const fifthCardHigh = expectFiveCardPlay(
        [reg('spades', 14), reg('spades', 13), reg('spades', 12), reg('spades', 11), reg('spades', 9)],
        2,
      );
      const fifthCardLow = expectFiveCardPlay(
        [reg('hearts', 14), reg('hearts', 13), reg('hearts', 12), reg('hearts', 11), reg('hearts', 8)],
        2,
      );
      expect(canBeat(fifthCardHigh, fifthCardLow)).toBe(true);
      expect(canBeat(fifthCardHigh, fifthCardLow, { flushTieBreakMode: 'high_card' })).toBe(false);
    });

    it('satisfies strict total preorder (reflexive, antisymmetric, transitive) including mismatched key lengths', () => {
      const dummyCards = [
        reg('spades', 3),
        reg('spades', 5),
        reg('spades', 7),
        reg('spades', 9),
        reg('spades', 11),
      ];
      const fixtures: readonly EvaluatedPlay[] = [
        expectFiveCardPlay([reg('spades', 14), reg('hearts', 2), reg('clubs', 3), reg('diamonds', 4), reg('spades', 5)], 5),
        expectFiveCardPlay([reg('spades', 10), reg('hearts', 11), reg('clubs', 12), reg('diamonds', 13), reg('spades', 14)], 5),
        expectFiveCardPlay([reg('spades', 14), reg('spades', 13), reg('spades', 12), reg('spades', 11), reg('spades', 8)], 5),
        expectFiveCardPlay([reg('hearts', 14), reg('hearts', 13), reg('hearts', 12), reg('hearts', 11), reg('hearts', 9)], 5),
        expectFiveCardPlay([reg('clubs', 14, 0), reg('clubs', 14, 1), reg('clubs', 13), reg('clubs', 8), reg('clubs', 3)], 5),
        {
          road: 5,
          category: 'flush',
          categoryTier: 2,
          compareKey: [11],
          cards: dummyCards,
          substitutions: [],
        },
        {
          road: 5,
          category: 'flush',
          categoryTier: 2,
          compareKey: [],
          cards: dummyCards,
          substitutions: [],
        },
        expectFiveCardPlay([reg('spades', 8), reg('hearts', 8), reg('clubs', 8), reg('spades', 3), reg('hearts', 3)], 5),
        expectFiveCardPlay([reg('spades', 5), reg('hearts', 5), reg('clubs', 5), reg('spades', 3), reg('hearts', 3)], 5),
        expectFiveCardPlay([reg('spades', 4), reg('hearts', 4), reg('clubs', 4), reg('diamonds', 4), reg('spades', 14)], 5),
        expectFiveCardPlay([reg('hearts', 14), reg('hearts', 2), reg('hearts', 3), reg('hearts', 4), reg('hearts', 5)], 5),
        expectFiveCardPlay([joker('big', 0), joker('big', 1), joker('big', 2), joker('small', 0), joker('small', 1)], 5),
      ];

      for (const flushTieBreakMode of ['lexicographic', 'high_card'] as const) {
        const opts = { flushTieBreakMode };
        for (const a of fixtures) {
          expect(comparePlays(a, a, opts)).toBe(0);
          expect(canBeat(a, a, opts)).toBe(false);

          for (const b of fixtures) {
            const ab = comparePlays(a, b, opts);
            const ba = comparePlays(b, a, opts);
            expect(ab).not.toBeNull();
            expect(ba).not.toBeNull();
            if (ab === null || ba === null) continue;
            expect(ab).toBe(ba === 0 ? 0 : -ba);

            for (const c of fixtures) {
              const bc = comparePlays(b, c, opts);
              const ac = comparePlays(a, c, opts);
              if (bc === null || ac === null) continue;
              if (ab <= 0 && bc <= 0) {
                expect(ac).toBeLessThanOrEqual(0);
                if (ab < 0 || bc < 0) {
                  expect(ac).toBe(-1);
                }
              }
            }
          }
        }
      }
    });
  });

  describe('permutation invariance and round-trip substitution materialization', () => {
    it('produces identical category, compareKey, and substitutions across all 120 input permutations', () => {
      const wildcardHands: readonly (readonly Card[])[] = [
        [joker('big', 0), joker('small', 0), reg('spades', 3), reg('hearts', 4), reg('clubs', 5)],
        [joker('big', 0), joker('small', 0), reg('spades', 4), reg('spades', 5), reg('spades', 6)],
        [joker('big', 0), reg('hearts', 13), reg('hearts', 9), reg('hearts', 6), reg('hearts', 3)],
        [joker('big', 0), reg('spades', 7), reg('hearts', 7), reg('clubs', 13), reg('diamonds', 13)],
        [joker('big', 0), joker('big', 1), joker('small', 0), reg('spades', 7), reg('hearts', 13)],
        [joker('big', 0), joker('big', 1), joker('small', 0), joker('small', 1), joker('small', 2)],
      ];

      for (const mode of ['strongest', 'weakest'] as const) {
        for (const hand of wildcardHands) {
          const baseline = expectFiveCardPlay(hand, 7, { wildcardRankMode: mode });
          for (const perm of permutations(hand)) {
            const evaluated = expectFiveCardPlay(perm, 7, { wildcardRankMode: mode });
            expect(evaluated.category).toBe(baseline.category);
            expect(evaluated.categoryTier).toBe(baseline.categoryTier);
            expect(evaluated.compareKey).toEqual(baseline.compareKey);
            expect(evaluated.substitutions).toEqual(baseline.substitutions);
          }
        }
      }
    });

    it('round-trips every wildcard play by materializing substitutions into zero-wildcard equivalents', () => {
      const cases: readonly { readonly cards: readonly Card[]; readonly trump: RegularRank }[] = [
        { cards: [joker('big', 0), joker('small', 0)], trump: 5 },
        { cards: [joker('small', 0), reg('hearts', 11)], trump: 5 },
        { cards: [joker('big', 0), joker('big', 1), joker('small', 0)], trump: 5 },
        { cards: [joker('small', 0), joker('big', 0), reg('spades', 8)], trump: 8 },
        { cards: [joker('big', 0), reg('spades', 2), reg('hearts', 3), reg('clubs', 4), reg('diamonds', 5)], trump: 2 },
        { cards: [joker('big', 0), joker('small', 0), reg('spades', 3), reg('hearts', 4), reg('clubs', 5)], trump: 7 },
        { cards: [joker('big', 0), joker('small', 0), joker('small', 1), reg('spades', 4), reg('spades', 5)], trump: 2 },
        { cards: [joker('big', 0), reg('hearts', 13), reg('hearts', 9), reg('hearts', 6), reg('hearts', 3)], trump: 2 },
        { cards: [joker('big', 0), reg('hearts', 13), reg('hearts', 9), reg('hearts', 6), reg('hearts', 3)], trump: 5 },
        { cards: [joker('big', 0), joker('small', 0), reg('hearts', 13), reg('hearts', 9), reg('hearts', 3)], trump: 5 },
        { cards: [joker('big', 0), reg('spades', 7), reg('hearts', 7), reg('clubs', 13), reg('diamonds', 13)], trump: 7 },
        { cards: [joker('big', 0), joker('big', 1), joker('small', 0), reg('spades', 7), reg('hearts', 13)], trump: 7 },
        { cards: [joker('big', 0), joker('big', 1), joker('big', 2), joker('small', 0), joker('small', 1)], trump: 7 },
      ];

      for (const wildcardRankMode of ['strongest', 'weakest'] as const) {
        for (const flushTieBreakMode of ['lexicographic', 'high_card'] as const) {
          const opts: EvalRuleOptions = { wildcardRankMode, flushTieBreakMode };
          for (const testCase of cases) {
            const original = expectOkPlay(testCase.cards, testCase.trump, opts);

            const seenSubIds = new Set<string>();
            for (const sub of original.substitutions) {
              expect(seenSubIds.has(sub.cardId)).toBe(false);
              seenSubIds.add(sub.cardId);

              const sourceCard = original.cards.find((c) => c.id === sub.cardId);
              expect(sourceCard?.kind).toBe('joker');
              if (sub.asKind === 'small_joker') {
                expect(sourceCard?.kind === 'joker' && sourceCard.joker === 'big').toBe(true);
                expect('asSuit' in sub).toBe(false);
              } else if (
                original.road === 5 &&
                (original.category === 'flush' || original.category === 'straight_flush')
              ) {
                expect(sub.asSuit).toBeDefined();
              } else {
                expect('asSuit' in sub).toBe(false);
              }
            }

            const materializedCards = materializePlay(original);
            const roundTrip = expectOkPlay(materializedCards, testCase.trump, opts);
            expect(roundTrip.substitutions).toEqual([]);
            expect(roundTrip.road).toBe(original.road);
            expect(comparePlays(roundTrip, original, opts)).toBe(0);

            if (original.road === 5 && roundTrip.road === 5) {
              expect(roundTrip.category).toBe(original.category);
              expect(roundTrip.categoryTier).toBe(original.categoryTier);
              expect(roundTrip.compareKey).toEqual(original.compareKey);
            } else if (original.road !== 5 && roundTrip.road !== 5) {
              expect(roundTrip.effectiveRank).toBe(original.effectiveRank);
              expect(roundTrip.power).toBe(original.power);
            }
          }
        }
      }
    });
  });
});
