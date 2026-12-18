import {
  REGULAR_RANKS,
  SUITS,
  cardEffectiveRank,
  effectiveRankPower,
  evaluatePlay,
  sortHand,
  type Card,
  type EvalRuleOptions,
  type EvaluatedPlay,
  type JokerCard,
  type RegularCard,
  type RegularRank,
  type RoadLength,
  type Suit,
} from '../engine';

export interface HandGroup {
  readonly road: RoadLength;
  readonly play: EvaluatedPlay;
  readonly isBomb: boolean;
  readonly usesWildcard: boolean;
}

export interface RoadGroupCounts {
  readonly 1: number;
  readonly 2: number;
  readonly 3: number;
  readonly 5: number;
}

export interface HandAnalysis {
  readonly cardCount: number;
  readonly turnsToEmpty: number;
  readonly groups: readonly HandGroup[];
  readonly roadCounts: RoadGroupCounts;
  readonly controlPower: number;
  readonly bombCount: number;
  readonly jokerCount: number;
  readonly bigJokerCount: number;
  readonly smallJokerCount: number;
  readonly trumpCardCount: number;
  readonly highCardCount: number;
  readonly looseLowSingleCount: number;
  readonly handScore: number;
}

interface PendingQuad {
  readonly rank: RegularRank;
  readonly power: number;
  readonly cards: readonly RegularCard[];
}

interface MutableSuitCounts {
  spades: number;
  hearts: number;
  clubs: number;
  diamonds: number;
}

interface WorkingBuckets {
  readonly byRank: Map<RegularRank, RegularCard[]>;
  readonly suitCounts: MutableSuitCounts;
  readonly smallJokers: JokerCard[];
  readonly bigJokers: JokerCard[];
  readonly groups: HandGroup[];
}

export const STRAIGHT_WINDOWS: readonly (readonly [
  RegularRank,
  RegularRank,
  RegularRank,
  RegularRank,
  RegularRank,
])[] = [
  [10, 11, 12, 13, 14],
  [9, 10, 11, 12, 13],
  [8, 9, 10, 11, 12],
  [7, 8, 9, 10, 11],
  [6, 7, 8, 9, 10],
  [5, 6, 7, 8, 9],
  [4, 5, 6, 7, 8],
  [3, 4, 5, 6, 7],
  [2, 3, 4, 5, 6],
  [14, 2, 3, 4, 5],
];

const EMPTY_ROAD_COUNTS: RoadGroupCounts = { 1: 0, 2: 0, 3: 0, 5: 0 };

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function toHandGroup(play: EvaluatedPlay): HandGroup {
  const isBomb = play.road === 5 && play.categoryTier >= 4;
  const usesWildcard = play.substitutions.length > 0;
  return {
    road: play.road,
    play,
    isBomb,
    usesWildcard,
  };
}

function deduplicateAndSort(hand: readonly Card[], trumpRank: RegularRank): readonly Card[] {
  const seen = new Set<string>();
  const unique: Card[] = [];
  for (const card of hand) {
    if (!seen.has(card.id)) {
      seen.add(card.id);
      unique.push(card);
    }
  }
  return sortHand(unique, trumpRank, 'rank');
}

const ORDERED_RANKS_BY_TRUMP: ReadonlyMap<RegularRank, readonly RegularRank[]> = new Map(
  REGULAR_RANKS.map((trump) => [
    trump,
    [...REGULAR_RANKS].sort(
      (a, b) => effectiveRankPower(a, trump) - effectiveRankPower(b, trump),
    ),
  ]),
);

function ranksByPowerAsc(trumpRank: RegularRank): readonly RegularRank[] {
  return ORDERED_RANKS_BY_TRUMP.get(trumpRank) ?? REGULAR_RANKS;
}

function createWorkingBuckets(cards: readonly Card[]): WorkingBuckets {
  const byRank = new Map<RegularRank, RegularCard[]>();
  const suitCounts: MutableSuitCounts = {
    spades: 0,
    hearts: 0,
    clubs: 0,
    diamonds: 0,
  };
  const smallJokers: JokerCard[] = [];
  const bigJokers: JokerCard[] = [];

  for (const card of cards) {
    if (card.kind === 'regular') {
      const bucket = byRank.get(card.rank);
      if (bucket !== undefined) {
        bucket.push(card);
      } else {
        byRank.set(card.rank, [card]);
      }
      suitCounts[card.suit] += 1;
    } else if (card.joker === 'small') {
      smallJokers.push(card);
    } else {
      bigJokers.push(card);
    }
  }

  return {
    byRank,
    suitCounts,
    smallJokers,
    bigJokers,
    groups: [],
  };
}

