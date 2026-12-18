import { err, ok, type Result } from '../shared';
import { cardEffectiveRank, effectiveRankPower, sortHand } from './rank';
import type {
  Card,
  CompareRuleOptions,
  EvalRuleOptions,
  EvaluatedPlay,
  FiveCardPlay,
  FlushTieBreakMode,
  JokerCard,
  PairPlay,
  PlayEvalErrorCode,
  RegularCard,
  RegularRank,
  SinglePlay,
  Suit,
  TriplePlay,
  WildSubstitution,
} from './types';
import { DEFAULT_RULE_OPTIONS } from './variants';

interface StraightWindow {
  readonly high: number;
  readonly ranks: readonly [RegularRank, RegularRank, RegularRank, RegularRank, RegularRank];
}

const STRAIGHT_WINDOWS: readonly StraightWindow[] = Object.freeze([
  { high: 14, ranks: [10, 11, 12, 13, 14] },
  { high: 13, ranks: [9, 10, 11, 12, 13] },
  { high: 12, ranks: [8, 9, 10, 11, 12] },
  { high: 11, ranks: [7, 8, 9, 10, 11] },
  { high: 10, ranks: [6, 7, 8, 9, 10] },
  { high: 9, ranks: [5, 6, 7, 8, 9] },
  { high: 8, ranks: [4, 5, 6, 7, 8] },
  { high: 7, ranks: [3, 4, 5, 6, 7] },
  { high: 6, ranks: [2, 3, 4, 5, 6] },
  { high: 5, ranks: [14, 2, 3, 4, 5] },
]);

interface PartitionedCards {
  readonly regulars: readonly RegularCard[];
  readonly smallJokers: readonly JokerCard[];
  readonly sortedJokers: readonly JokerCard[];
  readonly sortedBigJokers: readonly JokerCard[];
}

function isLegalRoadLength(length: number): boolean {
  return length === 1 || length === 2 || length === 3 || length === 5;
}

function hasDuplicateCardId(cards: readonly Card[]): boolean {
  for (let i = 0; i < cards.length; i += 1) {
    const left = cards[i];
    if (left === undefined) continue;
    for (let j = i + 1; j < cards.length; j += 1) {
      const right = cards[j];
      if (right !== undefined && left.id === right.id) {
        return true;
      }
    }
  }
  return false;
}

function lowestRegularRank(trumpRank: RegularRank): RegularRank {
  return trumpRank === 2 ? 3 : 2;
}

function sortJokersDeterministically(
  jokers: readonly JokerCard[],
  trumpRank: RegularRank,
): readonly JokerCard[] {
  if (jokers.length <= 1) {
    return [...jokers];
  }
  return sortHand(jokers, trumpRank, 'rank').filter(
    (card): card is JokerCard => card.kind === 'joker',
  );
}

function partitionCards(cards: readonly Card[], trumpRank: RegularRank): PartitionedCards {
  const regulars: RegularCard[] = [];
  const smallJokers: JokerCard[] = [];
  const bigJokers: JokerCard[] = [];

  for (const card of cards) {
    if (card.kind === 'regular') {
      regulars.push(card);
    } else if (card.joker === 'small') {
      smallJokers.push(card);
    } else {
      bigJokers.push(card);
    }
  }

  return {
    regulars,
    smallJokers,
    sortedJokers: sortJokersDeterministically([...smallJokers, ...bigJokers], trumpRank),
    sortedBigJokers: sortJokersDeterministically(bigJokers, trumpRank),
  };
}

function makeRegularSubstitution(
  joker: JokerCard,
  asRank: RegularRank,
  asSuit?: Suit,
): WildSubstitution {
  if (asSuit !== undefined) {
    return {
      cardId: joker.id,
      asKind: 'regular',
      asRank,
      asSuit,
    };
  }
  return {
    cardId: joker.id,
    asKind: 'regular',
    asRank,
  };
}

function makeSmallJokerSubstitution(joker: JokerCard): WildSubstitution {
  return {
    cardId: joker.id,
    asKind: 'small_joker',
    asRank: 'small_joker',
  };
}

function evaluateSingle(card: Card, trumpRank: RegularRank): SinglePlay {
  const effectiveRank = cardEffectiveRank(card);
  return {
    road: 1,
    cards: [card],
    effectiveRank,
    power: effectiveRankPower(effectiveRank, trumpRank),
    substitutions: [],
  };
}

