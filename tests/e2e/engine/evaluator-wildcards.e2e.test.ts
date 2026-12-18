import { describe, expect, it } from 'vitest';
import {
  REGULAR_RANKS,
  SUITS,
  canBeat,
  comparePlays,
  createDeck,
  dealHands,
  effectiveRankPower,
  enumerateLeadPlays,
  evaluateAllInterpretations,
  evaluatePlay,
  findBeatingPlays,
  getHintPlays,
  type Card,
  type EvaluatedPlay,
  type FiveCardPlay,
  type GuailuziMode,
  type RegularRank,
  type Suit,
} from '../../../src/engine';
import {
  expectErr,
  expectFiveCardPlay,
  expectPairPlay,
  expectSinglePlay,
  expectTriplePlay,
  makeJokerCard,
  makeRegularCard,
  requireDefined,
} from './helpers';

const STRAIGHT_WINDOWS: readonly (readonly [RegularRank, RegularRank, RegularRank, RegularRank, RegularRank, number])[] = [
  [14, 2, 3, 4, 5, 5],
  [2, 3, 4, 5, 6, 6],
  [3, 4, 5, 6, 7, 7],
  [4, 5, 6, 7, 8, 8],
  [5, 6, 7, 8, 9, 9],
  [6, 7, 8, 9, 10, 10],
  [7, 8, 9, 10, 11, 11],
  [8, 9, 10, 11, 12, 12],
  [9, 10, 11, 12, 13, 13],
  [10, 11, 12, 13, 14, 14],
];

function makeOffsuitFive(
  ranks: readonly [RegularRank, RegularRank, RegularRank, RegularRank, RegularRank],
): readonly Card[] {
  const suits: readonly Suit[] = ['spades', 'hearts', 'clubs', 'diamonds', 'spades'];
  return ranks.map((rank, index) =>
    makeRegularCard(requireDefined(suits[index], 'suit'), rank, 0),
  );
}

function makeSuitedFive(
  suit: Suit,
  ranks: readonly [RegularRank, RegularRank, RegularRank, RegularRank, RegularRank],
): readonly Card[] {
  return ranks.map((rank, index) => makeRegularCard(suit, rank, index > 0 && ranks.indexOf(rank) < index ? index : 0));
}

function countJokers(cards: readonly Card[]): number {
  return cards.filter((card) => card.kind === 'joker').length;
}