function removeCardsFromBuckets(buckets: WorkingBuckets, picked: readonly Card[]): void {
  for (const card of picked) {
    if (card.kind === 'regular') {
      const bucket = buckets.byRank.get(card.rank);
      if (bucket !== undefined) {
        const idx = bucket.findIndex((item) => item.id === card.id);
        if (idx >= 0) {
          bucket.splice(idx, 1);
          buckets.suitCounts[card.suit] -= 1;
        }
        if (bucket.length === 0) {
          buckets.byRank.delete(card.rank);
        }
      }
    } else if (card.joker === 'small') {
      const idx = buckets.smallJokers.findIndex((item) => item.id === card.id);
      if (idx >= 0) {
        buckets.smallJokers.splice(idx, 1);
      }
    } else {
      const idx = buckets.bigJokers.findIndex((item) => item.id === card.id);
      if (idx >= 0) {
        buckets.bigJokers.splice(idx, 1);
      }
    }
  }
}

function restoreRegularCards(buckets: WorkingBuckets, cards: readonly RegularCard[]): void {
  for (const card of cards) {
    const bucket = buckets.byRank.get(card.rank);
    if (bucket !== undefined) {
      bucket.push(card);
    } else {
      buckets.byRank.set(card.rank, [card]);
    }
    buckets.suitCounts[card.suit] += 1;
  }
}