function evaluatePairOrTriple(
  cards: readonly Card[],
  road: 2 | 3,
  trumpRank: RegularRank,
): PairPlay | TriplePlay | null {
  const { regulars, smallJokers, sortedJokers, sortedBigJokers } = partitionCards(cards, trumpRank);

  if (regulars.length > 0) {
    const firstRegular = regulars[0];
    if (firstRegular === undefined) {
      return null;
    }
    const targetRank = firstRegular.rank;
    for (let i = 1; i < regulars.length; i += 1) {
      const regular = regulars[i];
      if (regular === undefined || regular.rank !== targetRank) {
        return null;
      }
    }

    return {
      road,
      cards: [...cards],
      effectiveRank: targetRank,
      power: effectiveRankPower(targetRank, trumpRank),
      substitutions: sortedJokers.map((joker) => makeRegularSubstitution(joker, targetRank)),
    };
  }

  if (smallJokers.length === 0) {
    return {
      road,
      cards: [...cards],
      effectiveRank: 'big_joker',
      power: effectiveRankPower('big_joker', trumpRank),
      substitutions: [],
    };
  }

  return {
    road,
    cards: [...cards],
    effectiveRank: 'small_joker',
    power: effectiveRankPower('small_joker', trumpRank),
    substitutions: sortedBigJokers.map(makeSmallJokerSubstitution),
  };
}

function buildStraightSubstitutions(
  sortedJokers: readonly JokerCard[],
  window: StraightWindow,
  presentRanks: ReadonlyMap<RegularRank, number>,
  suit?: Suit,
): readonly WildSubstitution[] {
  const missingRanks = window.ranks.filter((rank) => !presentRanks.has(rank));
  const substitutions: WildSubstitution[] = [];
  for (let i = 0; i < sortedJokers.length; i += 1) {
    const joker = sortedJokers[i];
    const missingRank = missingRanks[i];
    if (joker !== undefined && missingRank !== undefined) {
      substitutions.push(makeRegularSubstitution(joker, missingRank, suit));
    }
  }
  return substitutions;
}

function buildFlushPlay(
  cards: readonly Card[],
  regulars: readonly RegularCard[],
  sortedJokers: readonly JokerCard[],
  flushSuit: Suit,
  wildFillRank: RegularRank | null,
  trumpRank: RegularRank,
  flushTieBreakMode: FlushTieBreakMode,
): FiveCardPlay {
  const powers = regulars.map((regular) => effectiveRankPower(regular.rank, trumpRank));
  if (wildFillRank !== null) {
    const wildPower = effectiveRankPower(wildFillRank, trumpRank);
    for (let i = 0; i < sortedJokers.length; i += 1) {
      powers.push(wildPower);
    }
  }
  powers.sort((a, b) => b - a);

  const compareKey = flushTieBreakMode === 'high_card' ? powers.slice(0, 1) : powers;
  const substitutions =
    wildFillRank === null
      ? []
      : sortedJokers.map((joker) => makeRegularSubstitution(joker, wildFillRank, flushSuit));

  return {
    road: 5,
    category: 'flush',
    categoryTier: 2,
    compareKey,
    cards: [...cards],
    substitutions,
  };
}