describe('E2E Engine — F05..F12: Evaluator, Wildcards, Comparator & Legal Plays', () => {
  describe('F05: Straight Natural-Rank Reversion & Bounds', () => {
    it('[T1][F05] recognizes all 10 legal straight windows A2345 through 10JQKA as tier 1 straight with natural compareKey', () => {
      for (const [r1, r2, r3, r4, r5, high] of STRAIGHT_WINDOWS) {
        const play = expectFiveCardPlay(makeOffsuitFive([r1, r2, r3, r4, r5]), 2);
        expect(play.category).toBe('straight');
        expect(play.categoryTier).toBe(1);
        expect(play.compareKey).toEqual([high]);
        expect(play.substitutions).toEqual([]);
      }
    });

    it('[T1][F05] trump rank reverts to natural face rank inside off-suit straight', () => {
      const straightTrump7 = expectFiveCardPlay(makeOffsuitFive([5, 6, 7, 8, 9]), 7);
      expect(straightTrump7.category).toBe('straight');
      expect(straightTrump7.categoryTier).toBe(1);
      expect(straightTrump7.compareKey).toEqual([9]);

      const wheelTrump2 = expectFiveCardPlay(makeOffsuitFive([14, 2, 3, 4, 5]), 2);
      expect(wheelTrump2.category).toBe('straight');
      expect(wheelTrump2.categoryTier).toBe(1);
      expect(wheelTrump2.compareKey).toEqual([5]);
    });

    it('[T1][F05] trump rank reverts to natural face rank inside straight_flush', () => {
      const sfTrump7 = expectFiveCardPlay(makeSuitedFive('spades', [5, 6, 7, 8, 9]), 7);
      expect(sfTrump7.category).toBe('straight_flush');
      expect(sfTrump7.categoryTier).toBe(5);
      expect(sfTrump7.compareKey).toEqual([9]);

      const sfWheelTrump2 = expectFiveCardPlay(makeSuitedFive('hearts', [14, 2, 3, 4, 5]), 2);
      expect(sfWheelTrump2.category).toBe('straight_flush');
      expect(sfWheelTrump2.categoryTier).toBe(5);
      expect(sfWheelTrump2.compareKey).toEqual([5]);
    });

    it('[T1][F05] strict ascending order across all 10 straight windows holds regardless of trumpRank', () => {
      const trumps: readonly RegularRank[] = [2, 7, 14];
      for (const trump of trumps) {
        const plays: FiveCardPlay[] = STRAIGHT_WINDOWS.map(([r1, r2, r3, r4, r5]) =>
          expectFiveCardPlay(makeOffsuitFive([r1, r2, r3, r4, r5]), trump),
        );
        for (let i = 0; i < plays.length - 1; i += 1) {
          const low = requireDefined(plays[i], 'low');
          const high = requireDefined(plays[i + 1], 'high');
          expect(comparePlays(high, low)).toBe(1);
          expect(comparePlays(low, high)).toBe(-1);
          expect(canBeat(high, low)).toBe(true);
          expect(canBeat(low, high)).toBe(false);
        }
      }
    });

    it('[T1][F05] rejects gapped or duplicate-rank off-suit 5-card hands with INVALID_PATTERN', () => {
      expect(expectErr(evaluatePlay(makeOffsuitFive([3, 4, 5, 6, 8]), 2))).toBe('INVALID_PATTERN');
      expect(expectErr(evaluatePlay(makeOffsuitFive([4, 5, 6, 7, 7]), 2))).toBe('INVALID_PATTERN');
      expect(expectErr(evaluatePlay(makeOffsuitFive([2, 4, 6, 8, 10]), 7))).toBe('INVALID_PATTERN');
    });

    it('[T2][F05] rejects cyclic wrap-around sequences off-suit and classifies same-suit wrap-around as flush never straight_flush', () => {
      const wraps: readonly (readonly [RegularRank, RegularRank, RegularRank, RegularRank, RegularRank])[] = [
        [12, 13, 14, 2, 3],
        [11, 12, 13, 14, 2],
        [13, 14, 2, 3, 4],
      ];

      for (const ranks of wraps) {
        expect(expectErr(evaluatePlay(makeOffsuitFive(ranks), 2))).toBe('INVALID_PATTERN');
        const suited = makeSuitedFive('spades', ranks);
        const play = expectFiveCardPlay(suited, 2);
        expect(play.category).toBe('flush');
        expect(play.categoryTier).toBe(2);

        const allInterps = evaluateAllInterpretations(suited, 2);
        const hasStraightFlush = allInterps.some(
          (interp) => interp.road === 5 && interp.category === 'straight_flush',
        );
        expect(hasStraightFlush).toBe(false);
      }
    });

    it('[T2][F05] trump rank never substitutes as high Ace in a broadway straight', () => {
      expect(expectErr(evaluatePlay(makeOffsuitFive([10, 11, 12, 13, 2]), 2))).toBe(
        'INVALID_PATTERN',
      );
      expect(expectErr(evaluatePlay(makeOffsuitFive([10, 11, 12, 13, 7]), 7))).toBe(
        'INVALID_PATTERN',
      );
    });

    it('[T2][F05] lowest straight boundary A2345 always loses to 23456 across trumpRanks 2, 3, 5, 14', () => {
      const trumps: readonly RegularRank[] = [2, 3, 5, 14];
      for (const trump of trumps) {
        const wheel = expectFiveCardPlay(makeOffsuitFive([14, 2, 3, 4, 5]), trump);
        const sixHigh = expectFiveCardPlay(makeOffsuitFive([2, 3, 4, 5, 6]), trump);
        expect(wheel.compareKey).toEqual([5]);
        expect(sixHigh.compareKey).toEqual([6]);
        expect(comparePlays(sixHigh, wheel)).toBe(1);
        expect(canBeat(wheel, sixHigh)).toBe(false);
      }
    });

    it('[T2][F05] highest straight boundary 10JQKA always beats 910JQK across trumpRanks 2, 10, 14', () => {
      const trumps: readonly RegularRank[] = [2, 10, 14];
      for (const trump of trumps) {
        const kingHigh = expectFiveCardPlay(makeOffsuitFive([9, 10, 11, 12, 13]), trump);
        const broadway = expectFiveCardPlay(makeOffsuitFive([10, 11, 12, 13, 14]), trump);
        expect(kingHigh.compareKey).toEqual([13]);
        expect(broadway.compareKey).toEqual([14]);
        expect(comparePlays(broadway, kingHigh)).toBe(1);
        expect(canBeat(broadway, kingHigh)).toBe(true);
      }
    });

    it('[T2][F05] wildcards cannot force cyclic wrap-around straights', () => {
      const wrapOneWild: readonly Card[] = [
        makeRegularCard('spades', 12, 0),
        makeRegularCard('hearts', 13, 0),
        makeRegularCard('clubs', 14, 0),
        makeRegularCard('diamonds', 2, 0),
        makeJokerCard('small', 0),
      ];
      const wrapTwoWild: readonly Card[] = [
        makeRegularCard('spades', 13, 0),
        makeRegularCard('hearts', 14, 0),
        makeRegularCard('clubs', 2, 0),
        makeJokerCard('small', 0),
        makeJokerCard('big', 0),
      ];

      expect(expectErr(evaluatePlay(wrapOneWild, 2))).toBe('INVALID_PATTERN');
      expect(expectErr(evaluatePlay(wrapTwoWild, 2))).toBe('INVALID_PATTERN');
    });

    it('[T2][F05] permutation invariance holds for natural and wildcard straights', () => {
      const wheelOrdered = makeOffsuitFive([14, 2, 3, 4, 5]);
      const wheelShuffled = [
        requireDefined(wheelOrdered[3], 'c3'),
        requireDefined(wheelOrdered[0], 'c0'),
        requireDefined(wheelOrdered[4], 'c4'),
        requireDefined(wheelOrdered[1], 'c1'),
        requireDefined(wheelOrdered[2], 'c2'),
      ];
      const p1 = expectFiveCardPlay(wheelOrdered, 2);
      const p2 = expectFiveCardPlay(wheelShuffled, 2);
      expect(p1.category).toBe(p2.category);
      expect(p1.compareKey).toEqual(p2.compareKey);

      const wildStraight: readonly Card[] = [
        makeRegularCard('spades', 10, 0),
        makeRegularCard('hearts', 11, 0),
        makeRegularCard('clubs', 13, 0),
        makeRegularCard('diamonds', 14, 0),
        makeJokerCard('small', 0),
      ];
      const wildReversed = wildStraight.slice().reverse();
      const w1 = expectFiveCardPlay(wildStraight, 2);
      const w2 = expectFiveCardPlay(wildReversed, 2);
      expect(w1.category).toBe('straight');
      expect(w1.category).toBe(w2.category);
      expect(w1.compareKey).toEqual(w2.compareKey);
      expect(w1.substitutions).toEqual(w2.substitutions);
    });

    it('[T3][F05] trumpRank 2 reverts to low 2 in straights and straight_flushes while staying highest regular rank in flushes', () => {
      const wheelStraight = expectFiveCardPlay(makeOffsuitFive([14, 2, 3, 4, 5]), 2);
      const sixStraight = expectFiveCardPlay(makeOffsuitFive([2, 3, 4, 5, 6]), 2);
      const wheelSf = expectFiveCardPlay(makeSuitedFive('spades', [14, 2, 3, 4, 5]), 2);
      const sixSf = expectFiveCardPlay(makeSuitedFive('hearts', [2, 3, 4, 5, 6]), 2);

      expect(canBeat(sixStraight, wheelStraight)).toBe(true);
      expect(canBeat(sixSf, wheelSf)).toBe(true);

      const trump2Flush = expectFiveCardPlay(makeSuitedFive('spades', [2, 9, 7, 5, 3]), 2);
      const aceHighFlush = expectFiveCardPlay(makeSuitedFive('hearts', [14, 13, 12, 11, 9]), 2);
      expect(trump2Flush.category).toBe('flush');
      expect(aceHighFlush.category).toBe('flush');
      expect(trump2Flush.compareKey[0]).toBe(12);
      expect(aceHighFlush.compareKey[0]).toBe(11);
      expect(canBeat(trump2Flush, aceHighFlush)).toBe(true);
    });
  });

  describe('F06: Strict 4 Legal Road Lengths', () => {
    it('[T1][F06] accepts valid plays of lengths 1, 2, 3, and 5 with exact road discriminant', () => {
      const r1 = expectSinglePlay([makeRegularCard('spades', 8, 0)], 2);
      const r2 = expectPairPlay(
        [makeRegularCard('spades', 8, 0), makeRegularCard('hearts', 8, 0)],
        2,
      );
      const r3 = expectTriplePlay(
        [
          makeRegularCard('spades', 8, 0),
          makeRegularCard('hearts', 8, 0),
          makeRegularCard('clubs', 8, 0),
        ],
        2,
      );
      const r5 = expectFiveCardPlay(makeOffsuitFive([5, 6, 7, 8, 9]), 2);

      expect(r1.road).toBe(1);
      expect(r2.road).toBe(2);
      expect(r3.road).toBe(3);
      expect(r5.road).toBe(5);
    });

    it('[T1][F06] rejects 0-card empty play with INVALID_CARD_COUNT and empty interpretations', () => {
      expect(expectErr(evaluatePlay([], 2))).toBe('INVALID_CARD_COUNT');
      expect(evaluateAllInterpretations([], 2)).toEqual([]);
    });

    it('[T1][F06] strictly rejects 4-card plays including four-of-a-kind, two-pair, and four jokers with INVALID_CARD_COUNT', () => {
      const quadA: readonly Card[] = [
        makeRegularCard('spades', 14, 0),
        makeRegularCard('hearts', 14, 0),
        makeRegularCard('clubs', 14, 0),
        makeRegularCard('diamonds', 14, 0),
      ];
      const twoPair: readonly Card[] = [
        makeRegularCard('spades', 7, 0),
        makeRegularCard('hearts', 7, 0),
        makeRegularCard('clubs', 9, 0),
        makeRegularCard('diamonds', 9, 0),
      ];
      const fourJokers: readonly Card[] = [
        makeJokerCard('big', 0),
        makeJokerCard('big', 1),
        makeJokerCard('small', 0),
        makeJokerCard('small', 1),
      ];

      expect(expectErr(evaluatePlay(quadA, 2))).toBe('INVALID_CARD_COUNT');
      expect(expectErr(evaluatePlay(twoPair, 2))).toBe('INVALID_CARD_COUNT');
      expect(expectErr(evaluatePlay(fourJokers, 2))).toBe('INVALID_CARD_COUNT');
    });

    it('[T1][F06] rejects 6-card and larger hands (6, 7, 10, 27 cards) with INVALID_CARD_COUNT', () => {
      const hand27 = requireDefined(dealHands('daguai', 606)[0], 'seat0');
      const invalidLengths: readonly number[] = [6, 7, 10, 27];
      for (const length of invalidLengths) {
        expect(expectErr(evaluatePlay(hand27.slice(0, length), 2))).toBe('INVALID_CARD_COUNT');
      }
    });

    it('[T2][F06] rejects duplicate card IDs across roads 2, 3, and 5 with DUPLICATE_CARD_ID', () => {
      const ace = makeRegularCard('spades', 14, 0);
      const dup2: readonly Card[] = [ace, ace];
      const dup3: readonly Card[] = [ace, makeRegularCard('hearts', 14, 0), ace];
      const dup5: readonly Card[] = [
        ace,
        makeRegularCard('hearts', 14, 0),
        makeRegularCard('clubs', 14, 0),
        makeRegularCard('diamonds', 14, 0),
        ace,
      ];

      expect(expectErr(evaluatePlay(dup2, 2))).toBe('DUPLICATE_CARD_ID');
      expect(expectErr(evaluatePlay(dup3, 2))).toBe('DUPLICATE_CARD_ID');
      expect(expectErr(evaluatePlay(dup5, 2))).toBe('DUPLICATE_CARD_ID');
      expect(evaluateAllInterpretations(dup2, 2)).toEqual([]);
      expect(evaluateAllInterpretations(dup3, 2)).toEqual([]);
      expect(evaluateAllInterpretations(dup5, 2)).toEqual([]);
    });

    it('[T2][F06] error precedence returns INVALID_CARD_COUNT before DUPLICATE_CARD_ID on invalid lengths 4 and 6', () => {
      const card = makeRegularCard('spades', 10, 0);
      expect(expectErr(evaluatePlay([card, card, card, card], 2))).toBe('INVALID_CARD_COUNT');
      expect(expectErr(evaluatePlay([card, card, card, card, card, card], 2))).toBe(
        'INVALID_CARD_COUNT',
      );
    });

    it('[T2][F06] multi-deck identical-suit identical-rank cards with distinct IDs are accepted on roads 2, 3, and 5', () => {
      const sA0 = makeRegularCard('spades', 14, 0);
      const sA1 = makeRegularCard('spades', 14, 1);
      const sA2 = makeRegularCard('spades', 14, 2);

      const pair = expectPairPlay([sA0, sA1], 2);
      expect(pair.effectiveRank).toBe(14);

      const triple = expectTriplePlay([sA0, sA1, sA2], 2);
      expect(triple.effectiveRank).toBe(14);

      const five = expectFiveCardPlay(
        [sA0, sA1, sA2, makeRegularCard('spades', 9, 0), makeRegularCard('spades', 4, 0)],
        2,
      );
      expect(five.category).toBe('flush');
      expect(five.categoryTier).toBe(2);
    });

    it('[T3][F06] cross-API road-length invariant on dealt 27-card hands ensures every lead and hint play uses road 1, 2, 3, or 5', () => {
      const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
      for (const mode of modes) {
        const hand = requireDefined(dealHands(mode, 6061)[0], `${mode} seat0`);
        const leads = enumerateLeadPlays(hand, 2);
        const hints = getHintPlays(hand, null, 2);

        expect(leads.length).toBeGreaterThan(0);
        expect(hints.length).toBe(leads.length);

        for (const play of leads) {
          expect([1, 2, 3, 5]).toContain(play.road);
          expect(play.cards.length).toBe(play.road);
          expect(new Set(play.cards.map((c) => c.id)).size).toBe(play.cards.length);
          expect(evaluatePlay(play.cards, 2).ok).toBe(true);
        }
      }
    });
  });

  describe('F07: 1路 / 2路 / 3路 Classification', () => {
    it('[T1][F07] 1路 classifies regular cards, trump cards, small joker, and big joker with empty substitutions', () => {
      const regular = expectSinglePlay([makeRegularCard('spades', 10, 0)], 5);
      expect(regular.effectiveRank).toBe(10);
      expect(regular.power).toBe(effectiveRankPower(10, 5));
      expect(regular.substitutions).toEqual([]);

      const trump = expectSinglePlay([makeRegularCard('hearts', 5, 0)], 5);
      expect(trump.effectiveRank).toBe(5);
      expect(trump.power).toBe(12);
      expect(trump.substitutions).toEqual([]);

      const small = expectSinglePlay([makeJokerCard('small', 0)], 5);
      expect(small.effectiveRank).toBe('small_joker');
      expect(small.power).toBe(13);
      expect(small.substitutions).toEqual([]);

      const big = expectSinglePlay([makeJokerCard('big', 0)], 5);
      expect(big.effectiveRank).toBe('big_joker');
      expect(big.power).toBe(14);
      expect(big.substitutions).toEqual([]);
    });

    it('[T1][F07] 2路 classifies natural regular pairs across mixed suits and multi-deck same suit', () => {
      const mixed = expectPairPlay(
        [makeRegularCard('spades', 12, 0), makeRegularCard('diamonds', 12, 0)],
        2,
      );
      expect(mixed.effectiveRank).toBe(12);
      expect(mixed.power).toBe(effectiveRankPower(12, 2));
      expect(mixed.substitutions).toEqual([]);

      const multiDeck = expectPairPlay(
        [makeRegularCard('hearts', 12, 0), makeRegularCard('hearts', 12, 1)],
        2,
      );
      expect(multiDeck.effectiveRank).toBe(12);
      expect(multiDeck.power).toBe(mixed.power);
      expect(multiDeck.substitutions).toEqual([]);
    });

    it('[T1][F07] 3路 classifies natural regular triples including 3-deck same suit', () => {
      const mixed = expectTriplePlay(
        [
          makeRegularCard('spades', 11, 0),
          makeRegularCard('hearts', 11, 0),
          makeRegularCard('clubs', 11, 0),
        ],
        2,
      );
      expect(mixed.effectiveRank).toBe(11);
      expect(mixed.power).toBe(effectiveRankPower(11, 2));
      expect(mixed.substitutions).toEqual([]);

      const sameSuit = expectTriplePlay(
        [
          makeRegularCard('spades', 11, 0),
          makeRegularCard('spades', 11, 1),
          makeRegularCard('spades', 11, 2),
        ],
        2,
      );
      expect(sameSuit.effectiveRank).toBe(11);
      expect(sameSuit.power).toBe(mixed.power);
      expect(sameSuit.substitutions).toEqual([]);
    });

    it('[T1][F07] 2路 and 3路 classify pure joker pairs and triples with zero substitutions', () => {
      const pairBig = expectPairPlay([makeJokerCard('big', 0), makeJokerCard('big', 1)], 2);
      expect(pairBig.effectiveRank).toBe('big_joker');
      expect(pairBig.power).toBe(14);
      expect(pairBig.substitutions).toEqual([]);

      const pairSmall = expectPairPlay([makeJokerCard('small', 0), makeJokerCard('small', 1)], 2);
      expect(pairSmall.effectiveRank).toBe('small_joker');
      expect(pairSmall.power).toBe(13);
      expect(pairSmall.substitutions).toEqual([]);

      const tripleBig = expectTriplePlay(
        [makeJokerCard('big', 0), makeJokerCard('big', 1), makeJokerCard('big', 2)],
        2,
      );
      expect(tripleBig.effectiveRank).toBe('big_joker');
      expect(tripleBig.power).toBe(14);
      expect(tripleBig.substitutions).toEqual([]);

      const tripleSmall = expectTriplePlay(
        [makeJokerCard('small', 0), makeJokerCard('small', 1), makeJokerCard('small', 2)],
        2,
      );
      expect(tripleSmall.effectiveRank).toBe('small_joker');
      expect(tripleSmall.power).toBe(13);
      expect(tripleSmall.substitutions).toEqual([]);
    });

    it('[T1][F07] 2路 and 3路 classify regular plus wildcard hands with exact regular substitutions', () => {
      const pairSmall = expectPairPlay([makeRegularCard('spades', 13, 0), makeJokerCard('small', 0)], 2);
      expect(pairSmall.effectiveRank).toBe(13);
      expect(pairSmall.power).toBe(effectiveRankPower(13, 2));
      expect(pairSmall.substitutions).toEqual([
        { cardId: 'd0-joker-small', asKind: 'regular', asRank: 13 },
      ]);

      const pairBig = expectPairPlay([makeRegularCard('spades', 13, 0), makeJokerCard('big', 0)], 2);
      expect(pairBig.effectiveRank).toBe(13);
      expect(pairBig.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'regular', asRank: 13 },
      ]);

      const tripleTwoWild = expectTriplePlay(
        [makeRegularCard('spades', 7, 0), makeJokerCard('small', 0), makeJokerCard('big', 0)],
        2,
      );
      expect(tripleTwoWild.effectiveRank).toBe(7);
      expect(tripleTwoWild.power).toBe(effectiveRankPower(7, 2));
      expect(tripleTwoWild.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'regular', asRank: 7 },
        { cardId: 'd0-joker-small', asKind: 'regular', asRank: 7 },
      ]);
    });

    it('[T2][F07] rejects mismatched 2路 and 3路 hands with INVALID_PATTERN', () => {
      expect(
        expectErr(evaluatePlay([makeRegularCard('spades', 7, 0), makeRegularCard('hearts', 8, 0)], 2)),
      ).toBe('INVALID_PATTERN');
      expect(
        expectErr(
          evaluatePlay(
            [
              makeRegularCard('spades', 7, 0),
              makeRegularCard('hearts', 7, 0),
              makeRegularCard('clubs', 8, 0),
            ],
            2,
          ),
        ),
      ).toBe('INVALID_PATTERN');
      expect(
        expectErr(
          evaluatePlay(
            [
              makeRegularCard('spades', 7, 0),
              makeRegularCard('hearts', 8, 0),
              makeJokerCard('small', 0),
            ],
            2,
          ),
        ),
      ).toBe('INVALID_PATTERN');
    });

    it('[T2][F07] asymmetric mixed-joker 2路 and 3路 classify as small_joker with only big_joker entries in substitutions', () => {
      const mixedPair = expectPairPlay([makeJokerCard('big', 0), makeJokerCard('small', 0)], 2);
      expect(mixedPair.effectiveRank).toBe('small_joker');
      expect(mixedPair.power).toBe(13);
      expect(mixedPair.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'small_joker', asRank: 'small_joker' },
      ]);

      const twoBigOneSmall = expectTriplePlay(
        [makeJokerCard('big', 0), makeJokerCard('big', 1), makeJokerCard('small', 0)],
        2,
      );
      expect(twoBigOneSmall.effectiveRank).toBe('small_joker');
      expect(twoBigOneSmall.power).toBe(13);
      expect(twoBigOneSmall.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'small_joker', asRank: 'small_joker' },
        { cardId: 'd1-joker-big', asKind: 'small_joker', asRank: 'small_joker' },
      ]);

      const oneBigTwoSmall = expectTriplePlay(
        [makeJokerCard('big', 0), makeJokerCard('small', 0), makeJokerCard('small', 1)],
        2,
      );
      expect(oneBigTwoSmall.effectiveRank).toBe('small_joker');
      expect(oneBigTwoSmall.power).toBe(13);
      expect(oneBigTwoSmall.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'small_joker', asRank: 'small_joker' },
      ]);
    });

    it('[T2][F07] trump-elevation boundary in 2路 and 3路 puts trump above Ace and below small_joker', () => {
      const trumps: readonly RegularRank[] = [2, 9];
      for (const trump of trumps) {
        const pairA = expectPairPlay(
          [makeRegularCard('spades', 14, 0), makeRegularCard('hearts', 14, 0)],
          trump,
        );
        const pairT = expectPairPlay(
          [makeRegularCard('spades', trump, 0), makeRegularCard('hearts', trump, 0)],
          trump,
        );
        const pairSmall = expectPairPlay(
          [makeJokerCard('small', 0), makeJokerCard('small', 1)],
          trump,
        );
        expect(pairA.power).toBe(11);
        expect(pairT.power).toBe(12);
        expect(pairSmall.power).toBe(13);
        expect(canBeat(pairT, pairA)).toBe(true);
        expect(canBeat(pairSmall, pairT)).toBe(true);

        const tripleA = expectTriplePlay(
          [
            makeRegularCard('spades', 14, 0),
            makeRegularCard('hearts', 14, 0),
            makeRegularCard('clubs', 14, 0),
          ],
          trump,
        );
        const tripleT = expectTriplePlay(
          [
            makeRegularCard('spades', trump, 0),
            makeRegularCard('hearts', trump, 0),
            makeRegularCard('clubs', trump, 0),
          ],
          trump,
        );
        const tripleSmall = expectTriplePlay(
          [makeJokerCard('small', 0), makeJokerCard('small', 1), makeJokerCard('small', 2)],
          trump,
        );
        expect(canBeat(tripleT, tripleA)).toBe(true);
        expect(canBeat(tripleSmall, tripleT)).toBe(true);
      }
    });

    it('[T2][F07] solo small_joker and solo big_joker always yield empty substitutions across all trumpRanks', () => {
      for (const trump of REGULAR_RANKS) {
        const soloSmall = expectSinglePlay([makeJokerCard('small', 0)], trump);
        const soloBig = expectSinglePlay([makeJokerCard('big', 0)], trump);
        expect(soloSmall.substitutions).toEqual([]);
        expect(soloBig.substitutions).toEqual([]);
        expect(soloSmall.power).toBe(13);
        expect(soloBig.power).toBe(14);
      }
    });

    it('[T3][F07] rotating trumpRank 2 -> 10 -> 14 preserves relative rank chain across roads 1, 2, and 3', () => {
      const trumps: readonly RegularRank[] = [2, 10, 14];
      for (const trump of trumps) {
        const lowRank: RegularRank = trump === 3 ? 4 : 3;
        const highNonTrump: RegularRank = trump === 14 ? 13 : 14;

        const r1Chain: readonly EvaluatedPlay[] = [
          expectSinglePlay([makeRegularCard('spades', lowRank, 0)], trump),
          expectSinglePlay([makeRegularCard('spades', highNonTrump, 0)], trump),
          expectSinglePlay([makeRegularCard('spades', trump, 0)], trump),
          expectSinglePlay([makeJokerCard('small', 0)], trump),
          expectSinglePlay([makeJokerCard('big', 0)], trump),
        ];
        const r2Chain: readonly EvaluatedPlay[] = [
          expectPairPlay([makeRegularCard('spades', lowRank, 0), makeRegularCard('hearts', lowRank, 0)], trump),
          expectPairPlay([makeRegularCard('spades', highNonTrump, 0), makeRegularCard('hearts', highNonTrump, 0)], trump),
          expectPairPlay([makeRegularCard('spades', trump, 0), makeRegularCard('hearts', trump, 0)], trump),
          expectPairPlay([makeJokerCard('small', 0), makeJokerCard('small', 1)], trump),
          expectPairPlay([makeJokerCard('big', 0), makeJokerCard('big', 1)], trump),
        ];
        const r3Chain: readonly EvaluatedPlay[] = [
          expectTriplePlay(
            [makeRegularCard('spades', lowRank, 0), makeRegularCard('hearts', lowRank, 0), makeRegularCard('clubs', lowRank, 0)],
            trump,
          ),
          expectTriplePlay(
            [makeRegularCard('spades', highNonTrump, 0), makeRegularCard('hearts', highNonTrump, 0), makeRegularCard('clubs', highNonTrump, 0)],
            trump,
          ),
          expectTriplePlay(
            [makeRegularCard('spades', trump, 0), makeRegularCard('hearts', trump, 0), makeRegularCard('clubs', trump, 0)],
            trump,
          ),
          expectTriplePlay([makeJokerCard('small', 0), makeJokerCard('small', 1), makeJokerCard('small', 2)], trump),
          expectTriplePlay([makeJokerCard('big', 0), makeJokerCard('big', 1), makeJokerCard('big', 2)], trump),
        ];

        for (const chain of [r1Chain, r2Chain, r3Chain]) {
          for (let i = 0; i < chain.length - 1; i += 1) {
            expect(
              canBeat(requireDefined(chain[i + 1], 'next'), requireDefined(chain[i], 'prev')),
            ).toBe(true);
          }
        }
      }
    });
  });

  describe('F08: 5路 Six-Tier Classification & Auto-Max Rule', () => {
    it('[T1][F08] tier 1 straight classifies off-suit consecutive 5 cards with natural high compareKey', () => {
      const play = expectFiveCardPlay(makeOffsuitFive([6, 7, 8, 9, 10]), 2);
      expect(play.category).toBe('straight');
      expect(play.categoryTier).toBe(1);
      expect(play.compareKey).toEqual([10]);
    });

    it('[T1][F08] tier 2 flush classifies 5 suited non-straight cards with descending trump-aware compareKey', () => {
      const play = expectFiveCardPlay(makeSuitedFive('hearts', [2, 14, 10, 6, 4]), 2);
      expect(play.category).toBe('flush');
      expect(play.categoryTier).toBe(2);
      expect(play.compareKey).toEqual([12, 11, 7, 3, 1]);
    });

    it('[T1][F08] tier 3 full_house classifies 3+2 with compareKey keyed strictly on triple power', () => {
      const play = expectFiveCardPlay(
        [
          makeRegularCard('spades', 9, 0),
          makeRegularCard('hearts', 9, 0),
          makeRegularCard('clubs', 9, 0),
          makeRegularCard('spades', 14, 0),
          makeRegularCard('hearts', 14, 0),
        ],
        2,
      );
      expect(play.category).toBe('full_house');
      expect(play.categoryTier).toBe(3);
      expect(play.compareKey).toEqual([effectiveRankPower(9, 2)]);
    });

    it('[T1][F08] tier 4 four_plus_one classifies 4+1 with compareKey keyed strictly on quad power', () => {
      const play = expectFiveCardPlay(
        [
          makeRegularCard('spades', 11, 0),
          makeRegularCard('hearts', 11, 0),
          makeRegularCard('clubs', 11, 0),
          makeRegularCard('diamonds', 11, 0),
          makeRegularCard('spades', 14, 0),
        ],
        2,
      );
      expect(play.category).toBe('four_plus_one');
      expect(play.categoryTier).toBe(4);
      expect(play.compareKey).toEqual([effectiveRankPower(11, 2)]);
    });

    it('[T1][F08] tier 5 straight_flush classifies 5 suited consecutive cards with natural high compareKey', () => {
      const play = expectFiveCardPlay(makeSuitedFive('clubs', [8, 9, 10, 11, 12]), 2);
      expect(play.category).toBe('straight_flush');
      expect(play.categoryTier).toBe(5);
      expect(play.compareKey).toEqual([12]);
    });

    it('[T1][F08] tier 6 five_of_a_kind classifies 5 equal-rank cards with effectiveRankPower compareKey', () => {
      const play = expectFiveCardPlay(
        [
          makeRegularCard('spades', 8, 0),
          makeRegularCard('hearts', 8, 0),
          makeRegularCard('clubs', 8, 0),
          makeRegularCard('diamonds', 8, 0),
          makeRegularCard('spades', 8, 1),
        ],
        2,
      );
      expect(play.category).toBe('five_of_a_kind');
      expect(play.categoryTier).toBe(6);
      expect(play.compareKey).toEqual([effectiveRankPower(8, 2)]);
    });

    it('[T2][F08] strict 6-tier boundary chain ensures weakest tier k+1 beats strongest true tier k across all 5 boundaries', () => {
      const maxTier1 = expectFiveCardPlay(makeOffsuitFive([10, 11, 12, 13, 14]), 2);
      const minTier2 = expectFiveCardPlay(makeSuitedFive('spades', [9, 7, 5, 4, 3]), 2);
      const maxTier2 = expectFiveCardPlay(
        [
          makeRegularCard('spades', 2, 0),
          makeRegularCard('spades', 2, 1),
          makeRegularCard('spades', 2, 2),
          makeRegularCard('spades', 14, 0),
          makeRegularCard('spades', 13, 0),
        ],
        2,
      );
      const minTier3 = expectFiveCardPlay(
        [
          makeRegularCard('spades', 3, 0),
          makeRegularCard('hearts', 3, 0),
          makeRegularCard('clubs', 3, 0),
          makeRegularCard('spades', 4, 0),
          makeRegularCard('hearts', 4, 0),
        ],
        2,
      );
      const maxTier3 = expectFiveCardPlay(
        [
          makeRegularCard('spades', 2, 0),
          makeRegularCard('hearts', 2, 0),
          makeRegularCard('clubs', 2, 0),
          makeRegularCard('spades', 14, 0),
          makeRegularCard('hearts', 14, 0),
        ],
        2,
      );
      const minTier4 = expectFiveCardPlay(
        [
          makeRegularCard('spades', 3, 0),
          makeRegularCard('hearts', 3, 0),
          makeRegularCard('clubs', 3, 0),
          makeRegularCard('diamonds', 3, 0),
          makeRegularCard('spades', 4, 0),
        ],
        2,
      );
      const maxTier4 = expectFiveCardPlay(
        [
          makeRegularCard('spades', 2, 0),
          makeRegularCard('hearts', 2, 0),
          makeRegularCard('clubs', 2, 0),
          makeRegularCard('diamonds', 2, 0),
          makeRegularCard('spades', 14, 0),
        ],
        2,
      );
      const minTier5 = expectFiveCardPlay(makeSuitedFive('spades', [14, 2, 3, 4, 5]), 2);
      const maxTier5 = expectFiveCardPlay(makeSuitedFive('spades', [10, 11, 12, 13, 14]), 2);
      const minTier6 = expectFiveCardPlay(
        [
          makeRegularCard('spades', 3, 0),
          makeRegularCard('hearts', 3, 0),
          makeRegularCard('clubs', 3, 0),
          makeRegularCard('diamonds', 3, 0),
          makeRegularCard('spades', 3, 1),
        ],
        2,
      );

      expect(maxTier1.categoryTier).toBe(1);
      expect(minTier2.categoryTier).toBe(2);
      expect(maxTier2.categoryTier).toBe(2);
      expect(maxTier2.compareKey).toEqual([12, 12, 12, 11, 10]);
      expect(minTier3.categoryTier).toBe(3);
      expect(maxTier3.categoryTier).toBe(3);
      expect(minTier4.categoryTier).toBe(4);
      expect(maxTier4.categoryTier).toBe(4);
      expect(minTier5.categoryTier).toBe(5);
      expect(maxTier5.categoryTier).toBe(5);
      expect(minTier6.categoryTier).toBe(6);

      expect(canBeat(minTier2, maxTier1)).toBe(true);
      expect(canBeat(minTier3, maxTier2)).toBe(true);
      expect(canBeat(minTier4, maxTier3)).toBe(true);
      expect(canBeat(minTier5, maxTier4)).toBe(true);
      expect(canBeat(minTier6, maxTier5)).toBe(true);
    });

    it('[T2][F08] natural Auto-Max resolves suited straight to straight_flush and suited full house to full_house', () => {
      const suitedStraight = expectFiveCardPlay(makeSuitedFive('spades', [5, 6, 7, 8, 9]), 2);
      expect(suitedStraight.category).toBe('straight_flush');
      expect(suitedStraight.categoryTier).toBe(5);

      const suitedFullHouse = expectFiveCardPlay(
        [
          makeRegularCard('spades', 7, 0),
          makeRegularCard('spades', 7, 1),
          makeRegularCard('spades', 7, 2),
          makeRegularCard('spades', 2, 0),
          makeRegularCard('spades', 2, 1),
        ],
        2,
      );
      expect(suitedFullHouse.category).toBe('full_house');
      expect(suitedFullHouse.categoryTier).toBe(3);
    });

    it('[T2][F08] wildcard Auto-Max resolves overlapping multi-tier hands to highest legal categoryTier', () => {
      const bomb = expectFiveCardPlay(
        [
          makeRegularCard('spades', 13, 0),
          makeRegularCard('spades', 13, 1),
          makeRegularCard('spades', 13, 2),
          makeRegularCard('spades', 2, 0),
          makeJokerCard('small', 0),
        ],
        2,
      );
      expect(bomb.category).toBe('four_plus_one');
      expect(bomb.categoryTier).toBe(4);

      const fiveKind = expectFiveCardPlay(
        [
          makeRegularCard('spades', 14, 0),
          makeRegularCard('spades', 14, 1),
          makeRegularCard('spades', 14, 2),
          makeJokerCard('small', 0),
          makeJokerCard('big', 0),
        ],
        2,
      );
      expect(fiveKind.category).toBe('five_of_a_kind');
      expect(fiveKind.categoryTier).toBe(6);

      const sf = expectFiveCardPlay(
        [
          makeRegularCard('spades', 4, 0),
          makeRegularCard('spades', 5, 0),
          makeJokerCard('small', 0),
          makeJokerCard('big', 0),
          makeJokerCard('big', 1),
        ],
        2,
      );
      expect(sf.category).toBe('straight_flush');
      expect(sf.categoryTier).toBe(5);
    });

    it('[T2][F08] evaluateAllInterpretations emits all legal interpretations in strictly non-increasing categoryTier order', () => {
      const suitedSfCards = makeSuitedFive('spades', [5, 6, 7, 8, 9]);
      const sfInterps = evaluateAllInterpretations(suitedSfCards, 2);
      const sfCategories = sfInterps.map((p) => (p.road === 5 ? p.category : 'other'));
      expect(sfCategories).toEqual(['straight_flush', 'flush']);

      const multiTierCards: readonly Card[] = [
        makeRegularCard('spades', 4, 0),
        makeRegularCard('spades', 5, 0),
        makeJokerCard('small', 0),
        makeJokerCard('big', 0),
        makeJokerCard('big', 1),
      ];
      const allInterps = evaluateAllInterpretations(multiTierCards, 2);
      expect(allInterps.length).toBeGreaterThanOrEqual(4);

      let prevTier = 7;
      for (const interp of allInterps) {
        expect(interp.road).toBe(5);
        if (interp.road === 5) {
          expect(interp.categoryTier).toBeLessThanOrEqual(prevTier);
          prevTier = interp.categoryTier;
        }
      }
      const first = requireDefined(allInterps[0], 'firstInterp');
      expect(first.road === 5 ? first.category : '').toBe('straight_flush');
    });

    it('[T2][F08] rejects non-matching off-suit 5-card patterns (high-card, one-pair, two-pair, triple+two-singletons) with INVALID_PATTERN', () => {
      const highCard = makeOffsuitFive([2, 5, 8, 11, 14]);
      const onePair: readonly Card[] = [
        makeRegularCard('spades', 6, 0),
        makeRegularCard('hearts', 6, 0),
        makeRegularCard('clubs', 9, 0),
        makeRegularCard('diamonds', 11, 0),
        makeRegularCard('spades', 14, 0),
      ];
      const twoPair: readonly Card[] = [
        makeRegularCard('spades', 2, 0),
        makeRegularCard('hearts', 2, 0),
        makeRegularCard('clubs', 5, 0),
        makeRegularCard('diamonds', 5, 0),
        makeRegularCard('spades', 9, 0),
      ];
      const tripleTwoSingle: readonly Card[] = [
        makeRegularCard('spades', 7, 0),
        makeRegularCard('hearts', 7, 0),
        makeRegularCard('clubs', 7, 0),
        makeRegularCard('diamonds', 9, 0),
        makeRegularCard('spades', 13, 0),
      ];

      expect(expectErr(evaluatePlay(highCard, 2))).toBe('INVALID_PATTERN');
      expect(expectErr(evaluatePlay(onePair, 2))).toBe('INVALID_PATTERN');
      expect(expectErr(evaluatePlay(twoPair, 2))).toBe('INVALID_PATTERN');
      expect(expectErr(evaluatePlay(tripleTwoSingle, 2))).toBe('INVALID_PATTERN');
    });

    it('[T2][F08] kicker and pair irrelevance boundaries produce exact ties in four_plus_one and full_house', () => {
      const quadLowKicker = expectFiveCardPlay(
        [
          makeRegularCard('spades', 13, 0),
          makeRegularCard('hearts', 13, 0),
          makeRegularCard('clubs', 13, 0),
          makeRegularCard('diamonds', 13, 0),
          makeRegularCard('spades', 3, 0),
        ],
        2,
      );
      const quadTrumpKicker = expectFiveCardPlay(
        [
          makeRegularCard('spades', 13, 1),
          makeRegularCard('hearts', 13, 1),
          makeRegularCard('clubs', 13, 1),
          makeRegularCard('diamonds', 13, 1),
          makeRegularCard('hearts', 2, 0),
        ],
        2,
      );
      expect(comparePlays(quadLowKicker, quadTrumpKicker)).toBe(0);
      expect(canBeat(quadTrumpKicker, quadLowKicker)).toBe(false);

      const fhLowPair = expectFiveCardPlay(
        [
          makeRegularCard('spades', 9, 0),
          makeRegularCard('hearts', 9, 0),
          makeRegularCard('clubs', 9, 0),
          makeRegularCard('spades', 3, 0),
          makeRegularCard('hearts', 3, 0),
        ],
        2,
      );
      const fhTrumpPair = expectFiveCardPlay(
        [
          makeRegularCard('spades', 9, 1),
          makeRegularCard('hearts', 9, 1),
          makeRegularCard('clubs', 9, 1),
          makeRegularCard('spades', 2, 0),
          makeRegularCard('hearts', 2, 0),
        ],
        2,
      );
      expect(comparePlays(fhLowPair, fhTrumpPair)).toBe(0);
      expect(canBeat(fhTrumpPair, fhLowPair)).toBe(false);
    });

    it('[T3][F08] Auto-Max x wildcardRankMode invariance never downgrades categoryTier when switching strongest to weakest', () => {
      const multiTierHands: readonly (readonly Card[])[] = [
        [
          makeRegularCard('spades', 4, 0),
          makeRegularCard('spades', 5, 0),
          makeJokerCard('small', 0),
          makeJokerCard('big', 0),
          makeJokerCard('big', 1),
        ],
        [
          makeRegularCard('spades', 7, 0),
          makeRegularCard('hearts', 7, 0),
          makeRegularCard('clubs', 13, 0),
          makeRegularCard('diamonds', 13, 0),
          makeJokerCard('small', 0),
        ],
        [
          makeRegularCard('spades', 3, 0),
          makeRegularCard('hearts', 13, 0),
          makeJokerCard('small', 0),
          makeJokerCard('big', 0),
          makeJokerCard('big', 1),
        ],
        [
          makeRegularCard('spades', 14, 0),
          makeRegularCard('spades', 14, 1),
          makeRegularCard('spades', 14, 2),
          makeJokerCard('small', 0),
          makeJokerCard('big', 0),
        ],
      ];

      for (const cards of multiTierHands) {
        const strong = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'strongest' });
        const weak = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'weakest' });
        expect(weak.categoryTier).toBe(strong.categoryTier);
        expect(weak.category).toBe(strong.category);
        expect(comparePlays(strong, weak)).toBeGreaterThanOrEqual(0);
      }
    });
  });

  describe('F09: Asymmetric Joker Wildcard Engine', () => {
    it('[T1][F09] big_joker substitutes small_joker across roads 2, 3, and 5 with exact small_joker substitution metadata', () => {
      const p2 = expectPairPlay([makeJokerCard('big', 0), makeJokerCard('small', 0)], 2);
      expect(p2.effectiveRank).toBe('small_joker');
      expect(p2.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'small_joker', asRank: 'small_joker' },
      ]);

      const p3 = expectTriplePlay(
        [makeJokerCard('big', 0), makeJokerCard('big', 1), makeJokerCard('small', 0)],
        2,
      );
      expect(p3.effectiveRank).toBe('small_joker');
      expect(p3.substitutions.length).toBe(2);

      const p5 = expectFiveCardPlay(
        [
          makeJokerCard('big', 0),
          makeJokerCard('big', 1),
          makeJokerCard('big', 2),
          makeJokerCard('small', 0),
          makeJokerCard('small', 1),
        ],
        2,
      );
      expect(p5.category).toBe('five_of_a_kind');
      expect(p5.categoryTier).toBe(6);
      expect(p5.compareKey).toEqual([13]);
      expect(p5.substitutions).toEqual([
        { cardId: 'd0-joker-big', asKind: 'small_joker', asRank: 'small_joker' },
        { cardId: 'd1-joker-big', asKind: 'small_joker', asRank: 'small_joker' },
        { cardId: 'd2-joker-big', asKind: 'small_joker', asRank: 'small_joker' },
      ]);
    });

    it('[T1][F09] small_joker never substitutes big_joker across roads 2, 3, and 5', () => {
      const mixedPair = expectPairPlay([makeJokerCard('big', 0), makeJokerCard('small', 0)], 2);
      const pureBigPair = expectPairPlay([makeJokerCard('big', 0), makeJokerCard('big', 1)], 2);
      expect(canBeat(pureBigPair, mixedPair)).toBe(true);
      expect(canBeat(mixedPair, pureBigPair)).toBe(false);

      const mixedTriple = expectTriplePlay(
        [makeJokerCard('big', 0), makeJokerCard('big', 1), makeJokerCard('small', 0)],
        2,
      );
      const pureBigTriple = expectTriplePlay(
        [makeJokerCard('big', 0), makeJokerCard('big', 1), makeJokerCard('big', 2)],
        2,
      );
      expect(canBeat(pureBigTriple, mixedTriple)).toBe(true);
      expect(canBeat(mixedTriple, pureBigTriple)).toBe(false);

      const fiveJokers = expectFiveCardPlay(
        [
          makeJokerCard('big', 0),
          makeJokerCard('big', 1),
          makeJokerCard('big', 2),
          makeJokerCard('small', 0),
          makeJokerCard('small', 1),
        ],
        2,
      );
      expect(fiveJokers.compareKey).toEqual([13]);
    });

    it('[T1][F09] small_joker and big_joker identically substitute any regular rank including trump across pairs, triples, full houses, bombs, and five_of_a_kind', () => {
      const pSmall = expectPairPlay([makeRegularCard('spades', 5, 0), makeJokerCard('small', 0)], 5);
      const pBig = expectPairPlay([makeRegularCard('hearts', 5, 0), makeJokerCard('big', 0)], 5);
      expect(comparePlays(pSmall, pBig)).toBe(0);
      expect(pSmall.power).toBe(12);

      const fhSmall = expectFiveCardPlay(
        [
          makeRegularCard('spades', 5, 0),
          makeRegularCard('hearts', 5, 0),
          makeRegularCard('clubs', 9, 0),
          makeRegularCard('diamonds', 9, 0),
          makeJokerCard('small', 0),
        ],
        5,
      );
      const fhBig = expectFiveCardPlay(
        [
          makeRegularCard('spades', 5, 1),
          makeRegularCard('hearts', 5, 1),
          makeRegularCard('clubs', 9, 1),
          makeRegularCard('diamonds', 9, 1),
          makeJokerCard('big', 0),
        ],
        5,
      );
      expect(fhSmall.compareKey).toEqual([12]);
      expect(comparePlays(fhSmall, fhBig)).toBe(0);

      const fiveSmall = expectFiveCardPlay(
        [
          makeRegularCard('spades', 5, 0),
          makeRegularCard('hearts', 5, 0),
          makeRegularCard('clubs', 5, 0),
          makeRegularCard('diamonds', 5, 0),
          makeJokerCard('small', 0),
        ],
        5,
      );
      const fiveBig = expectFiveCardPlay(
        [
          makeRegularCard('spades', 5, 1),
          makeRegularCard('hearts', 5, 1),
          makeRegularCard('clubs', 5, 1),
          makeRegularCard('diamonds', 5, 1),
          makeJokerCard('big', 0),
        ],
        5,
      );
      expect(fiveSmall.compareKey).toEqual([12]);
      expect(comparePlays(fiveSmall, fiveBig)).toBe(0);
    });

    it('[T1][F09] WildSubstitution.asSuit is set only on straight_flush and flush and omitted on all other patterns', () => {
      const sf = expectFiveCardPlay(
        [
          makeRegularCard('hearts', 5, 0),
          makeRegularCard('hearts', 6, 0),
          makeRegularCard('hearts', 7, 0),
          makeRegularCard('hearts', 8, 0),
          makeJokerCard('small', 0),
        ],
        2,
      );
      expect(requireDefined(sf.substitutions[0], 'sfSub').asSuit).toBe('hearts');

      const flush = expectFiveCardPlay(
        [
          makeRegularCard('clubs', 14, 0),
          makeRegularCard('clubs', 10, 0),
          makeRegularCard('clubs', 6, 0),
          makeRegularCard('clubs', 3, 0),
          makeJokerCard('small', 0),
        ],
        2,
      );
      expect(requireDefined(flush.substitutions[0], 'flushSub').asSuit).toBe('clubs');

      const pair = expectPairPlay([makeRegularCard('spades', 9, 0), makeJokerCard('small', 0)], 2);
      const triple = expectTriplePlay(
        [makeRegularCard('spades', 9, 0), makeRegularCard('hearts', 9, 0), makeJokerCard('small', 0)],
        2,
      );
      const straight = expectFiveCardPlay(
        [
          makeRegularCard('spades', 5, 0),
          makeRegularCard('hearts', 6, 0),
          makeRegularCard('clubs', 7, 0),
          makeRegularCard('diamonds', 8, 0),
          makeJokerCard('small', 0),
        ],
        2,
      );
      const fh = expectFiveCardPlay(
        [
          makeRegularCard('spades', 9, 0),
          makeRegularCard('hearts', 9, 0),
          makeRegularCard('clubs', 4, 0),
          makeRegularCard('diamonds', 4, 0),
          makeJokerCard('small', 0),
        ],
        2,
      );
      const bomb = expectFiveCardPlay(
        [
          makeRegularCard('spades', 9, 0),
          makeRegularCard('hearts', 9, 0),
          makeRegularCard('clubs', 9, 0),
          makeRegularCard('diamonds', 4, 0),
          makeJokerCard('small', 0),
        ],
        2,
      );
      const five = expectFiveCardPlay(
        [
          makeRegularCard('spades', 9, 0),
          makeRegularCard('hearts', 9, 0),
          makeRegularCard('clubs', 9, 0),
          makeRegularCard('diamonds', 9, 0),
          makeJokerCard('small', 0),
        ],
        2,
      );

      for (const play of [pair, triple, straight, fh, bomb, five]) {
        expect(requireDefined(play.substitutions[0], 'sub').asSuit).toBeUndefined();
      }
    });

    it('[T1][F09] theoretical maximum hands in daguai (3-deck) verify five small_jokers (3B2S == 2B3S) beat five trumps', () => {
      const max1 = expectSinglePlay([makeJokerCard('big', 0)], 2);
      const max2 = expectPairPlay([makeJokerCard('big', 0), makeJokerCard('big', 1)], 2);
      const max3 = expectTriplePlay(
        [makeJokerCard('big', 0), makeJokerCard('big', 1), makeJokerCard('big', 2)],
        2,
      );
      const five3B2S = expectFiveCardPlay(
        [
          makeJokerCard('big', 0),
          makeJokerCard('big', 1),
          makeJokerCard('big', 2),
          makeJokerCard('small', 0),
          makeJokerCard('small', 1),
        ],
        2,
      );
      const five2B3S = expectFiveCardPlay(
        [
          makeJokerCard('big', 0),
          makeJokerCard('big', 1),
          makeJokerCard('small', 0),
          makeJokerCard('small', 1),
          makeJokerCard('small', 2),
        ],
        2,
      );
      const fiveTrump = expectFiveCardPlay(
        [
          makeRegularCard('spades', 2, 0),
          makeRegularCard('hearts', 2, 0),
          makeRegularCard('clubs', 2, 0),
          makeJokerCard('small', 0),
          makeJokerCard('big', 0),
        ],
        2,
      );

      expect(max1.power).toBe(14);
      expect(max2.power).toBe(14);
      expect(max3.power).toBe(14);
      expect(five3B2S.compareKey).toEqual([13]);
      expect(five2B3S.compareKey).toEqual([13]);
      expect(comparePlays(five3B2S, five2B3S)).toBe(0);
      expect(fiveTrump.compareKey).toEqual([12]);
      expect(canBeat(five3B2S, fiveTrump)).toBe(true);
      expect(canBeat(five2B3S, fiveTrump)).toBe(true);
    });

    it('[T1][F09] theoretical maximum hands in zhongguai (2-deck) verify 3路 tops at 3 small_jokers and 5路 tops at five trumps', () => {
      const max1 = expectSinglePlay([makeJokerCard('big', 0)], 5);
      const max2 = expectPairPlay([makeJokerCard('big', 0), makeJokerCard('big', 1)], 5);
      const max3A = expectTriplePlay(
        [makeJokerCard('big', 0), makeJokerCard('big', 1), makeJokerCard('small', 0)],
        5,
      );
      const max3B = expectTriplePlay(
        [makeJokerCard('big', 0), makeJokerCard('small', 0), makeJokerCard('small', 1)],
        5,
      );
      const max5 = expectFiveCardPlay(
        [
          makeRegularCard('spades', 5, 0),
          makeRegularCard('hearts', 5, 0),
          makeRegularCard('clubs', 5, 0),
          makeJokerCard('small', 0),
          makeJokerCard('big', 0),
        ],
        5,
      );

      expect(max1.power).toBe(14);
      expect(max2.power).toBe(14);
      expect(max3A.power).toBe(13);
      expect(comparePlays(max3A, max3B)).toBe(0);
      expect(max5.category).toBe('five_of_a_kind');
      expect(max5.compareKey).toEqual([12]);
    });

    it('[T2][F09] deterministic substitution ordering places big_joker before small_joker then deckIndex ASC regardless of input order', () => {
      const cards: readonly Card[] = [
        makeJokerCard('small', 1),
        makeRegularCard('spades', 10, 0),
        makeJokerCard('big', 1),
        makeJokerCard('small', 0),
        makeJokerCard('big', 0),
      ];
      const play = expectFiveCardPlay(cards, 2);
      expect(play.category).toBe('five_of_a_kind');
      expect(play.substitutions.map((s) => s.cardId)).toEqual([
        'd0-joker-big',
        'd1-joker-big',
        'd0-joker-small',
        'd1-joker-small',
      ]);
    });

    it('[T2][F09] exact substitution cardinality holds across mixed vs pure joker plays', () => {
      const twoBigThreeSmall = expectFiveCardPlay(
        [
          makeJokerCard('big', 0),
          makeJokerCard('big', 1),
          makeJokerCard('small', 0),
          makeJokerCard('small', 1),
          makeJokerCard('small', 2),
        ],
        2,
      );
      expect(twoBigThreeSmall.substitutions.length).toBe(2);

      const threeBigTwoSmall = expectFiveCardPlay(
        [
          makeJokerCard('big', 0),
          makeJokerCard('big', 1),
          makeJokerCard('big', 2),
          makeJokerCard('small', 0),
          makeJokerCard('small', 1),
        ],
        2,
      );
      expect(threeBigTwoSmall.substitutions.length).toBe(3);

      const pureBig3 = expectTriplePlay(
        [makeJokerCard('big', 0), makeJokerCard('big', 1), makeJokerCard('big', 2)],
        2,
      );
      const pureSmall3 = expectTriplePlay(
        [makeJokerCard('small', 0), makeJokerCard('small', 1), makeJokerCard('small', 2)],
        2,
      );
      expect(pureBig3.substitutions.length).toBe(0);
      expect(pureSmall3.substitutions.length).toBe(0);
    });

    it('[T2][F09] multi-wildcard Auto-Max distinguishes 1-wild full_house from 2-wild four_plus_one while exposing split full_house in all interpretations', () => {
      const oneWildFh = expectFiveCardPlay(
        [
          makeRegularCard('spades', 9, 0),
          makeRegularCard('hearts', 9, 0),
          makeRegularCard('clubs', 4, 0),
          makeRegularCard('diamonds', 4, 0),
          makeJokerCard('small', 0),
        ],
        2,
      );
      expect(oneWildFh.category).toBe('full_house');
      expect(oneWildFh.categoryTier).toBe(3);
      expect(oneWildFh.substitutions).toEqual([
        { cardId: 'd0-joker-small', asKind: 'regular', asRank: 9 },
      ]);

      const twoWildCards: readonly Card[] = [
        makeRegularCard('spades', 9, 0),
        makeRegularCard('hearts', 9, 0),
        makeRegularCard('clubs', 4, 0),
        makeJokerCard('small', 0),
        makeJokerCard('big', 0),
      ];
      const best = expectFiveCardPlay(twoWildCards, 2);
      expect(best.category).toBe('four_plus_one');
      expect(best.categoryTier).toBe(4);
      expect(best.substitutions.map((s) => s.asRank)).toEqual([9, 9]);

      const allInterps = evaluateAllInterpretations(twoWildCards, 2);
      const fhInterp = allInterps.find((p) => p.road === 5 && p.category === 'full_house');
      expect(fhInterp).toBeDefined();
      if (fhInterp !== undefined && fhInterp.road === 5) {
        expect(fhInterp.substitutions.map((s) => s.asRank).sort((a, b) => Number(a) - Number(b))).toEqual([4, 9]);
      }
    });

    it('[T2][F09] multi-wildcard gutshot straight uniquely fills missing ranks 5 and 7', () => {
      const play = expectFiveCardPlay(
        [
          makeRegularCard('spades', 4, 0),
          makeRegularCard('hearts', 6, 0),
          makeRegularCard('clubs', 8, 0),
          makeJokerCard('small', 0),
          makeJokerCard('big', 0),
        ],
        2,
      );
      expect(play.category).toBe('straight');
      expect(play.compareKey).toEqual([8]);
      const substitutedRanks = play.substitutions
        .map((s) => (s.asKind === 'regular' ? s.asRank : 0))
        .sort((a, b) => a - b);
      expect(substitutedRanks).toEqual([5, 7]);
    });

    it('[T2][F09] 3-wildcard broadway straight_flush fills J, Q, K all with spades suit', () => {
      const play = expectFiveCardPlay(
        [
          makeRegularCard('spades', 10, 0),
          makeRegularCard('spades', 14, 0),
          makeJokerCard('small', 0),
          makeJokerCard('big', 0),
          makeJokerCard('big', 1),
        ],
        2,
      );
      expect(play.category).toBe('straight_flush');
      expect(play.categoryTier).toBe(5);
      expect(play.compareKey).toEqual([14]);
      const substitutedRanks = play.substitutions
        .map((s) => (s.asKind === 'regular' ? s.asRank : 0))
        .sort((a, b) => a - b);
      expect(substitutedRanks).toEqual([11, 12, 13]);
      for (const sub of play.substitutions) {
        expect(sub.asSuit).toBe('spades');
      }
    });

    it('[T2][F09] 4 wildcards plus 1 regular card classifies as five_of_a_kind of the regular rank never small_joker', () => {
      const play = expectFiveCardPlay(
        [
          makeRegularCard('spades', 3, 0),
          makeJokerCard('small', 0),
          makeJokerCard('small', 1),
          makeJokerCard('big', 0),
          makeJokerCard('big', 1),
        ],
        2,
      );
      expect(play.category).toBe('five_of_a_kind');
      expect(play.categoryTier).toBe(6);
      expect(play.compareKey).toEqual([effectiveRankPower(3, 2)]);
      expect(play.substitutions.length).toBe(4);
      for (const sub of play.substitutions) {
        expect(sub.asKind).toBe('regular');
        expect(sub.asRank).toBe(3);
      }
    });

    it('[T2][F09] wildcard flush under strongest fills trump rank with common suit yielding compareKey[0] === 12', () => {
      const play = expectFiveCardPlay(
        [
          makeRegularCard('spades', 14, 0),
          makeRegularCard('spades', 9, 0),
          makeRegularCard('spades', 5, 0),
          makeRegularCard('spades', 3, 0),
          makeJokerCard('small', 0),
        ],
        2,
        { wildcardRankMode: 'strongest' },
      );
      expect(play.category).toBe('flush');
      expect(play.compareKey[0]).toBe(12);
      expect(play.substitutions).toEqual([
        { cardId: 'd0-joker-small', asKind: 'regular', asRank: 2, asSuit: 'spades' },
      ]);
    });

    it('[T3][F09] shoe-bounded 3-deck daguai vs 2-deck zhongguai ceiling plays built directly from createDeck verify exact ceiling gaps', () => {
      const daguaiDeck = createDeck('daguai');
      const zhongguaiDeck = createDeck('zhongguai');

      const daguaiBigs = daguaiDeck.filter((c) => c.kind === 'joker' && c.joker === 'big');
      const daguaiSmalls = daguaiDeck.filter((c) => c.kind === 'joker' && c.joker === 'small');
      const zhongBigs = zhongguaiDeck.filter((c) => c.kind === 'joker' && c.joker === 'big');
      const zhongSmalls = zhongguaiDeck.filter((c) => c.kind === 'joker' && c.joker === 'small');
      const zhongTrumps = zhongguaiDeck.filter((c) => c.kind === 'regular' && c.rank === 2);

      expect(daguaiBigs.length).toBe(3);
      expect(zhongBigs.length).toBe(2);

      const daguaiMax3 = expectTriplePlay(daguaiBigs, 2);
      const zhongMax3 = expectTriplePlay(
        [...zhongBigs, requireDefined(zhongSmalls[0], 'zSmall0')],
        2,
      );
      expect(canBeat(daguaiMax3, zhongMax3)).toBe(true);

      const daguaiMax5 = expectFiveCardPlay([...daguaiBigs, ...daguaiSmalls.slice(0, 2)], 2);
      const zhongMax5 = expectFiveCardPlay(
        [...zhongTrumps.slice(0, 3), ...zhongBigs],
        2,
      );
      expect(daguaiMax5.compareKey).toEqual([13]);
      expect(zhongMax5.compareKey).toEqual([12]);
      expect(canBeat(daguaiMax5, zhongMax5)).toBe(true);
    });
  });

  describe('F10: Wildcard Rank Evaluation Modes (strongest vs weakest)', () => {
    it('[T1][F10] open-ended straight resolves high 9 under strongest and high 8 under weakest', () => {
      const cards: readonly Card[] = [
        makeRegularCard('spades', 5, 0),
        makeRegularCard('hearts', 6, 0),
        makeRegularCard('clubs', 7, 0),
        makeRegularCard('diamonds', 8, 0),
        makeJokerCard('small', 0),
      ];
      const strong = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'strongest' });
      const weak = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'weakest' });

      expect(strong.category).toBe('straight');
      expect(strong.compareKey).toEqual([9]);
      expect(requireDefined(strong.substitutions[0], 'strongSub').asRank).toBe(9);

      expect(weak.category).toBe('straight');
      expect(weak.compareKey).toEqual([8]);
      expect(requireDefined(weak.substitutions[0], 'weakSub').asRank).toBe(4);
    });

    it('[T1][F10] open-ended straight_flush resolves high 9 under strongest and high 8 under weakest with suit preserved', () => {
      const cards: readonly Card[] = [
        makeRegularCard('spades', 5, 0),
        makeRegularCard('spades', 6, 0),
        makeRegularCard('spades', 7, 0),
        makeRegularCard('spades', 8, 0),
        makeJokerCard('small', 0),
      ];
      const strong = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'strongest' });
      const weak = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'weakest' });

      expect(strong.category).toBe('straight_flush');
      expect(strong.compareKey).toEqual([9]);
      expect(strong.substitutions).toEqual([
        { cardId: 'd0-joker-small', asKind: 'regular', asRank: 9, asSuit: 'spades' },
      ]);

      expect(weak.category).toBe('straight_flush');
      expect(weak.compareKey).toEqual([8]);
      expect(weak.substitutions).toEqual([
        { cardId: 'd0-joker-small', asKind: 'regular', asRank: 4, asSuit: 'spades' },
      ]);
    });

    it('[T1][F10] wildcard flush fills trump rank under strongest and lowest regular rank under weakest', () => {
      const cards: readonly Card[] = [
        makeRegularCard('spades', 14, 0),
        makeRegularCard('spades', 9, 0),
        makeRegularCard('spades', 5, 0),
        makeRegularCard('spades', 3, 0),
        makeJokerCard('small', 0),
      ];
      const strong = expectFiveCardPlay(cards, 7, { wildcardRankMode: 'strongest' });
      const weak = expectFiveCardPlay(cards, 7, { wildcardRankMode: 'weakest' });

      expect(strong.compareKey).toEqual([12, 11, 6, 3, 1]);
      expect(strong.substitutions).toEqual([
        { cardId: 'd0-joker-small', asKind: 'regular', asRank: 7, asSuit: 'spades' },
      ]);

      expect(weak.compareKey).toEqual([11, 6, 3, 1, 0]);
      expect(weak.substitutions).toEqual([
        { cardId: 'd0-joker-small', asKind: 'regular', asRank: 2, asSuit: 'spades' },
      ]);
    });

    it('[T1][F10] wildcard full_house with two pairs selects higher-power triple under strongest and lower-power triple under weakest', () => {
      const cards: readonly Card[] = [
        makeRegularCard('spades', 7, 0),
        makeRegularCard('hearts', 7, 0),
        makeRegularCard('clubs', 13, 0),
        makeRegularCard('diamonds', 13, 0),
        makeJokerCard('small', 0),
      ];
      const strong = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'strongest' });
      const weak = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'weakest' });

      expect(strong.category).toBe('full_house');
      expect(strong.compareKey).toEqual([10]);
      expect(weak.category).toBe('full_house');
      expect(weak.compareKey).toEqual([4]);
    });

    it('[T1][F10] wildcard four_plus_one with two singletons selects higher-power quad under strongest and lower-power quad under weakest', () => {
      const cards: readonly Card[] = [
        makeRegularCard('spades', 3, 0),
        makeRegularCard('hearts', 13, 0),
        makeJokerCard('small', 0),
        makeJokerCard('big', 0),
        makeJokerCard('big', 1),
      ];
      const strong = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'strongest' });
      const weak = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'weakest' });

      expect(strong.category).toBe('four_plus_one');
      expect(strong.compareKey).toEqual([10]);
      expect(weak.category).toBe('four_plus_one');
      expect(weak.compareKey).toEqual([0]);
    });

    it('[T2][F10] low-end straight boundary 2-3-4-5+wild resolves to 23456 under strongest and A2345 under weakest', () => {
      const cards: readonly Card[] = [
        makeRegularCard('spades', 2, 0),
        makeRegularCard('hearts', 3, 0),
        makeRegularCard('clubs', 4, 0),
        makeRegularCard('diamonds', 5, 0),
        makeJokerCard('small', 0),
      ];
      const strong = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'strongest' });
      const weak = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'weakest' });

      expect(strong.compareKey).toEqual([6]);
      expect(requireDefined(strong.substitutions[0], 'sSub').asRank).toBe(6);

      expect(weak.compareKey).toEqual([5]);
      expect(requireDefined(weak.substitutions[0], 'wSub').asRank).toBe(14);
    });

    it('[T2][F10] high-end straight boundary 10-J-Q-K+wild resolves to 10JQKA under strongest and 910JQK under weakest', () => {
      const cards: readonly Card[] = [
        makeRegularCard('spades', 10, 0),
        makeRegularCard('hearts', 11, 0),
        makeRegularCard('clubs', 12, 0),
        makeRegularCard('diamonds', 13, 0),
        makeJokerCard('small', 0),
      ];
      const strong = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'strongest' });
      const weak = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'weakest' });

      expect(strong.compareKey).toEqual([14]);
      expect(requireDefined(strong.substitutions[0], 'sSub').asRank).toBe(14);

      expect(weak.compareKey).toEqual([13]);
      expect(requireDefined(weak.substitutions[0], 'wSub').asRank).toBe(9);
    });

    it('[T2][F10] uniquely-determined wildcard straight and 0-wildcard hands evaluate identically under strongest and weakest', () => {
      const gutshot: readonly Card[] = [
        makeRegularCard('spades', 4, 0),
        makeRegularCard('hearts', 5, 0),
        makeRegularCard('clubs', 7, 0),
        makeRegularCard('diamonds', 8, 0),
        makeJokerCard('small', 0),
      ];
      const gutshotStrong = expectFiveCardPlay(gutshot, 2, { wildcardRankMode: 'strongest' });
      const gutshotWeak = expectFiveCardPlay(gutshot, 2, { wildcardRankMode: 'weakest' });
      expect(gutshotStrong.category).toBe('straight');
      expect(gutshotStrong.compareKey).toEqual([8]);
      expect(gutshotStrong).toEqual(gutshotWeak);

      const natural = makeOffsuitFive([5, 6, 7, 8, 9]);
      const naturalStrong = expectFiveCardPlay(natural, 2, { wildcardRankMode: 'strongest' });
      const naturalWeak = expectFiveCardPlay(natural, 2, { wildcardRankMode: 'weakest' });
      expect(naturalStrong.category).toBe('straight');
      expect(naturalStrong.compareKey).toEqual([9]);
      expect(naturalStrong).toEqual(naturalWeak);
    });

    it('[T2][F10] wildcard flush weakest-fill boundary with trumpRank 2 fills rank 3 (power 0) instead of trump 2', () => {
      const cards: readonly Card[] = [
        makeRegularCard('spades', 14, 0),
        makeRegularCard('spades', 9, 0),
        makeRegularCard('spades', 5, 0),
        makeRegularCard('spades', 4, 0),
        makeJokerCard('small', 0),
      ];
      const strong = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'strongest' });
      const weak = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'weakest' });

      expect(strong.compareKey).toEqual([12, 11, 6, 2, 1]);
      expect(requireDefined(strong.substitutions[0], 'sSub').asRank).toBe(2);

      expect(weak.compareKey).toEqual([11, 6, 2, 1, 0]);
      expect(requireDefined(weak.substitutions[0], 'wSub').asRank).toBe(3);
    });

    it('[T2][F10] multi-wildcard range 4-5-6+2wilds resolves to 45678 under strongest and 23456 under weakest', () => {
      const cards: readonly Card[] = [
        makeRegularCard('spades', 4, 0),
        makeRegularCard('hearts', 5, 0),
        makeRegularCard('clubs', 6, 0),
        makeJokerCard('small', 0),
        makeJokerCard('big', 0),
      ];
      const strong = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'strongest' });
      const weak = expectFiveCardPlay(cards, 2, { wildcardRankMode: 'weakest' });

      expect(strong.category).toBe('straight');
      expect(strong.compareKey).toEqual([8]);
      expect(weak.category).toBe('straight');
      expect(weak.compareKey).toEqual([6]);
    });

    it('[T3][F10] wildcardRankMode x trumpRank x findBeatingPlays gates full_house beating eligibility dynamically', () => {
      const targetQueenFh = expectFiveCardPlay(
        [
          makeRegularCard('spades', 12, 0),
          makeRegularCard('hearts', 12, 0),
          makeRegularCard('clubs', 12, 0),
          makeRegularCard('spades', 3, 0),
          makeRegularCard('hearts', 3, 0),
        ],
        7,
      );

      const hand6K: readonly Card[] = [
        makeRegularCard('spades', 6, 0),
        makeRegularCard('hearts', 6, 0),
        makeRegularCard('clubs', 13, 0),
        makeRegularCard('diamonds', 13, 0),
        makeJokerCard('small', 0),
      ];
      const strong6K = findBeatingPlays(hand6K, targetQueenFh, 7, { wildcardRankMode: 'strongest' });
      const weak6K = findBeatingPlays(hand6K, targetQueenFh, 7, { wildcardRankMode: 'weakest' });
      expect(strong6K.length).toBeGreaterThan(0);
      expect(weak6K.length).toBe(0);

      const hand7K: readonly Card[] = [
        makeRegularCard('spades', 7, 0),
        makeRegularCard('hearts', 7, 0),
        makeRegularCard('clubs', 13, 0),
        makeRegularCard('diamonds', 13, 0),
        makeJokerCard('small', 0),
      ];
      const strong7K = findBeatingPlays(hand7K, targetQueenFh, 7, { wildcardRankMode: 'strongest' });
      const weak7K = findBeatingPlays(hand7K, targetQueenFh, 7, { wildcardRankMode: 'weakest' });
      expect(strong7K.length).toBeGreaterThan(0);
      expect(weak7K.length).toBeGreaterThan(0);
    });
  });

  describe('F11: Same-Road Strict Comparator & Multi-Deck Flush', () => {
    it('[T1][F11] strict same-road ordering holds across roads 1, 2, and 3', () => {
      const sLow = expectSinglePlay([makeRegularCard('spades', 9, 0)], 2);
      const sHigh = expectSinglePlay([makeRegularCard('hearts', 10, 0)], 2);
      expect(comparePlays(sHigh, sLow)).toBe(1);
      expect(comparePlays(sLow, sHigh)).toBe(-1);
      expect(canBeat(sHigh, sLow)).toBe(true);
      expect(canBeat(sLow, sHigh)).toBe(false);

      const pLow = expectPairPlay(
        [makeRegularCard('spades', 9, 0), makeRegularCard('hearts', 9, 0)],
        2,
      );
      const pHigh = expectPairPlay(
        [makeRegularCard('clubs', 10, 0), makeRegularCard('diamonds', 10, 0)],
        2,
      );
      expect(comparePlays(pHigh, pLow)).toBe(1);
      expect(canBeat(pHigh, pLow)).toBe(true);
      expect(canBeat(pLow, pHigh)).toBe(false);

      const tLow = expectTriplePlay(
        [
          makeRegularCard('spades', 9, 0),
          makeRegularCard('hearts', 9, 0),
          makeRegularCard('clubs', 9, 0),
        ],
        2,
      );
      const tHigh = expectTriplePlay(
        [
          makeRegularCard('spades', 10, 0),
          makeRegularCard('hearts', 10, 0),
          makeRegularCard('clubs', 10, 0),
        ],
        2,
      );
      expect(comparePlays(tHigh, tLow)).toBe(1);
      expect(canBeat(tHigh, tLow)).toBe(true);
      expect(canBeat(tLow, tHigh)).toBe(false);
    });

    it('[T1][F11] exhaustive cross-road rejection across all 12 ordered road pairs returns null and false', () => {
      const reps: readonly EvaluatedPlay[] = [
        expectSinglePlay([makeJokerCard('big', 0)], 2),
        expectPairPlay([makeJokerCard('big', 0), makeJokerCard('big', 1)], 2),
        expectTriplePlay([makeJokerCard('big', 0), makeJokerCard('big', 1), makeJokerCard('big', 2)], 2),
        expectFiveCardPlay(
          [
            makeJokerCard('big', 0),
            makeJokerCard('big', 1),
            makeJokerCard('big', 2),
            makeJokerCard('small', 0),
            makeJokerCard('small', 1),
          ],
          2,
        ),
      ];

      let checkedPairs = 0;
      for (const a of reps) {
        for (const b of reps) {
          if (a.road !== b.road) {
            expect(comparePlays(a, b)).toBeNull();
            expect(canBeat(a, b)).toBe(false);
            checkedPairs += 1;
          }
        }
      }
      expect(checkedPairs).toBe(12);
    });

    it('[T1][F11] strict tie rejection with zero suit tie-break holds across all roads and all 6 five-card tiers', () => {
      const suitSingles = SUITS.map((suit) => expectSinglePlay([makeRegularCard(suit, 14, 0)], 2));
      for (const a of suitSingles) {
        for (const b of suitSingles) {
          expect(comparePlays(a, b)).toBe(0);
          expect(canBeat(a, b)).toBe(false);
        }
      }

      const tiedPairs: readonly (readonly [EvaluatedPlay, EvaluatedPlay])[] = [
        [
          expectPairPlay([makeRegularCard('spades', 11, 0), makeRegularCard('hearts', 11, 0)], 2),
          expectPairPlay([makeRegularCard('clubs', 11, 0), makeRegularCard('diamonds', 11, 0)], 2),
        ],
        [
          expectTriplePlay(
            [makeRegularCard('spades', 11, 0), makeRegularCard('hearts', 11, 0), makeRegularCard('clubs', 11, 0)],
            2,
          ),
          expectTriplePlay(
            [makeRegularCard('spades', 11, 1), makeRegularCard('diamonds', 11, 0), makeRegularCard('diamonds', 11, 1)],
            2,
          ),
        ],
        [
          expectFiveCardPlay(makeOffsuitFive([5, 6, 7, 8, 9]), 2),
          expectFiveCardPlay(
            [
              makeRegularCard('hearts', 5, 1),
              makeRegularCard('clubs', 6, 1),
              makeRegularCard('diamonds', 7, 1),
              makeRegularCard('spades', 8, 1),
              makeRegularCard('hearts', 9, 1),
            ],
            2,
          ),
        ],
        [
          expectFiveCardPlay(makeSuitedFive('spades', [14, 11, 9, 6, 3]), 2),
          expectFiveCardPlay(makeSuitedFive('diamonds', [14, 11, 9, 6, 3]), 2),
        ],
        [
          expectFiveCardPlay(
            [
              makeRegularCard('spades', 8, 0),
              makeRegularCard('hearts', 8, 0),
              makeRegularCard('clubs', 8, 0),
              makeRegularCard('spades', 4, 0),
              makeRegularCard('hearts', 4, 0),
            ],
            2,
          ),
          expectFiveCardPlay(
            [
              makeRegularCard('spades', 8, 1),
              makeRegularCard('hearts', 8, 1),
              makeRegularCard('diamonds', 8, 0),
              makeRegularCard('clubs', 14, 0),
              makeRegularCard('diamonds', 14, 0),
            ],
            2,
          ),
        ],
        [
          expectFiveCardPlay(
            [
              makeRegularCard('spades', 8, 0),
              makeRegularCard('hearts', 8, 0),
              makeRegularCard('clubs', 8, 0),
              makeRegularCard('diamonds', 8, 0),
              makeRegularCard('spades', 4, 0),
            ],
            2,
          ),
          expectFiveCardPlay(
            [
              makeRegularCard('spades', 8, 1),
              makeRegularCard('hearts', 8, 1),
              makeRegularCard('clubs', 8, 1),
              makeRegularCard('diamonds', 8, 1),
              makeRegularCard('hearts', 14, 0),
            ],
            2,
          ),
        ],
        [
          expectFiveCardPlay(makeSuitedFive('spades', [6, 7, 8, 9, 10]), 2),
          expectFiveCardPlay(makeSuitedFive('diamonds', [6, 7, 8, 9, 10]), 2),
        ],
        [
          expectFiveCardPlay(
            [
              makeRegularCard('spades', 10, 0),
              makeRegularCard('hearts', 10, 0),
              makeRegularCard('clubs', 10, 0),
              makeRegularCard('diamonds', 10, 0),
              makeRegularCard('spades', 10, 1),
            ],
            2,
          ),
          expectFiveCardPlay(
            [
              makeRegularCard('spades', 10, 2),
              makeRegularCard('hearts', 10, 1),
              makeRegularCard('clubs', 10, 1),
              makeRegularCard('diamonds', 10, 1),
              makeJokerCard('small', 0),
            ],
            2,
          ),
        ],
      ];

      for (const [a, b] of tiedPairs) {
        expect(comparePlays(a, b)).toBe(0);
        expect(canBeat(a, b)).toBe(false);
        expect(canBeat(b, a)).toBe(false);
      }
    });

    it('[T1][F11] multi-deck duplicate-rank flush beats single-high flush under lexicographic mode', () => {
      const dupAceFlush = expectFiveCardPlay(
        [
          makeRegularCard('spades', 14, 0),
          makeRegularCard('spades', 14, 1),
          makeRegularCard('spades', 9, 0),
          makeRegularCard('spades', 5, 0),
          makeRegularCard('spades', 2, 0),
        ],
        7,
        { flushTieBreakMode: 'lexicographic' },
      );
      const akFlush = expectFiveCardPlay(
        makeSuitedFive('hearts', [14, 13, 9, 5, 2]),
        7,
        { flushTieBreakMode: 'lexicographic' },
      );

      expect(dupAceFlush.category).toBe('flush');
      expect(dupAceFlush.compareKey).toEqual([11, 11, 6, 3, 0]);
      expect(akFlush.compareKey).toEqual([11, 10, 6, 3, 0]);
      expect(canBeat(dupAceFlush, akFlush, { flushTieBreakMode: 'lexicographic' })).toBe(true);
    });

    it('[T1][F11] flushTieBreakMode lexicographic resolves differences at every rank slot index 0 through 4', () => {
      const slotPairs: readonly (readonly [readonly [RegularRank, RegularRank, RegularRank, RegularRank, RegularRank], readonly [RegularRank, RegularRank, RegularRank, RegularRank, RegularRank]])[] = [
        [[14, 12, 9, 6, 3], [13, 12, 9, 6, 3]],
        [[14, 13, 9, 6, 3], [14, 12, 9, 6, 3]],
        [[14, 12, 10, 6, 3], [14, 12, 9, 6, 3]],
        [[14, 12, 9, 7, 3], [14, 12, 9, 6, 3]],
        [[14, 12, 9, 6, 4], [14, 12, 9, 6, 3]],
      ];

      for (const [winnerRanks, loserRanks] of slotPairs) {
        const winner = expectFiveCardPlay(makeSuitedFive('spades', winnerRanks), 2, {
          flushTieBreakMode: 'lexicographic',
        });
        const loser = expectFiveCardPlay(makeSuitedFive('hearts', loserRanks), 2, {
          flushTieBreakMode: 'lexicographic',
        });
        expect(comparePlays(winner, loser, { flushTieBreakMode: 'lexicographic' })).toBe(1);
        expect(canBeat(winner, loser, { flushTieBreakMode: 'lexicographic' })).toBe(true);
      }
    });

    it('[T1][F11] flushTieBreakMode high_card compares only compareKey[0] and elevates trump high card over Ace', () => {
      const aceLowKickers = expectFiveCardPlay(makeSuitedFive('spades', [14, 8, 6, 4, 3]), 2, {
        flushTieBreakMode: 'high_card',
      });
      const aceHighKickers = expectFiveCardPlay(makeSuitedFive('hearts', [14, 13, 12, 11, 9]), 2, {
        flushTieBreakMode: 'high_card',
      });
      const trumpHigh = expectFiveCardPlay(makeSuitedFive('clubs', [2, 8, 6, 4, 3]), 2, {
        flushTieBreakMode: 'high_card',
      });

      expect(aceLowKickers.compareKey).toEqual([11]);
      expect(aceHighKickers.compareKey).toEqual([11]);
      expect(trumpHigh.compareKey).toEqual([12]);
      expect(comparePlays(aceHighKickers, aceLowKickers, { flushTieBreakMode: 'high_card' })).toBe(0);
      expect(canBeat(aceHighKickers, aceLowKickers, { flushTieBreakMode: 'high_card' })).toBe(false);
      expect(canBeat(trumpHigh, aceHighKickers, { flushTieBreakMode: 'high_card' })).toBe(true);
    });

    it('[T2][F11] 5th-card kicker boundary wins under lexicographic yet ties under high_card', () => {
      const high5 = makeSuitedFive('spades', [14, 13, 9, 6, 4]);
      const low5 = makeSuitedFive('hearts', [14, 13, 9, 6, 3]);

      const lexA = expectFiveCardPlay(high5, 2, { flushTieBreakMode: 'lexicographic' });
      const lexB = expectFiveCardPlay(low5, 2, { flushTieBreakMode: 'lexicographic' });
      expect(comparePlays(lexA, lexB, { flushTieBreakMode: 'lexicographic' })).toBe(1);
      expect(canBeat(lexA, lexB, { flushTieBreakMode: 'lexicographic' })).toBe(true);

      const hcA = expectFiveCardPlay(high5, 2, { flushTieBreakMode: 'high_card' });
      const hcB = expectFiveCardPlay(low5, 2, { flushTieBreakMode: 'high_card' });
      expect(comparePlays(hcA, hcB, { flushTieBreakMode: 'high_card' })).toBe(0);
      expect(canBeat(hcA, hcB, { flushTieBreakMode: 'high_card' })).toBe(false);
    });

    it('[T2][F11] multi-deck triple-rank flush with 3 distinct ranks classifies as valid tier 2 flush', () => {
      const play = expectFiveCardPlay(
        [
          makeRegularCard('spades', 13, 0),
          makeRegularCard('spades', 13, 1),
          makeRegularCard('spades', 13, 2),
          makeRegularCard('spades', 9, 0),
          makeRegularCard('spades', 4, 0),
        ],
        2,
      );
      expect(play.category).toBe('flush');
      expect(play.categoryTier).toBe(2);
      expect(play.compareKey).toEqual([10, 10, 10, 6, 1]);
    });

    it('[T2][F11] multi-deck two-pair flush with 3 distinct ranks classifies as tier 2 flush and loses to weakest full_house', () => {
      const twoPairFlush = expectFiveCardPlay(
        [
          makeRegularCard('spades', 14, 0),
          makeRegularCard('spades', 14, 1),
          makeRegularCard('spades', 9, 0),
          makeRegularCard('spades', 9, 1),
          makeRegularCard('spades', 4, 0),
        ],
        2,
      );
      const weakestFh = expectFiveCardPlay(
        [
          makeRegularCard('spades', 3, 0),
          makeRegularCard('hearts', 3, 0),
          makeRegularCard('clubs', 3, 0),
          makeRegularCard('spades', 4, 1),
          makeRegularCard('hearts', 4, 0),
        ],
        2,
      );

      expect(twoPairFlush.category).toBe('flush');
      expect(twoPairFlush.categoryTier).toBe(2);
      expect(canBeat(weakestFh, twoPairFlush)).toBe(true);
      expect(canBeat(twoPairFlush, weakestFh)).toBe(false);
    });

    it('[T2][F11] comparator satisfies reflexivity, antisymmetry, and transitivity across 15 diverse 5-card plays spanning all 6 tiers', () => {
      const plays: readonly FiveCardPlay[] = [
        expectFiveCardPlay(makeOffsuitFive([14, 2, 3, 4, 5]), 2),
        expectFiveCardPlay(makeOffsuitFive([5, 6, 7, 8, 9]), 2),
        expectFiveCardPlay(makeOffsuitFive([10, 11, 12, 13, 14]), 2),
        expectFiveCardPlay(makeSuitedFive('spades', [9, 7, 5, 4, 3]), 2),
        expectFiveCardPlay(makeSuitedFive('hearts', [9, 7, 5, 4, 3]), 2),
        expectFiveCardPlay(makeSuitedFive('clubs', [14, 12, 9, 6, 3]), 2),
        expectFiveCardPlay(makeSuitedFive('diamonds', [2, 8, 6, 4, 3]), 2),
        expectFiveCardPlay(
          [
            makeRegularCard('spades', 3, 0),
            makeRegularCard('hearts', 3, 0),
            makeRegularCard('clubs', 3, 0),
            makeRegularCard('spades', 4, 0),
            makeRegularCard('hearts', 4, 0),
          ],
          2,
        ),
        expectFiveCardPlay(
          [
            makeRegularCard('spades', 14, 0),
            makeRegularCard('hearts', 14, 0),
            makeRegularCard('clubs', 14, 0),
            makeRegularCard('spades', 5, 0),
            makeRegularCard('hearts', 5, 0),
          ],
          2,
        ),
        expectFiveCardPlay(
          [
            makeRegularCard('spades', 4, 0),
            makeRegularCard('hearts', 4, 0),
            makeRegularCard('clubs', 4, 0),
            makeRegularCard('diamonds', 4, 0),
            makeRegularCard('spades', 5, 0),
          ],
          2,
        ),
        expectFiveCardPlay(
          [
            makeRegularCard('spades', 2, 0),
            makeRegularCard('hearts', 2, 0),
            makeRegularCard('clubs', 2, 0),
            makeRegularCard('diamonds', 2, 0),
            makeRegularCard('spades', 3, 0),
          ],
          2,
        ),
        expectFiveCardPlay(makeSuitedFive('spades', [14, 2, 3, 4, 5]), 2),
        expectFiveCardPlay(makeSuitedFive('hearts', [10, 11, 12, 13, 14]), 2),
        expectFiveCardPlay(
          [
            makeRegularCard('spades', 3, 0),
            makeRegularCard('hearts', 3, 0),
            makeRegularCard('clubs', 3, 0),
            makeRegularCard('diamonds', 3, 0),
            makeRegularCard('spades', 3, 1),
          ],
          2,
        ),
        expectFiveCardPlay(
          [
            makeJokerCard('big', 0),
            makeJokerCard('big', 1),
            makeJokerCard('big', 2),
            makeJokerCard('small', 0),
            makeJokerCard('small', 1),
          ],
          2,
        ),
      ];

      for (let i = 0; i < plays.length; i += 1) {
        const a = requireDefined(plays[i], 'a');
        expect(comparePlays(a, a)).toBe(0);
        for (let j = 0; j < plays.length; j += 1) {
          const b = requireDefined(plays[j], 'b');
          const ab = comparePlays(a, b);
          const ba = comparePlays(b, a);
          expect(ab).not.toBeNull();
          expect(ba).not.toBeNull();
          if (ab !== null && ba !== null) {
            expect(ab).toBe(ba === 0 ? 0 : -ba);
            for (let k = 0; k < plays.length; k += 1) {
              const c = requireDefined(plays[k], 'c');
              const bc = comparePlays(b, c);
              const ac = comparePlays(a, c);
              if (ab >= 0 && bc !== null && bc >= 0 && ac !== null) {
                expect(ac).toBeGreaterThanOrEqual(0);
                if (ab > 0 || bc > 0) {
                  expect(ac).toBe(1);
                }
              }
            }
          }
        }
      }
    });

    it('[T2][F11] runtime flushTieBreakMode override on comparePlays treats equal-high lexicographic flushes as tied under high_card', () => {
      const a = expectFiveCardPlay(makeSuitedFive('spades', [14, 13, 9, 6, 4]), 2, {
        flushTieBreakMode: 'lexicographic',
      });
      const b = expectFiveCardPlay(makeSuitedFive('hearts', [14, 10, 8, 5, 3]), 2, {
        flushTieBreakMode: 'lexicographic',
      });

      expect(comparePlays(a, b, { flushTieBreakMode: 'lexicographic' })).toBe(1);
      expect(comparePlays(a, b, { flushTieBreakMode: 'high_card' })).toBe(0);
      expect(canBeat(a, b, { flushTieBreakMode: 'high_card' })).toBe(false);
    });

    it('[T3][F11] flushTieBreakMode x wildcardRankMode interaction produces exact 4-cell comparison matrix on wildcard flush', () => {
      const wildCards: readonly Card[] = [
        makeRegularCard('spades', 14, 0),
        makeRegularCard('spades', 9, 0),
        makeRegularCard('spades', 5, 0),
        makeRegularCard('spades', 3, 0),
        makeJokerCard('small', 0),
      ];
      const targetCards = makeSuitedFive('hearts', [14, 13, 12, 8, 3]);

      const strongLex = expectFiveCardPlay(wildCards, 7, {
        wildcardRankMode: 'strongest',
        flushTieBreakMode: 'lexicographic',
      });
      const targetLex = expectFiveCardPlay(targetCards, 7, { flushTieBreakMode: 'lexicographic' });
      expect(comparePlays(strongLex, targetLex, { flushTieBreakMode: 'lexicographic' })).toBe(1);

      const strongHc = expectFiveCardPlay(wildCards, 7, {
        wildcardRankMode: 'strongest',
        flushTieBreakMode: 'high_card',
      });
      const targetHc = expectFiveCardPlay(targetCards, 7, { flushTieBreakMode: 'high_card' });
      expect(comparePlays(strongHc, targetHc, { flushTieBreakMode: 'high_card' })).toBe(1);

      const weakLex = expectFiveCardPlay(wildCards, 7, {
        wildcardRankMode: 'weakest',
        flushTieBreakMode: 'lexicographic',
      });
      expect(comparePlays(weakLex, targetLex, { flushTieBreakMode: 'lexicographic' })).toBe(-1);

      const weakHc = expectFiveCardPlay(wildCards, 7, {
        wildcardRankMode: 'weakest',
        flushTieBreakMode: 'high_card',
      });
      expect(comparePlays(weakHc, targetHc, { flushTieBreakMode: 'high_card' })).toBe(0);
    });
  });

  describe('F12: Legal Play & Hint Generator', () => {
    it('[T1][F12] findBeatingPlays discovers legal same-road beating plays across roads 1, 2, 3, and 5', () => {
      const hand: readonly Card[] = [
        makeRegularCard('spades', 10, 0),
        makeRegularCard('hearts', 10, 0),
        makeRegularCard('clubs', 10, 0),
        makeRegularCard('spades', 12, 0),
        makeRegularCard('hearts', 12, 0),
        makeRegularCard('clubs', 12, 0),
        makeRegularCard('spades', 14, 0),
      ];

      const targets: readonly EvaluatedPlay[] = [
        expectSinglePlay([makeRegularCard('diamonds', 9, 0)], 2),
        expectPairPlay([makeRegularCard('diamonds', 9, 0), makeRegularCard('clubs', 9, 0)], 2),
        expectTriplePlay(
          [
            makeRegularCard('diamonds', 9, 0),
            makeRegularCard('clubs', 9, 0),
            makeRegularCard('hearts', 9, 0),
          ],
          2,
        ),
        expectFiveCardPlay(makeOffsuitFive([5, 6, 7, 8, 9]), 2),
      ];

      for (const target of targets) {
        const beaters = findBeatingPlays(hand, target, 2);
        expect(beaters.length).toBeGreaterThan(0);
        for (const play of beaters) {
          expect(play.road).toBe(target.road);
          expect(canBeat(play, target)).toBe(true);
        }
      }
    });

    it('[T1][F12] findBeatingPlays conserves wildcards by preferring natural plays first and small_joker over big_joker', () => {
      const targetPair = expectPairPlay(
        [makeRegularCard('clubs', 8, 0), makeRegularCard('diamonds', 8, 0)],
        2,
      );
      const handWithNatural: readonly Card[] = [
        makeRegularCard('spades', 9, 0),
        makeRegularCard('spades', 13, 0),
        makeRegularCard('hearts', 13, 0),
        makeJokerCard('small', 0),
        makeJokerCard('big', 0),
      ];
      const beatersNatural = findBeatingPlays(handWithNatural, targetPair, 2);
      const firstNatural = requireDefined(beatersNatural[0], 'firstNatural');
      expect(countJokers(firstNatural.cards)).toBe(0);

      const handWildOnly: readonly Card[] = [
        makeRegularCard('spades', 10, 0),
        makeJokerCard('big', 0),
        makeJokerCard('small', 0),
      ];
      const beatersWild = findBeatingPlays(handWildOnly, targetPair, 2);
      const firstWild = requireDefined(beatersWild[0], 'firstWild');
      expect(countJokers(firstWild.cards)).toBe(1);
      expect(firstWild.cards.some((c) => c.kind === 'joker' && c.joker === 'small')).toBe(true);
      expect(firstWild.cards.some((c) => c.kind === 'joker' && c.joker === 'big')).toBe(false);
    });

    it('[T1][F12] enumerateLeadPlays enumerates roads 5/3/2/1 placing 0-joker plays first and longer roads before shorter', () => {
      const hand: readonly Card[] = [
        makeRegularCard('spades', 7, 0),
        makeRegularCard('hearts', 7, 0),
        makeRegularCard('clubs', 7, 0),
        makeRegularCard('spades', 11, 0),
        makeRegularCard('hearts', 11, 0),
        makeJokerCard('small', 0),
      ];
      const leads = enumerateLeadPlays(hand, 2);
      expect(leads.length).toBeGreaterThan(0);

      const roadsSeen = new Set(leads.map((play) => play.road));
      expect(roadsSeen.has(5)).toBe(true);
      expect(roadsSeen.has(3)).toBe(true);
      expect(roadsSeen.has(2)).toBe(true);
      expect(roadsSeen.has(1)).toBe(true);

      const first = requireDefined(leads[0], 'firstLead');
      expect(countJokers(first.cards)).toBe(0);
      expect(first.road).toBe(5);

      let sawWild = false;
      for (const play of leads) {
        const jokers = countJokers(play.cards);
        if (jokers > 0) {
          sawWild = true;
        } else {
          expect(sawWild).toBe(false);
        }
        expect(evaluatePlay(play.cards, 2).ok).toBe(true);
      }
    });

    it('[T1][F12] getHintPlays matches findBeatingPlays on non-null target and returns valid leads on null target', () => {
      const hand: readonly Card[] = [
        makeRegularCard('spades', 6, 0),
        makeRegularCard('hearts', 6, 0),
        makeRegularCard('clubs', 10, 0),
        makeRegularCard('diamonds', 10, 0),
        makeRegularCard('spades', 14, 0),
        makeRegularCard('hearts', 14, 0),
      ];
      const target = expectPairPlay(
        [makeRegularCard('spades', 8, 0), makeRegularCard('hearts', 8, 0)],
        2,
      );

      const hintsRespond = getHintPlays(hand, target, 2);
      const beaters = findBeatingPlays(hand, target, 2);
      expect(hintsRespond).toEqual(beaters);

      const hintsLead = getHintPlays(hand, null, 2);
      const leads = enumerateLeadPlays(hand, 2);
      expect(hintsLead.length).toBe(leads.length);
      for (const hint of hintsLead) {
        expect(evaluatePlay(hint.cards, 2).ok).toBe(true);
      }
    });

    it('[T2][F12] unbeatable and undersized boundaries return empty beating arrays', () => {
      const targetFive = expectFiveCardPlay(makeOffsuitFive([5, 6, 7, 8, 9]), 2);
      expect(findBeatingPlays([], targetFive, 2)).toEqual([]);
      expect(
        findBeatingPlays(
          [
            makeRegularCard('spades', 14, 0),
            makeRegularCard('hearts', 14, 0),
            makeRegularCard('clubs', 14, 0),
            makeRegularCard('diamonds', 14, 0),
          ],
          targetFive,
          2,
        ),
      ).toEqual([]);

      const richHand: readonly Card[] = [
        makeRegularCard('spades', 2, 0),
        makeRegularCard('hearts', 2, 0),
        makeRegularCard('clubs', 2, 0),
        makeRegularCard('diamonds', 2, 0),
        makeRegularCard('spades', 2, 1),
        makeJokerCard('small', 0),
        makeJokerCard('small', 1),
        makeJokerCard('big', 0),
        makeJokerCard('big', 1),
      ];

      expect(findBeatingPlays(richHand, expectSinglePlay([makeJokerCard('big', 2)], 2), 2)).toEqual(
        [],
      );
      expect(
        findBeatingPlays(
          richHand,
          expectPairPlay([makeJokerCard('big', 2), makeJokerCard('big', 1)], 2),
          2,
        ),
      ).toEqual([]);
      expect(
        findBeatingPlays(
          richHand,
          expectTriplePlay(
            [makeJokerCard('big', 0), makeJokerCard('big', 1), makeJokerCard('big', 2)],
            2,
          ),
          2,
        ),
      ).toEqual([]);
      expect(
        findBeatingPlays(
          richHand,
          expectFiveCardPlay(
            [
              makeJokerCard('big', 0),
              makeJokerCard('big', 1),
              makeJokerCard('big', 2),
              makeJokerCard('small', 0),
              makeJokerCard('small', 1),
            ],
            2,
          ),
          2,
        ),
      ).toEqual([]);
    });

    it('[T2][F12] one-shot finish promotion puts full-hand wildcard plays at index 0 of getHintPlays on lead', () => {
      const twoCard: readonly Card[] = [makeRegularCard('spades', 7, 0), makeJokerCard('small', 0)];
      const hint2 = getHintPlays(twoCard, null, 2);
      expect(requireDefined(hint2[0], 'hint2').cards.length).toBe(2);

      const threeCard: readonly Card[] = [
        makeRegularCard('spades', 9, 0),
        makeRegularCard('hearts', 9, 0),
        makeJokerCard('small', 0),
      ];
      const hint3 = getHintPlays(threeCard, null, 2);
      expect(requireDefined(hint3[0], 'hint3').cards.length).toBe(3);

      const fiveCard: readonly Card[] = [
        makeRegularCard('spades', 5, 0),
        makeRegularCard('spades', 6, 0),
        makeRegularCard('spades', 7, 0),
        makeRegularCard('spades', 8, 0),
        makeJokerCard('small', 0),
      ];
      const hint5 = getHintPlays(fiveCard, null, 2);
      expect(requireDefined(hint5[0], 'hint5').cards.length).toBe(5);
    });

    it('[T2][F12] wildcard-only beating discovery finds wildcard pair and straight_flush when no natural beater exists', () => {
      const pairQ = expectPairPlay(
        [makeRegularCard('clubs', 12, 0), makeRegularCard('diamonds', 12, 0)],
        2,
      );
      const handForPair: readonly Card[] = [
        makeRegularCard('spades', 13, 0),
        makeRegularCard('hearts', 4, 0),
        makeJokerCard('small', 0),
      ];
      const pairBeaters = findBeatingPlays(handForPair, pairQ, 2);
      expect(pairBeaters.length).toBe(1);
      const foundPair = requireDefined(pairBeaters[0], 'foundPair');
      expect(foundPair.road).toBe(2);
      expect(canBeat(foundPair, pairQ)).toBe(true);

      const aceBomb = expectFiveCardPlay(
        [
          makeRegularCard('spades', 14, 0),
          makeRegularCard('hearts', 14, 0),
          makeRegularCard('clubs', 14, 0),
          makeRegularCard('diamonds', 14, 0),
          makeRegularCard('spades', 3, 0),
        ],
        2,
      );
      const handForSf: readonly Card[] = [
        makeRegularCard('spades', 5, 0),
        makeRegularCard('spades', 6, 0),
        makeRegularCard('spades', 7, 0),
        makeRegularCard('spades', 8, 0),
        makeJokerCard('small', 0),
      ];
      const sfBeaters = findBeatingPlays(handForSf, aceBomb, 2);
      expect(sfBeaters.length).toBe(1);
      const foundSf = requireDefined(sfBeaters[0], 'foundSf');
      expect(foundSf.road === 5 ? foundSf.category : '').toBe('straight_flush');
      expect(canBeat(foundSf, aceBomb)).toBe(true);
    });

    it('[T2][F12] permutation invariance and duplicate-ID deduplication hold across legal play generators', () => {
      const baseHand: readonly Card[] = [
        makeRegularCard('spades', 7, 0),
        makeRegularCard('hearts', 7, 0),
        makeRegularCard('clubs', 11, 0),
        makeRegularCard('diamonds', 11, 0),
        makeRegularCard('spades', 14, 0),
        makeJokerCard('small', 0),
      ];
      const reversedHand = baseHand.slice().reverse();
      const dupHand: readonly Card[] = [...baseHand, requireDefined(baseHand[0], 'c0'), requireDefined(baseHand[5], 'c5')];
      const target = expectPairPlay(
        [makeRegularCard('spades', 6, 0), makeRegularCard('hearts', 6, 0)],
        2,
      );

      expect(enumerateLeadPlays(reversedHand, 2)).toEqual(enumerateLeadPlays(baseHand, 2));
      expect(findBeatingPlays(reversedHand, target, 2)).toEqual(findBeatingPlays(baseHand, target, 2));
      expect(getHintPlays(reversedHand, target, 2)).toEqual(getHintPlays(baseHand, target, 2));
      expect(enumerateLeadPlays(dupHand, 2)).toEqual(enumerateLeadPlays(baseHand, 2));
      expect(findBeatingPlays(dupHand, target, 2)).toEqual(findBeatingPlays(baseHand, target, 2));
    });

    it('[T2][F12] realistic 27-card dealt hands yield unique valid plays using only owned card IDs without duplicates', () => {
      const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
      const targetSingle = expectSinglePlay([makeRegularCard('clubs', 5, 0)], 2);

      for (const mode of modes) {
        const hand = requireDefined(dealHands(mode, 1212)[0], `${mode} seat0`);
        const ownedIds = new Set(hand.map((c) => c.id));

        const leads = enumerateLeadPlays(hand, 2);
        const leadKeys = new Set<string>();
        for (const play of leads) {
          const ids = play.cards.map((c) => c.id);
          expect(new Set(ids).size).toBe(ids.length);
          for (const id of ids) {
            expect(ownedIds.has(id)).toBe(true);
          }
          const key = ids.slice().sort().join('|');
          expect(leadKeys.has(key)).toBe(false);
          leadKeys.add(key);
        }

        const beaters = findBeatingPlays(hand, targetSingle, 2);
        for (const play of beaters) {
          expect(canBeat(play, targetSingle)).toBe(true);
          for (const card of play.cards) {
            expect(ownedIds.has(card.id)).toBe(true);
          }
        }
      }
    });

    it('[T3][F12] findBeatingPlays x flushTieBreakMode x wildcardRankMode produces 4 distinct outcomes on flush boundary', () => {
      const hand: readonly Card[] = [
        makeRegularCard('spades', 14, 0),
        makeRegularCard('spades', 12, 0),
        makeRegularCard('spades', 9, 0),
        makeRegularCard('spades', 6, 0),
        makeRegularCard('spades', 4, 0),
        makeJokerCard('small', 0),
      ];
      const targetCards = makeSuitedFive('hearts', [14, 12, 8, 5, 3]);

      const targetLex = expectFiveCardPlay(targetCards, 7, { flushTieBreakMode: 'lexicographic' });
      const targetHc = expectFiveCardPlay(targetCards, 7, { flushTieBreakMode: 'high_card' });

      const lexStrong = findBeatingPlays(hand, targetLex, 7, {
        flushTieBreakMode: 'lexicographic',
        wildcardRankMode: 'strongest',
      });
      expect(lexStrong.length).toBeGreaterThan(1);
      expect(countJokers(requireDefined(lexStrong[0], 'lexStrong0').cards)).toBe(0);
      expect(
        lexStrong.some((p) => p.road === 5 && p.compareKey[0] === 12 && countJokers(p.cards) === 1),
      ).toBe(true);

      const lexWeak = findBeatingPlays(hand, targetLex, 7, {
        flushTieBreakMode: 'lexicographic',
        wildcardRankMode: 'weakest',
      });
      expect(lexWeak.length).toBeGreaterThan(1);
      expect(countJokers(requireDefined(lexWeak[0], 'lexWeak0').cards)).toBe(0);
      expect(lexWeak.some((p) => p.road === 5 && p.compareKey[0] === 12)).toBe(false);
      expect(lexWeak.some((p) => p.road === 5 && p.compareKey[0] === 11 && countJokers(p.cards) === 1)).toBe(true);

      const hcStrong = findBeatingPlays(hand, targetHc, 7, {
        flushTieBreakMode: 'high_card',
        wildcardRankMode: 'strongest',
      });
      expect(hcStrong.length).toBeGreaterThan(0);
      for (const play of hcStrong) {
        expect(countJokers(play.cards)).toBe(1);
        expect(play.road === 5 ? play.compareKey[0] : -1).toBe(12);
      }

      const hcWeak = findBeatingPlays(hand, targetHc, 7, {
        flushTieBreakMode: 'high_card',
        wildcardRankMode: 'weakest',
      });
      expect(hcWeak).toEqual([]);
    });
  });
});