function tryCommitGroup(
  buckets: WorkingBuckets,
  picked: readonly Card[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): boolean {
  const result = evaluatePlay(picked, trumpRank, options);
  if (!result.ok) {
    return false;
  }
  removeCardsFromBuckets(buckets, picked);
  buckets.groups.push(toHandGroup(result.value));
  return true;
}

function selectSuitPreservingCards(
  bucket: readonly RegularCard[],
  count: number,
  suitCounts: MutableSuitCounts,
): readonly RegularCard[] {
  const ordered = [...bucket].sort((a, b) => {
    const suitCountDiff = suitCounts[a.suit] - suitCounts[b.suit];
    if (suitCountDiff !== 0) return suitCountDiff;
    return compareStrings(a.id, b.id);
  });
  return ordered.slice(0, count);
}

function findSuitedCardForRank(
  buckets: WorkingBuckets,
  rank: RegularRank,
  suit: Suit,
): RegularCard | undefined {
  const bucket = buckets.byRank.get(rank);
  if (bucket === undefined) {
    return undefined;
  }
  return bucket.find((card) => card.suit === suit);
}

function extractNaturalFiveOfAKind(
  buckets: WorkingBuckets,
  orderedRanks: readonly RegularRank[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): void {
  for (const rank of orderedRanks) {
    let bucket = buckets.byRank.get(rank);
    while (bucket !== undefined && bucket.length >= 5) {
      const picked = selectSuitPreservingCards(bucket, 5, buckets.suitCounts);
      if (!tryCommitGroup(buckets, picked, trumpRank, options)) {
        break;
      }
      bucket = buckets.byRank.get(rank);
    }
  }
}

function extractNaturalStraightFlushes(
  buckets: WorkingBuckets,
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): void {
  for (const suit of SUITS) {
    if (buckets.suitCounts[suit] < 5) {
      continue;
    }
    for (const straightWindow of STRAIGHT_WINDOWS) {
      while (buckets.suitCounts[suit] >= 5) {
        const picked: RegularCard[] = [];
        for (const rank of straightWindow) {
          const found = findSuitedCardForRank(buckets, rank, suit);
          if (found === undefined) {
            break;
          }
          picked.push(found);
        }
        if (picked.length !== 5) {
          break;
        }
        if (!tryCommitGroup(buckets, picked, trumpRank, options)) {
          break;
        }
      }
    }
  }
}

function reserveNaturalQuads(
  buckets: WorkingBuckets,
  trumpRank: RegularRank,
): PendingQuad[] {
  const pending: PendingQuad[] = [];
  for (const rank of REGULAR_RANKS) {
    const bucket = buckets.byRank.get(rank);
    if (bucket !== undefined && bucket.length === 4) {
      const cards = [...bucket];
      removeCardsFromBuckets(buckets, cards);
      pending.push({
        rank,
        power: effectiveRankPower(rank, trumpRank),
        cards,
      });
    }
  }
  pending.sort((a, b) => b.power - a.power);
  return pending;
}

function scoreTurnReducingFiveCardCandidate(
  picked: readonly RegularCard[],
  buckets: WorkingBuckets,
  trumpRank: RegularRank,
  isFlushCandidate: boolean,
): number {
  const pickedCounts = new Map<RegularRank, number>();
  for (const card of picked) {
    pickedCounts.set(card.rank, (pickedCounts.get(card.rank) ?? 0) + 1);
  }

  const pickedIds = isFlushCandidate ? new Set(picked.map((card) => card.id)) : null;
  const flushSuit = isFlushCandidate ? picked[0]?.suit : undefined;

  let emptiedBuckets = 0;
  let brokenPenalty = 0;
  for (const [rank, usedCount] of pickedCounts) {
    const bucket = buckets.byRank.get(rank);
    const totalCount = bucket?.length ?? 0;
    if (totalCount === usedCount) {
      emptiedBuckets += 1;
    } else {
      const power = effectiveRankPower(rank, trumpRank);
      if (totalCount === 2) {
        let companionFlushPair = false;
        if (pickedIds !== null && flushSuit !== undefined && bucket !== undefined) {
          for (const card of bucket) {
            if (
              !pickedIds.has(card.id) &&
              card.suit !== flushSuit &&
              buckets.suitCounts[card.suit] >= 5
            ) {
              companionFlushPair = true;
              break;
            }
          }
        }
        if (companionFlushPair) {
          brokenPenalty += power >= 10 ? 3 : 2;
        } else {
          brokenPenalty += power >= 10 ? 9 : 6;
        }
      } else if (totalCount === 3) {
        if (usedCount >= 2) {
          brokenPenalty += power >= 10 ? 11.5 : 8.5;
        } else {
          brokenPenalty += power >= 10 ? 10.5 : 7;
        }
      } else {
        brokenPenalty += 12;
      }
    }
  }

  const netTurnsSaved = emptiedBuckets - 1;
  if (netTurnsSaved < 1) {
    return -1;
  }

  const tierBonus = isFlushCandidate ? 1.5 : 0;
  return netTurnsSaved * 10 - brokenPenalty + tierBonus;
}

function buildBestFlushForSuit(
  buckets: WorkingBuckets,
  suit: Suit,
  trumpRank: RegularRank,
): readonly RegularCard[] | null {
  if (buckets.suitCounts[suit] < 5) {
    return null;
  }

  const suitedCards: RegularCard[] = [];
  for (const bucket of buckets.byRank.values()) {
    for (const card of bucket) {
      if (card.suit === suit) {
        suitedCards.push(card);
      }
    }
  }
  if (suitedCards.length < 5) {
    return null;
  }

  suitedCards.sort((a, b) => {
    const bucketDiff = (buckets.byRank.get(a.rank)?.length ?? 0) - (buckets.byRank.get(b.rank)?.length ?? 0);
    if (bucketDiff !== 0) return bucketDiff;
    const powerDiff = effectiveRankPower(a.rank, trumpRank) - effectiveRankPower(b.rank, trumpRank);
    if (powerDiff !== 0) return powerDiff;
    return compareStrings(a.id, b.id);
  });

  const picked: RegularCard[] = [];
  const usedRankCount = new Map<RegularRank, number>();

  for (const card of suitedCards) {
    if (picked.length === 5) break;
    if ((usedRankCount.get(card.rank) ?? 0) === 0) {
      picked.push(card);
      usedRankCount.set(card.rank, 1);
    }
  }

  if (picked.length < 5) {
    for (const card of suitedCards) {
      if (picked.length === 5) break;
      const alreadyPicked = picked.some((item) => item.id === card.id);
      if (alreadyPicked) continue;
      const rankUsed = usedRankCount.get(card.rank) ?? 0;
      if (rankUsed < 2) {
        picked.push(card);
        usedRankCount.set(card.rank, rankUsed + 1);
      }
    }
  }

  if (picked.length !== 5 || usedRankCount.size < 3) {
    return null;
  }
  return picked;
}

function buildMixedStraightForWindow(
  buckets: WorkingBuckets,
  straightWindow: readonly [RegularRank, RegularRank, RegularRank, RegularRank, RegularRank],
): readonly RegularCard[] | null {
  const picked: RegularCard[] = [];
  for (const rank of straightWindow) {
    const bucket = buckets.byRank.get(rank);
    if (bucket === undefined || bucket.length === 0) {
      return null;
    }
    const chosen = selectSuitPreservingCards(bucket, 1, buckets.suitCounts)[0];
    if (chosen === undefined) {
      return null;
    }
    picked.push(chosen);
  }

  const firstSuit = picked[0]?.suit;
  const allSameSuit = firstSuit !== undefined && picked.every((card) => card.suit === firstSuit);
  if (allSameSuit) {
    for (let i = 0; i < picked.length; i += 1) {
      const current = picked[i];
      if (current === undefined) continue;
      const bucket = buckets.byRank.get(current.rank);
      const alternate = bucket?.find((card) => card.suit !== firstSuit);
      if (alternate !== undefined) {
        picked[i] = alternate;
        return picked;
      }
    }
    return null;
  }

  return picked;
}

function extractNaturalFlushesAndStraights(
  buckets: WorkingBuckets,
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): void {
  for (let iteration = 0; iteration < 5; iteration += 1) {
    let bestScore = 0;
    let bestPlay: EvaluatedPlay | null = null;
    let bestCards: readonly RegularCard[] | null = null;

    for (const suit of SUITS) {
      const candidate = buildBestFlushForSuit(buckets, suit, trumpRank);
      if (candidate === null) continue;
      const prelimScore = scoreTurnReducingFiveCardCandidate(candidate, buckets, trumpRank, true);
      if (prelimScore <= bestScore) continue;
      const evaluated = evaluatePlay(candidate, trumpRank, options);
      if (!evaluated.ok || evaluated.value.road !== 5) continue;
      const bonus = evaluated.value.category === 'straight_flush' ? 8 : 0;
      const score = prelimScore + bonus;
      if (score > bestScore) {
        bestScore = score;
        bestPlay = evaluated.value;
        bestCards = candidate;
      }
    }

    for (const straightWindow of STRAIGHT_WINDOWS) {
      const candidate = buildMixedStraightForWindow(buckets, straightWindow);
      if (candidate === null) continue;
      const prelimScore = scoreTurnReducingFiveCardCandidate(candidate, buckets, trumpRank, false);
      if (prelimScore <= bestScore) continue;
      const evaluated = evaluatePlay(candidate, trumpRank, options);
      if (!evaluated.ok || evaluated.value.road !== 5) continue;
      if (prelimScore > bestScore) {
        bestScore = prelimScore;
        bestPlay = evaluated.value;
        bestCards = candidate;
      }
    }

    if (bestPlay === null || bestCards === null) {
      break;
    }

    removeCardsFromBuckets(buckets, bestCards);
    buckets.groups.push(toHandGroup(bestPlay));
  }
}

function extractNaturalFullHouses(
  buckets: WorkingBuckets,
  orderedRanks: readonly RegularRank[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): void {
  const triples: RegularRank[] = [];
  const pairs: RegularRank[] = [];
  for (const rank of orderedRanks) {
    const count = buckets.byRank.get(rank)?.length ?? 0;
    if (count === 3) {
      triples.push(rank);
    } else if (count === 2) {
      pairs.push(rank);
    }
  }

  let pairIdx = 0;
  for (const tripleRank of triples) {
    while (pairIdx < pairs.length) {
      const pairRank = pairs[pairIdx];
      if (pairRank === undefined) break;
      const tripleBucket = buckets.byRank.get(tripleRank);
      const pairBucket = buckets.byRank.get(pairRank);
      if (
        tripleBucket === undefined ||
        tripleBucket.length !== 3 ||
        pairBucket === undefined ||
        pairBucket.length !== 2
      ) {
        pairIdx += 1;
        continue;
      }
      const triplePower = effectiveRankPower(tripleRank, trumpRank);
      const pairPower = effectiveRankPower(pairRank, trumpRank);
      if (pairPower > 10 && triplePower < 10) {
        break;
      }
      const combined: readonly Card[] = [...tripleBucket, ...pairBucket];
      if (tryCommitGroup(buckets, combined, trumpRank, options)) {
        pairIdx += 1;
      }
      break;
    }
  }
}

function extractWildcardCompletions(
  buckets: WorkingBuckets,
  orderedRanks: readonly RegularRank[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): void {
  while (buckets.smallJokers.length + buckets.bigJokers.length >= 1) {
    const usingSmall = buckets.smallJokers.length > 0;
    const wild = usingSmall ? buckets.smallJokers[0] : buckets.bigJokers[0];
    if (wild === undefined) break;
    const minEmptied = usingSmall ? 1 : 2;
    let committed = false;

    for (const suit of SUITS) {
      if (buckets.suitCounts[suit] < 4) continue;
      for (const straightWindow of STRAIGHT_WINDOWS) {
        const matched: RegularCard[] = [];
        let emptied = 0;
        for (const rank of straightWindow) {
          const found = findSuitedCardForRank(buckets, rank, suit);
          if (found !== undefined) {
            matched.push(found);
            if ((buckets.byRank.get(rank)?.length ?? 0) === 1) {
              emptied += 1;
            }
          }
        }
        if (matched.length !== 4 || emptied < minEmptied) continue;
        const candidate: readonly Card[] = [...matched, wild];
        const evaluated = evaluatePlay(candidate, trumpRank, options);
        if (evaluated.ok && evaluated.value.road === 5 && evaluated.value.category === 'straight_flush') {
          removeCardsFromBuckets(buckets, candidate);
          buckets.groups.push(toHandGroup(evaluated.value));
          committed = true;
          break;
        }
      }
      if (committed) break;
    }

    if (!committed) break;
  }

  while (buckets.smallJokers.length >= 1) {
    const smallJoker = buckets.smallJokers[0];
    if (smallJoker === undefined) break;
    let tripleRank: RegularRank | null = null;
    let lowSingle: RegularCard | null = null;
    for (const rank of orderedRanks) {
      const bucket = buckets.byRank.get(rank);
      if (bucket === undefined) continue;
      if (tripleRank === null && bucket.length === 3) {
        tripleRank = rank;
      } else if (
        lowSingle === null &&
        bucket.length === 1 &&
        effectiveRankPower(rank, trumpRank) <= 9
      ) {
        lowSingle = bucket[0] ?? null;
      }
    }
    if (tripleRank === null || lowSingle === null) break;
    const tripleBucket = buckets.byRank.get(tripleRank);
    if (tripleBucket === undefined || tripleBucket.length !== 3) break;
    const candidate: readonly Card[] = [...tripleBucket, smallJoker, lowSingle];
    const evaluated = evaluatePlay(candidate, trumpRank, options);
    if (evaluated.ok && evaluated.value.road === 5 && evaluated.value.categoryTier >= 4) {
      removeCardsFromBuckets(buckets, candidate);
      buckets.groups.push(toHandGroup(evaluated.value));
    } else {
      break;
    }
  }

  while (buckets.smallJokers.length >= 1) {
    const smallJoker = buckets.smallJokers[0];
    if (smallJoker === undefined) break;
    let committed = false;

    for (const suit of SUITS) {
      const singles: RegularCard[] = [];
      for (const rank of orderedRanks) {
        const bucket = buckets.byRank.get(rank);
        const first = bucket?.[0];
        if (bucket !== undefined && bucket.length === 1 && first !== undefined && first.suit === suit) {
          singles.push(first);
        }
      }
      if (singles.length >= 4) {
        const four = singles.slice(0, 4);
        const candidate: readonly Card[] = [...four, smallJoker];
        const evaluated = evaluatePlay(candidate, trumpRank, options);
        if (evaluated.ok && evaluated.value.road === 5) {
          removeCardsFromBuckets(buckets, candidate);
          buckets.groups.push(toHandGroup(evaluated.value));
          committed = true;
          break;
        }
      }
    }

    if (committed) continue;

    for (const straightWindow of STRAIGHT_WINDOWS) {
      const singles: RegularCard[] = [];
      for (const rank of straightWindow) {
        const bucket = buckets.byRank.get(rank);
        const first = bucket?.[0];
        if (bucket !== undefined && bucket.length === 1 && first !== undefined) {
          singles.push(first);
        }
      }
      if (singles.length >= 4) {
        const four = singles.slice(0, 4);
        const candidate: readonly Card[] = [...four, smallJoker];
        const evaluated = evaluatePlay(candidate, trumpRank, options);
        if (evaluated.ok && evaluated.value.road === 5) {
          removeCardsFromBuckets(buckets, candidate);
          buckets.groups.push(toHandGroup(evaluated.value));
          committed = true;
          break;
        }
      }
    }

    if (!committed) break;
  }

  while (buckets.smallJokers.length >= 1) {
    const smallJoker = buckets.smallJokers[0];
    if (smallJoker === undefined) break;
    const lowPairRanks: RegularRank[] = [];
    for (const rank of orderedRanks) {
      const bucket = buckets.byRank.get(rank);
      if (bucket !== undefined && bucket.length === 2 && effectiveRankPower(rank, trumpRank) <= 9) {
        lowPairRanks.push(rank);
        if (lowPairRanks.length === 2) break;
      }
    }
    const rankA = lowPairRanks[0];
    const rankB = lowPairRanks[1];
    if (rankA === undefined || rankB === undefined) break;
    const pairA = buckets.byRank.get(rankA);
    const pairB = buckets.byRank.get(rankB);
    if (pairA === undefined || pairB === undefined) break;
    const candidate: readonly Card[] = [...pairA, ...pairB, smallJoker];
    const evaluated = evaluatePlay(candidate, trumpRank, options);
    if (evaluated.ok && evaluated.value.road === 5 && evaluated.value.category === 'full_house') {
      removeCardsFromBuckets(buckets, candidate);
      buckets.groups.push(toHandGroup(evaluated.value));
    } else {
      break;
    }
  }
}

function findLowestKickerFromBucketSize(
  buckets: WorkingBuckets,
  orderedRanks: readonly RegularRank[],
  targetSize: number,
): RegularCard | null {
  for (const rank of orderedRanks) {
    const bucket = buckets.byRank.get(rank);
    if (bucket !== undefined && bucket.length === targetSize) {
      const chosen = selectSuitPreservingCards(bucket, 1, buckets.suitCounts)[0];
      if (chosen !== undefined) {
        return chosen;
      }
    }
  }
  return null;
}

function resolvePendingQuads(
  buckets: WorkingBuckets,
  pendingQuads: PendingQuad[],
  orderedRanks: readonly RegularRank[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): void {
  while (pendingQuads.length > 0) {
    const quad = pendingQuads.shift();
    if (quad === undefined) break;

    const singleKicker = findLowestKickerFromBucketSize(buckets, orderedRanks, 1);
    if (singleKicker !== null) {
      const evaluated = evaluatePlay([...quad.cards, singleKicker], trumpRank, options);
      if (evaluated.ok) {
        removeCardsFromBuckets(buckets, [singleKicker]);
        buckets.groups.push(toHandGroup(evaluated.value));
        continue;
      }
    }

    if (pendingQuads.length > 0) {
      const weakestQuad = pendingQuads.pop();
      if (weakestQuad !== undefined) {
        const borrowed = weakestQuad.cards[0];
        if (borrowed !== undefined) {
          const evaluated = evaluatePlay([...quad.cards, borrowed], trumpRank, options);
          if (evaluated.ok) {
            buckets.groups.push(toHandGroup(evaluated.value));
            restoreRegularCards(buckets, weakestQuad.cards.slice(1));
            continue;
          }
        }
        pendingQuads.push(weakestQuad);
      }
    }

    const tripleKicker = findLowestKickerFromBucketSize(buckets, orderedRanks, 3);
    if (tripleKicker !== null) {
      const evaluated = evaluatePlay([...quad.cards, tripleKicker], trumpRank, options);
      if (evaluated.ok) {
        removeCardsFromBuckets(buckets, [tripleKicker]);
        buckets.groups.push(toHandGroup(evaluated.value));
        continue;
      }
    }

    const pairKicker = findLowestKickerFromBucketSize(buckets, orderedRanks, 2);
    if (pairKicker !== null) {
      const evaluated = evaluatePlay([...quad.cards, pairKicker], trumpRank, options);
      if (evaluated.ok) {
        removeCardsFromBuckets(buckets, [pairKicker]);
        buckets.groups.push(toHandGroup(evaluated.value));
        continue;
      }
    }

    const smallJoker = buckets.smallJokers[0];
    if (smallJoker !== undefined) {
      const evaluated = evaluatePlay([...quad.cards, smallJoker], trumpRank, options);
      if (evaluated.ok) {
        removeCardsFromBuckets(buckets, [smallJoker]);
        buckets.groups.push(toHandGroup(evaluated.value));
        continue;
      }
    }

    const firstPair = quad.cards.slice(0, 2);
    const secondPair = quad.cards.slice(2, 4);
    const evalFirst = evaluatePlay(firstPair, trumpRank, options);
    const evalSecond = evaluatePlay(secondPair, trumpRank, options);
    if (evalFirst.ok && evalSecond.ok) {
      buckets.groups.push(toHandGroup(evalFirst.value));
      buckets.groups.push(toHandGroup(evalSecond.value));
    } else {
      restoreRegularCards(buckets, quad.cards);
    }
  }
}

function emitRemainingRegulars(
  buckets: WorkingBuckets,
  orderedRanks: readonly RegularRank[],
  trumpRank: RegularRank,
): void {
  for (const rank of orderedRanks) {
    const bucket = buckets.byRank.get(rank);
    if (bucket === undefined || bucket.length === 0) {
      continue;
    }
    const power = effectiveRankPower(rank, trumpRank);
    let offset = 0;
    while (offset < bucket.length) {
      const remaining = bucket.length - offset;
      if (remaining >= 3) {
        const picked = bucket.slice(offset, offset + 3);
        buckets.groups.push({
          road: 3,
          play: { road: 3, cards: picked, effectiveRank: rank, power, substitutions: [] },
          isBomb: false,
          usesWildcard: false,
        });
        offset += 3;
      } else if (remaining === 2) {
        const picked = bucket.slice(offset, offset + 2);
        buckets.groups.push({
          road: 2,
          play: { road: 2, cards: picked, effectiveRank: rank, power, substitutions: [] },
          isBomb: false,
          usesWildcard: false,
        });
        offset += 2;
      } else {
        const card = bucket[offset];
        if (card !== undefined) {
          buckets.groups.push({
            road: 1,
            play: { road: 1, cards: [card], effectiveRank: rank, power, substitutions: [] },
            isBomb: false,
            usesWildcard: false,
          });
        }
        offset += 1;
      }
    }
    for (const card of bucket) {
      buckets.suitCounts[card.suit] -= 1;
    }
    buckets.byRank.delete(rank);
  }
}

function emitRemainingJokers(
  buckets: WorkingBuckets,
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): void {
  const total = buckets.smallJokers.length + buckets.bigJokers.length;
  if (total === 0) return;

  if (total === 1 || total === 2 || total === 3 || total === 5) {
    const allJokers: readonly Card[] = [...buckets.smallJokers, ...buckets.bigJokers];
    if (tryCommitGroup(buckets, allJokers, trumpRank, options)) {
      return;
    }
  }

  if (total === 4) {
    if (buckets.bigJokers.length === 2 && buckets.smallJokers.length === 2) {
      tryCommitGroup(buckets, [...buckets.bigJokers], trumpRank, options);
      tryCommitGroup(buckets, [...buckets.smallJokers], trumpRank, options);
      return;
    }
    if (buckets.bigJokers.length === 3 && buckets.smallJokers.length === 1) {
      tryCommitGroup(buckets, [...buckets.bigJokers], trumpRank, options);
      tryCommitGroup(buckets, [...buckets.smallJokers], trumpRank, options);
      return;
    }
    if (buckets.smallJokers.length === 3 && buckets.bigJokers.length === 1) {
      tryCommitGroup(buckets, [...buckets.smallJokers], trumpRank, options);
      tryCommitGroup(buckets, [...buckets.bigJokers], trumpRank, options);
      return;
    }
  }

  if (total === 6 && buckets.bigJokers.length === 3 && buckets.smallJokers.length === 3) {
    tryCommitGroup(buckets, [...buckets.bigJokers], trumpRank, options);
    tryCommitGroup(buckets, [...buckets.smallJokers], trumpRank, options);
    return;
  }

  while (buckets.bigJokers.length + buckets.smallJokers.length > 0) {
    const combined: readonly Card[] = [...buckets.smallJokers, ...buckets.bigJokers];
    const chunkSize = combined.length >= 3 ? 3 : combined.length;
    if (!tryCommitGroup(buckets, combined.slice(0, chunkSize), trumpRank, options)) {
      const single = combined[0];
      if (single === undefined || !tryCommitGroup(buckets, [single], trumpRank, options)) {
        break;
      }
    }
  }
}

function buildHandAnalysis(
  cards: readonly Card[],
  groups: readonly HandGroup[],
  trumpRank: RegularRank,
): HandAnalysis {
  if (cards.length === 0) {
    return {
      cardCount: 0,
      turnsToEmpty: 0,
      groups: [],
      roadCounts: EMPTY_ROAD_COUNTS,
      controlPower: 0,
      bombCount: 0,
      jokerCount: 0,
      bigJokerCount: 0,
      smallJokerCount: 0,
      trumpCardCount: 0,
      highCardCount: 0,
      looseLowSingleCount: 0,
      handScore: 1000,
    };
  }

  let controlPower = 0;
  let bigJokerCount = 0;
  let smallJokerCount = 0;
  let trumpCardCount = 0;
  let highCardCount = 0;

  for (const card of cards) {
    const power = effectiveRankPower(cardEffectiveRank(card), trumpRank);
    if (power === 14) {
      controlPower += 6.0;
      bigJokerCount += 1;
      highCardCount += 1;
    } else if (power === 13) {
      controlPower += 4.0;
      smallJokerCount += 1;
      highCardCount += 1;
    } else if (power === 12) {
      controlPower += 2.5;
      trumpCardCount += 1;
      highCardCount += 1;
    } else if (power === 11) {
      controlPower += 1.2;
      highCardCount += 1;
    } else if (power === 10) {
      controlPower += 0.5;
      highCardCount += 1;
    }
  }

  let road1 = 0;
  let road2 = 0;
  let road3 = 0;
  let road5 = 0;
  let bombCount = 0;
  let looseLowSingleCount = 0;

  for (const group of groups) {
    const play = group.play;
    if (play.road === 1) {
      road1 += 1;
      if (play.power <= 8) {
        looseLowSingleCount += 1;
      }
    } else if (play.road === 2) {
      road2 += 1;
      if (play.power >= 12) {
        controlPower += 0.8;
      }
    } else if (play.road === 3) {
      road3 += 1;
      if (play.power >= 11) {
        controlPower += 1.5;
      }
    } else {
      road5 += 1;
      if (play.categoryTier === 6) {
        bombCount += 1;
        controlPower += 6.0 + 0.25 * (play.compareKey[0] ?? 0);
      } else if (play.categoryTier === 5) {
        bombCount += 1;
        controlPower += 4.5 + 0.15 * ((play.compareKey[0] ?? 5) - 5);
      } else if (play.categoryTier === 4) {
        bombCount += 1;
        controlPower += 2.5 + 0.12 * (play.compareKey[0] ?? 0);
      }
    }
  }

  const turnsToEmpty = groups.length;
  const cardCount = cards.length;
  const handScore =
    -18.0 * turnsToEmpty -
    0.8 * cardCount +
    1.4 * controlPower -
    2.0 * looseLowSingleCount +
    1.5 * bigJokerCount +
    1.0 * smallJokerCount;

  return {
    cardCount,
    turnsToEmpty,
    groups,
    roadCounts: { 1: road1, 2: road2, 3: road3, 5: road5 },
    controlPower,
    bombCount,
    jokerCount: bigJokerCount + smallJokerCount,
    bigJokerCount,
    smallJokerCount,
    trumpCardCount,
    highCardCount,
    looseLowSingleCount,
    handScore,
  };
}

function cardSignature(card: Card): string {
  if (card.kind === 'regular') {
    return `regular:${card.suit}:${card.rank}`;
  }
  return `joker:${card.joker}`;
}

function uniqueSignatureRepresentatives(cards: readonly Card[]): readonly Card[] {
  const bySig = new Map<string, Card>();
  for (const card of cards) {
    const sig = cardSignature(card);
    const existing = bySig.get(sig);
    if (existing === undefined || compareStrings(card.id, existing.id) < 0) {
      bySig.set(sig, card);
    }
  }
  return [...bySig.values()].sort((a, b) => compareStrings(a.id, b.id));
}

function opponentGiftPenalty(card: Card, trumpRank: RegularRank): number {
  const power = effectiveRankPower(cardEffectiveRank(card), trumpRank);
  if (power === 14) return 85.0;
  if (power === 13) return 65.0;
  if (power === 12) return 45.0;
  if (power === 11) return 28.0;
  if (power === 10) return 20.0;
  return 0.8 * power;
}

export function removeCardsFromHand(
  hand: readonly Card[],
  cardIds: readonly string[],
): readonly Card[] {
  if (cardIds.length === 0) {
    return [...hand];
  }
  const removed = new Set(cardIds);
  return hand.filter((card) => !removed.has(card.id));
}

export function analyzeHand(
  hand: readonly Card[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): HandAnalysis {
  const cards = deduplicateAndSort(hand, trumpRank);
  if (cards.length === 0) {
    return buildHandAnalysis([], [], trumpRank);
  }

  if (cards.length === 1 || cards.length === 2 || cards.length === 3 || cards.length === 5) {
    const oneShot = evaluatePlay(cards, trumpRank, options);
    if (oneShot.ok) {
      return buildHandAnalysis(cards, [toHandGroup(oneShot.value)], trumpRank);
    }
  }

  const orderedRanks = ranksByPowerAsc(trumpRank);
  const buckets = createWorkingBuckets(cards);

  extractNaturalFiveOfAKind(buckets, orderedRanks, trumpRank, options);
  extractNaturalStraightFlushes(buckets, trumpRank, options);
  const pendingQuads = reserveNaturalQuads(buckets, trumpRank);
  extractNaturalFlushesAndStraights(buckets, trumpRank, options);
  extractNaturalFullHouses(buckets, orderedRanks, trumpRank, options);
  extractWildcardCompletions(buckets, orderedRanks, trumpRank, options);
  resolvePendingQuads(buckets, pendingQuads, orderedRanks, trumpRank, options);
  emitRemainingRegulars(buckets, orderedRanks, trumpRank);
  emitRemainingJokers(buckets, trumpRank, options);

  return buildHandAnalysis(cards, buckets.groups, trumpRank);
}

export function scoreCardRemovalForReturn(
  hand: readonly Card[],
  card: Card,
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): number {
  const residual = analyzeHand(removeCardsFromHand(hand, [card.id]), trumpRank, options);
  return residual.handScore - opponentGiftPenalty(card, trumpRank);
}

export function chooseBestReturnCard(
  hand: readonly Card[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): Card {
  const first = hand[0];
  if (first === undefined) {
    throw new RangeError('手牌为空，无法选择还贡牌');
  }
  if (hand.length === 1) {
    return first;
  }

  const reps = uniqueSignatureRepresentatives(hand);
  let bestCard = reps[0] ?? first;
  let bestScore = -Infinity;
  let bestPower = Infinity;

  for (const candidate of reps) {
    const score = scoreCardRemovalForReturn(hand, candidate, trumpRank, options);
    const power = effectiveRankPower(cardEffectiveRank(candidate), trumpRank);
    if (
      score > bestScore + 1e-9 ||
      (Math.abs(score - bestScore) <= 1e-9 &&
        (power < bestPower || (power === bestPower && compareStrings(candidate.id, bestCard.id) < 0)))
    ) {
      bestScore = score;
      bestPower = power;
      bestCard = candidate;
    }
  }

  return bestCard;
}

export function chooseBestTributeCard(
  hand: readonly Card[],
  eligibleCardIds: readonly string[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): Card {
  const eligibleSet = new Set(eligibleCardIds);
  const eligibleCards = hand.filter((card) => eligibleSet.has(card.id));
  const first = eligibleCards[0];
  if (first === undefined) {
    throw new RangeError('手牌中不存在合法的进贡牌');
  }
  if (eligibleCards.length === 1) {
    return first;
  }

  const reps = uniqueSignatureRepresentatives(eligibleCards);
  let bestCard = reps[0] ?? first;
  let bestScore = -Infinity;

  for (const candidate of reps) {
    const residual = analyzeHand(removeCardsFromHand(hand, [candidate.id]), trumpRank, options);
    if (
      residual.handScore > bestScore + 1e-9 ||
      (Math.abs(residual.handScore - bestScore) <= 1e-9 && compareStrings(candidate.id, bestCard.id) < 0)
    ) {
      bestScore = residual.handScore;
      bestCard = candidate;
    }
  }

  return bestCard;
}