function evaluateFiveCardInterpretations(
  cards: readonly Card[],
  trumpRank: RegularRank,
  flushTieBreakMode: FlushTieBreakMode,
): readonly FiveCardPlay[] {
  const { regulars, smallJokers, sortedJokers, sortedBigJokers } = partitionCards(cards, trumpRank);

  if (regulars.length === 0) {
    if (smallJokers.length === 0) {
      return [
        {
          road: 5,
          category: 'five_of_a_kind',
          categoryTier: 6,
          compareKey: [effectiveRankPower('big_joker', trumpRank)],
          cards: [...cards],
          substitutions: [],
        },
      ];
    }

    return [
      {
        road: 5,
        category: 'five_of_a_kind',
        categoryTier: 6,
        compareKey: [effectiveRankPower('small_joker', trumpRank)],
        cards: [...cards],
        substitutions: sortedBigJokers.map(makeSmallJokerSubstitution),
      },
    ];
  }

  const firstRegular = regulars[0];
  if (firstRegular === undefined) {
    return [];
  }

  let commonSuit: Suit | null = firstRegular.suit;
  const rankCounts = new Map<RegularRank, number>();
  for (const regular of regulars) {
    if (commonSuit !== null && regular.suit !== commonSuit) {
      commonSuit = null;
    }
    rankCounts.set(regular.rank, (rankCounts.get(regular.rank) ?? 0) + 1);
  }

  const rankEntries = [...rankCounts.entries()];
  const hasUniqueRegularRanks = rankCounts.size === regulars.length;
  const results: FiveCardPlay[] = [];

  if (rankEntries.length === 1) {
    const onlyEntry = rankEntries[0];
    if (onlyEntry !== undefined) {
      const [rank] = onlyEntry;
      results.push({
        road: 5,
        category: 'five_of_a_kind',
        categoryTier: 6,
        compareKey: [effectiveRankPower(rank, trumpRank)],
        cards: [...cards],
        substitutions: sortedJokers.map((joker) => makeRegularSubstitution(joker, rank)),
      });
    }
  }

  if (commonSuit !== null && hasUniqueRegularRanks) {
    for (const window of STRAIGHT_WINDOWS) {
      if (regulars.every((regular) => window.ranks.includes(regular.rank))) {
        results.push({
          road: 5,
          category: 'straight_flush',
          categoryTier: 5,
          compareKey: [window.high],
          cards: [...cards],
          substitutions: buildStraightSubstitutions(sortedJokers, window, rankCounts, commonSuit),
        });
      }
    }
  }

  if (rankEntries.length === 2) {
    const entryA = rankEntries[0];
    const entryB = rankEntries[1];
    if (entryA !== undefined && entryB !== undefined) {
      const [rankA, countA] = entryA;
      const [rankB, countB] = entryB;

      const quadRanks: RegularRank[] = [];
      if (countB === 1) quadRanks.push(rankA);
      if (countA === 1) quadRanks.push(rankB);
      quadRanks.sort((a, b) => effectiveRankPower(b, trumpRank) - effectiveRankPower(a, trumpRank));

      for (const quadRank of quadRanks) {
        results.push({
          road: 5,
          category: 'four_plus_one',
          categoryTier: 4,
          compareKey: [effectiveRankPower(quadRank, trumpRank)],
          cards: [...cards],
          substitutions: sortedJokers.map((joker) => makeRegularSubstitution(joker, quadRank)),
        });
      }

      const fullHouseCandidates: {
        readonly tripleRank: RegularRank;
        readonly pairRank: RegularRank;
        readonly tripleWildCount: number;
      }[] = [];
      if (countA <= 3 && countB <= 2) {
        fullHouseCandidates.push({
          tripleRank: rankA,
          pairRank: rankB,
          tripleWildCount: 3 - countA,
        });
      }
      if (countB <= 3 && countA <= 2) {
        fullHouseCandidates.push({
          tripleRank: rankB,
          pairRank: rankA,
          tripleWildCount: 3 - countB,
        });
      }
      fullHouseCandidates.sort(
        (a, b) => effectiveRankPower(b.tripleRank, trumpRank) - effectiveRankPower(a.tripleRank, trumpRank),
      );

      for (const candidate of fullHouseCandidates) {
        const substitutions: WildSubstitution[] = [];
        for (let i = 0; i < sortedJokers.length; i += 1) {
          const joker = sortedJokers[i];
          if (joker === undefined) continue;
          const assignedRank =
            i < candidate.tripleWildCount ? candidate.tripleRank : candidate.pairRank;
          substitutions.push(makeRegularSubstitution(joker, assignedRank));
        }
        results.push({
          road: 5,
          category: 'full_house',
          categoryTier: 3,
          compareKey: [effectiveRankPower(candidate.tripleRank, trumpRank)],
          cards: [...cards],
          substitutions,
        });
      }
    }
  }

  if (commonSuit !== null) {
    if (sortedJokers.length === 0) {
      results.push(
        buildFlushPlay(cards, regulars, sortedJokers, commonSuit, null, trumpRank, flushTieBreakMode),
      );
    } else {
      results.push(
        buildFlushPlay(
          cards,
          regulars,
          sortedJokers,
          commonSuit,
          trumpRank,
          trumpRank,
          flushTieBreakMode,
        ),
      );
      results.push(
        buildFlushPlay(
          cards,
          regulars,
          sortedJokers,
          commonSuit,
          lowestRegularRank(trumpRank),
          trumpRank,
          flushTieBreakMode,
        ),
      );
    }
  }

  if (commonSuit === null && hasUniqueRegularRanks) {
    for (const window of STRAIGHT_WINDOWS) {
      if (regulars.every((regular) => window.ranks.includes(regular.rank))) {
        results.push({
          road: 5,
          category: 'straight',
          categoryTier: 1,
          compareKey: [window.high],
          cards: [...cards],
          substitutions: buildStraightSubstitutions(sortedJokers, window, rankCounts),
        });
      }
    }
  }

  return results;
}

