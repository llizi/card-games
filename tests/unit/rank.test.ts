import { describe, expect, it } from 'vitest';
import { REGULAR_RANKS, SUITS } from '../../src/engine/deck';
import {
  cardEffectiveRank,
  compareEffectiveRanks,
  effectiveRankPower,
  formatRankLabel,
  naturalRank,
  nextLevelRank,
  sortHand,
} from '../../src/engine/rank';
import type { Card, EffectiveRank, RegularRank, Suit } from '../../src/engine/types';

function makeRegular(
  suit: Suit,
  rank: RegularRank,
  deckIndex = 0,
  id = `d${deckIndex}-${suit}-${rank}`,
): Card {
  return { id, kind: 'regular', suit, rank, deckIndex };
}

function makeJoker(
  joker: 'small' | 'big',
  deckIndex = 0,
  id = `d${deckIndex}-joker-${joker}`,
): Card {
  return { id, kind: 'joker', joker, deckIndex };
}

describe('engine/rank', () => {
  it('computes naturalRank and cardEffectiveRank accurately for regular cards and jokers', () => {
    for (const suit of SUITS) {
      for (const rank of REGULAR_RANKS) {
        const card = makeRegular(suit, rank);
        expect(naturalRank(card)).toBe(rank);
        expect(cardEffectiveRank(card)).toBe(rank);
      }
    }

    const smallJoker = makeJoker('small');
    const bigJoker = makeJoker('big');
    expect(naturalRank(smallJoker)).toBeNull();
    expect(naturalRank(bigJoker)).toBeNull();
    expect(cardEffectiveRank(smallJoker)).toBe('small_joker');
    expect(cardEffectiveRank(bigJoker)).toBe('big_joker');
  });

  it('bijects all 15 effective ranks onto 0..14 across every trumpRank 2..14 and satisfies total preorder', () => {
    for (const trumpRank of REGULAR_RANKS) {
      const nonTrumpAscending = REGULAR_RANKS.filter((rank) => rank !== trumpRank);
      const expectedAscending: readonly EffectiveRank[] = [
        ...nonTrumpAscending,
        trumpRank,
        'small_joker',
        'big_joker',
      ];

      expectedAscending.forEach((rank, index) => {
        expect(effectiveRankPower(rank, trumpRank)).toBe(index);
      });

      for (let i = 0; i < expectedAscending.length; i += 1) {
        const rankA = expectedAscending[i];
        if (rankA === undefined) continue;
        expect(compareEffectiveRanks(rankA, rankA, trumpRank)).toBe(0);

        for (let j = 0; j < expectedAscending.length; j += 1) {
          const rankB = expectedAscending[j];
          if (rankB === undefined) continue;
          const cmp = compareEffectiveRanks(rankA, rankB, trumpRank);
          const expectedCmp = i < j ? -1 : i > j ? 1 : 0;
          expect(cmp).toBe(expectedCmp);
          expect(compareEffectiveRanks(rankB, rankA, trumpRank)).toBe(-cmp === 0 ? 0 : -cmp);
        }
      }
    }

    expect(compareEffectiveRanks(2, 14, 2)).toBe(1);
    expect(effectiveRankPower(3, 2)).toBe(0);

    expect(effectiveRankPower(6, 7)).toBeLessThan(effectiveRankPower(8, 7));
    expect(effectiveRankPower(14, 7)).toBeLessThan(effectiveRankPower(7, 7));
    expect(effectiveRankPower(7, 7)).toBeLessThan(effectiveRankPower('small_joker', 7));
    expect(effectiveRankPower('small_joker', 7)).toBeLessThan(effectiveRankPower('big_joker', 7));

    expect(effectiveRankPower(13, 14)).toBeLessThan(effectiveRankPower(14, 14));
    expect(effectiveRankPower(14, 14)).toBeLessThan(effectiveRankPower('small_joker', 14));
  });

  it('sorts hands purely and deterministically by rank power with suit/deck/id tie-breaking', () => {
    const empty: readonly Card[] = [];
    const sortedEmpty = sortHand(empty, 2, 'rank');
    expect(sortedEmpty).toEqual([]);
    expect(sortedEmpty).not.toBe(empty);

    const single = [makeRegular('hearts', 10)];
    const sortedSingle = sortHand(single, 2, 'rank');
    expect(sortedSingle).toEqual(single);
    expect(sortedSingle).not.toBe(single);

    const cards: readonly Card[] = [
      makeRegular('diamonds', 7, 1),
      makeRegular('spades', 14, 0),
      makeJoker('small', 1),
      makeRegular('hearts', 7, 0),
      makeRegular('diamonds', 7, 0, 'z-tie-b'),
      makeRegular('diamonds', 7, 0, 'a-tie-a'),
      makeJoker('big', 2),
      makeJoker('big', 0),
      makeRegular('clubs', 2, 0),
      makeRegular('spades', 7, 0),
    ];
    const snapshot = [...cards];

    const byRankTrump7 = sortHand(cards, 7, 'rank');
    expect(cards).toEqual(snapshot);
    expect(sortHand(byRankTrump7, 7, 'rank')).toEqual(byRankTrump7);
    expect(byRankTrump7.map((card) => card.id)).toEqual([
      'd0-joker-big',
      'd2-joker-big',
      'd1-joker-small',
      'd0-spades-7',
      'd0-hearts-7',
      'a-tie-a',
      'z-tie-b',
      'd1-diamonds-7',
      'd0-spades-14',
      'd0-clubs-2',
    ]);

    const trump2Cards: readonly Card[] = [
      makeRegular('hearts', 14, 0),
      makeRegular('clubs', 2, 0),
      makeRegular('spades', 3, 0),
      makeJoker('small', 0),
    ];
    expect(sortHand(trump2Cards, 2, 'rank').map((card) => card.id)).toEqual([
      'd0-joker-small',
      'd0-clubs-2',
      'd0-hearts-14',
      'd0-spades-3',
    ]);
  });

  it('sorts hands by suit with jokers first and suited trump kept at the top of its own suit', () => {
    const cards: readonly Card[] = [
      makeRegular('diamonds', 14, 0),
      makeRegular('diamonds', 7, 0),
      makeRegular('hearts', 3, 0),
      makeRegular('hearts', 14, 0),
      makeRegular('hearts', 7, 1),
      makeRegular('hearts', 7, 0),
      makeJoker('small', 0),
      makeJoker('big', 1),
      makeJoker('big', 0),
      makeRegular('spades', 13, 0),
      makeRegular('spades', 7, 0),
      makeRegular('clubs', 14, 0),
      makeRegular('clubs', 2, 0),
    ];

    const bySuit = sortHand(cards, 7, 'suit');
    expect(sortHand(bySuit, 7, 'suit')).toEqual(bySuit);
    expect(bySuit.map((card) => card.id)).toEqual([
      'd0-joker-big',
      'd1-joker-big',
      'd0-joker-small',
      'd0-spades-7',
      'd0-spades-13',
      'd0-hearts-7',
      'd1-hearts-7',
      'd0-hearts-14',
      'd0-hearts-3',
      'd0-clubs-14',
      'd0-clubs-2',
      'd0-diamonds-7',
      'd0-diamonds-14',
    ]);
  });

  it('advances level ranks cleanly with target clamping, mustPlayTargetLevel, and single_round', () => {
    expect(nextLevelRank(2, 0, 14)).toBe(2);
    expect(nextLevelRank(5, -2, 14)).toBe(5);
    expect(nextLevelRank(5, Number.NaN, 14)).toBe(5);
    expect(nextLevelRank(5, Number.POSITIVE_INFINITY, 14)).toBe(5);
    expect(nextLevelRank(5, Number.NEGATIVE_INFINITY, 14)).toBe(5);
    expect(nextLevelRank(5, 0.5, 14)).toBe(5);

    expect(nextLevelRank(2, 3, 'single_round', true)).toBe(2);
    expect(nextLevelRank(10, 2, 'single_round', false)).toBe(10);

    expect(nextLevelRank(2, 1, 14)).toBe(3);
    expect(nextLevelRank(2, 3, 14)).toBe(5);
    expect(nextLevelRank(12, 2, 14)).toBe(14);
    expect(nextLevelRank(3, 2, 5)).toBe(5);

    expect(nextLevelRank(13, 2, 14, true)).toBe(14);
    expect(nextLevelRank(13, 3)).toBe(14);
    expect(nextLevelRank(14, 1, 14, true)).toBe(14);

    expect(nextLevelRank(4, 2, 5, true)).toBe(5);
    expect(nextLevelRank(4, 3, 5, true)).toBe(5);
    expect(nextLevelRank(5, 1, 5, true)).toBe(5);

    expect(nextLevelRank(4, 2, 5, false)).toBe(6);
    expect(nextLevelRank(13, 2, 14, false)).toBe(14);

    expect(nextLevelRank(7, 1, 5, true)).toBe(7);
  });

  it('formats labels for all 15 effective ranks', () => {
    const expectedLabels: Readonly<Record<EffectiveRank, string>> = {
      2: '2',
      3: '3',
      4: '4',
      5: '5',
      6: '6',
      7: '7',
      8: '8',
      9: '9',
      10: '10',
      11: 'J',
      12: 'Q',
      13: 'K',
      14: 'A',
      small_joker: '小怪',
      big_joker: '大怪',
    };

    for (const rank of [...REGULAR_RANKS, 'small_joker', 'big_joker'] as const) {
      expect(formatRankLabel(rank)).toBe(expectedLabels[rank]);
    }
  });
});