function compareNumbers(a: number, b: number): -1 | 0 | 1 {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function compareOptionalNumbers(a: number | undefined, b: number | undefined): -1 | 0 | 1 {
  if (a === undefined && b === undefined) return 0;
  if (a === undefined) return -1;
  if (b === undefined) return 1;
  return compareNumbers(a, b);
}

export function evaluateAllInterpretations(
  cards: readonly Card[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): readonly EvaluatedPlay[] {
  if (!isLegalRoadLength(cards.length) || hasDuplicateCardId(cards)) {
    return [];
  }

  if (cards.length === 1) {
    const first = cards[0];
    return first === undefined ? [] : [evaluateSingle(first, trumpRank)];
  }

  if (cards.length === 2 || cards.length === 3) {
    const play = evaluatePairOrTriple(cards, cards.length, trumpRank);
    return play === null ? [] : [play];
  }

  const flushTieBreakMode = options?.flushTieBreakMode ?? DEFAULT_RULE_OPTIONS.flushTieBreakMode;
  return evaluateFiveCardInterpretations(cards, trumpRank, flushTieBreakMode);
}

export function evaluatePlay(
  cards: readonly Card[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): Result<EvaluatedPlay, PlayEvalErrorCode> {
  if (!isLegalRoadLength(cards.length)) {
    return err('INVALID_CARD_COUNT');
  }

  if (hasDuplicateCardId(cards)) {
    return err('DUPLICATE_CARD_ID');
  }

  const interpretations = evaluateAllInterpretations(cards, trumpRank, options);
  const best = interpretations[0];
  if (best === undefined) {
    return err('INVALID_PATTERN');
  }

  if (best.road !== 5) {
    return ok(best);
  }

  const wildcardRankMode = options?.wildcardRankMode ?? DEFAULT_RULE_OPTIONS.wildcardRankMode;
  if (wildcardRankMode === 'strongest') {
    return ok(best);
  }

  let selected: FiveCardPlay = best;
  for (const candidate of interpretations) {
    if (candidate.road === 5 && candidate.categoryTier === best.categoryTier) {
      selected = candidate;
    } else {
      break;
    }
  }
  return ok(selected);
}

export function comparePlays(
  a: EvaluatedPlay,
  b: EvaluatedPlay,
  options?: Partial<CompareRuleOptions>,
): -1 | 0 | 1 | null {
  if (a.road !== b.road) {
    return null;
  }

  if (a.road === 5 && b.road === 5) {
    if (a.categoryTier !== b.categoryTier) {
      return compareNumbers(a.categoryTier, b.categoryTier);
    }

    const flushTieBreakMode = options?.flushTieBreakMode ?? DEFAULT_RULE_OPTIONS.flushTieBreakMode;
    if (flushTieBreakMode === 'high_card' && a.category === 'flush' && b.category === 'flush') {
      return compareOptionalNumbers(a.compareKey[0], b.compareKey[0]);
    }

    const maxLength = Math.max(a.compareKey.length, b.compareKey.length);
    for (let i = 0; i < maxLength; i += 1) {
      const diff = compareOptionalNumbers(a.compareKey[i], b.compareKey[i]);
      if (diff !== 0) {
        return diff;
      }
    }
    return 0;
  }

  if (a.road !== 5 && b.road !== 5) {
    return compareNumbers(a.power, b.power);
  }

  return null;
}

export function canBeat(
  candidate: EvaluatedPlay,
  target: EvaluatedPlay,
  options?: Partial<CompareRuleOptions>,
): boolean {
  return comparePlays(candidate, target, options) === 1;
}
