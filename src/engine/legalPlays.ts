import { SUITS } from './deck';
import { canBeat, evaluatePlay } from './evaluator';
import { cardEffectiveRank, effectiveRankPower } from './rank';
import type {
  Card,
  EvalRuleOptions,
  EvaluatedPlay,
  FiveCardTier,
  FlushTieBreakMode,
  JokerCard,
  RegularCard,
  RegularRank,
  RoadLength,
  Suit,
} from './types';
import { DEFAULT_RULE_OPTIONS } from './variants';

const SUIT_ORDER: Readonly<Record<Suit, number>> = {
  spades: 0,
  hearts: 1,
  clubs: 2,
  diamonds: 3,
};

const ROAD_LEAD_PRIORITY: Readonly<Record<RoadLength, number>> = {
  5: 0,
  3: 1,
  2: 2,
  1: 3,
};

const STRAIGHT_WINDOWS: readonly (readonly [
  RegularRank,
  RegularRank,
  RegularRank,
  RegularRank,
  RegularRank,
])[] = Object.freeze([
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
]);

const STRAIGHT_WINDOW_MASKS: readonly number[] = Object.freeze(
  STRAIGHT_WINDOWS.map((window) => {
    let mask = 0;
    for (const rank of window) {
      mask |= 1 << rank;
    }
    return mask;
  }),
);

interface SuitRankBucket {
  readonly rank: RegularRank;
  readonly power: number;
  readonly cards: readonly RegularCard[];
}

interface HandIndex {
  readonly handSize: number;
  readonly smallJokers: readonly JokerCard[];
  readonly bigJokers: readonly JokerCard[];
  readonly wildPool: readonly JokerCard[];
  readonly byRank: ReadonlyMap<RegularRank, readonly RegularCard[]>;
  readonly ranksByPowerAsc: readonly RegularRank[];
  readonly suitBuckets: Readonly<Record<Suit, readonly SuitRankBucket[]>>;
  readonly bySuitAndRank: Readonly<Record<Suit, ReadonlyMap<RegularRank, readonly RegularCard[]>>>;
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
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

function compareNumberArrays(a: readonly number[], b: readonly number[]): number {
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i += 1) {
    const diff = compareOptionalNumbers(a[i], b[i]);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

function compareFlushVectors(
  candidate: readonly number[],
  target: readonly number[],
  flushTieBreakMode: FlushTieBreakMode,
): -1 | 0 | 1 {
  if (flushTieBreakMode === 'high_card') {
    return compareOptionalNumbers(candidate[0], target[0]);
  }
  const maxLen = Math.max(candidate.length, target.length);
  for (let i = 0; i < maxLen; i += 1) {
    const diff = compareOptionalNumbers(candidate[i], target[i]);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

function resolveEvalOptions(options?: Partial<EvalRuleOptions>): EvalRuleOptions {
  return {
    wildcardRankMode: options?.wildcardRankMode ?? DEFAULT_RULE_OPTIONS.wildcardRankMode,
    flushTieBreakMode: options?.flushTieBreakMode ?? DEFAULT_RULE_OPTIONS.flushTieBreakMode,
  };
}

function isSubsetOfStraightWindow(rankMask: number): boolean {
  for (const windowMask of STRAIGHT_WINDOW_MASKS) {
    if ((rankMask & windowMask) === rankMask) {
      return true;
    }
  }
  return false;
}

function isPairInStraightWindow(rankA: RegularRank, rankB: RegularRank): boolean {
  return isSubsetOfStraightWindow((1 << rankA) | (1 << rankB));
}

function compareCanonicalCardOrder(a: Card, b: Card): number {
  const idDiff = compareStrings(a.id, b.id);
  if (idDiff !== 0) return idDiff;
  if (a.kind !== b.kind) return a.kind === 'regular' ? -1 : 1;
  const deckDiff = a.deckIndex - b.deckIndex;
  if (deckDiff !== 0) return deckDiff;
  if (a.kind === 'regular' && b.kind === 'regular') {
    const suitDiff = SUIT_ORDER[a.suit] - SUIT_ORDER[b.suit];
    if (suitDiff !== 0) return suitDiff;
    return a.rank - b.rank;
  }
  if (a.kind === 'joker' && b.kind === 'joker') {
    if (a.joker === b.joker) return 0;
    return a.joker === 'small' ? -1 : 1;
  }
  return 0;
}

function indexHand(hand: readonly Card[], trumpRank: RegularRank): HandIndex {
  const sortedCopy = [...hand].sort(compareCanonicalCardOrder);
  const seenIds = new Set<string>();
  const smallJokers: JokerCard[] = [];
  const bigJokers: JokerCard[] = [];
  const byRankMutable = new Map<RegularRank, RegularCard[]>();
  const bySuitAndRankMutable: Record<Suit, Map<RegularRank, RegularCard[]>> = {
    spades: new Map<RegularRank, RegularCard[]>(),
    hearts: new Map<RegularRank, RegularCard[]>(),
    clubs: new Map<RegularRank, RegularCard[]>(),
    diamonds: new Map<RegularRank, RegularCard[]>(),
  };

  let handSize = 0;
  for (const card of sortedCopy) {
    if (seenIds.has(card.id)) {
      continue;
    }
    seenIds.add(card.id);
    handSize += 1;

    if (card.kind === 'joker') {
      if (card.joker === 'small') {
        smallJokers.push(card);
      } else {
        bigJokers.push(card);
      }
    } else {
      const rankList = byRankMutable.get(card.rank);
      if (rankList !== undefined) {
        rankList.push(card);
      } else {
        byRankMutable.set(card.rank, [card]);
      }

      const suitMap = bySuitAndRankMutable[card.suit];
      const suitRankList = suitMap.get(card.rank);
      if (suitRankList !== undefined) {
        suitRankList.push(card);
      } else {
        suitMap.set(card.rank, [card]);
      }
    }
  }

  const compareJokers = (a: JokerCard, b: JokerCard): number => {
    const deckDiff = a.deckIndex - b.deckIndex;
    if (deckDiff !== 0) return deckDiff;
    return compareStrings(a.id, b.id);
  };
  smallJokers.sort(compareJokers);
  bigJokers.sort(compareJokers);

  const compareRegularByRankBucket = (a: RegularCard, b: RegularCard): number => {
    const suitDiff = SUIT_ORDER[a.suit] - SUIT_ORDER[b.suit];
    if (suitDiff !== 0) return suitDiff;
    const deckDiff = a.deckIndex - b.deckIndex;
    if (deckDiff !== 0) return deckDiff;
    return compareStrings(a.id, b.id);
  };
  for (const cards of byRankMutable.values()) {
    cards.sort(compareRegularByRankBucket);
  }

  const ranksByPowerAsc = [...byRankMutable.keys()].sort(
    (a, b) => effectiveRankPower(a, trumpRank) - effectiveRankPower(b, trumpRank),
  );

  const compareRegularWithinSuit = (a: RegularCard, b: RegularCard): number => {
    const deckDiff = a.deckIndex - b.deckIndex;
    if (deckDiff !== 0) return deckDiff;
    return compareStrings(a.id, b.id);
  };

  const suitBuckets: Record<Suit, SuitRankBucket[]> = {
    spades: [],
    hearts: [],
    clubs: [],
    diamonds: [],
  };
  for (const suit of SUITS) {
    const suitMap = bySuitAndRankMutable[suit];
    const buckets: SuitRankBucket[] = [];
    for (const [rank, cards] of suitMap.entries()) {
      cards.sort(compareRegularWithinSuit);
      buckets.push({
        rank,
        power: effectiveRankPower(rank, trumpRank),
        cards,
      });
    }
    buckets.sort((a, b) => b.power - a.power);
    suitBuckets[suit] = buckets;
  }

  return {
    handSize,
    smallJokers,
    bigJokers,
    wildPool: [...smallJokers, ...bigJokers],
    byRank: byRankMutable,
    ranksByPowerAsc,
    suitBuckets,
    bySuitAndRank: bySuitAndRankMutable,
  };
}

function jokerCount(play: EvaluatedPlay): number {
  let count = 0;
  for (const card of play.cards) {
    if (card.kind === 'joker') {
      count += 1;
    }
  }
  return count;
}

function bigJokerCount(play: EvaluatedPlay): number {
  let count = 0;
  for (const card of play.cards) {
    if (card.kind === 'joker' && card.joker === 'big') {
      count += 1;
    }
  }
  return count;
}

function totalCardPowerSum(play: EvaluatedPlay, trumpRank: RegularRank): number {
  let sum = 0;
  for (const card of play.cards) {
    sum += effectiveRankPower(cardEffectiveRank(card), trumpRank);
  }
  return sum;
}

function canonicalCardIdsKey(play: EvaluatedPlay): string {
  return play.cards
    .map((card) => card.id)
    .sort(compareStrings)
    .join('|');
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

function isStrictlyCheaperRepresentative(
  candidate: EvaluatedPlay,
  existing: EvaluatedPlay,
  trumpRank: RegularRank,
): boolean {
  const jokerDiff = jokerCount(candidate) - jokerCount(existing);
  if (jokerDiff !== 0) return jokerDiff < 0;

  const subDiff = candidate.substitutions.length - existing.substitutions.length;
  if (subDiff !== 0) return subDiff < 0;

  const bigDiff = bigJokerCount(candidate) - bigJokerCount(existing);
  if (bigDiff !== 0) return bigDiff < 0;

  const powerSumDiff =
    totalCardPowerSum(candidate, trumpRank) - totalCardPowerSum(existing, trumpRank);
  if (powerSumDiff !== 0) return powerSumDiff < 0;

  return compareStrings(canonicalCardIdsKey(candidate), canonicalCardIdsKey(existing)) < 0;
}

interface CandidateCollector {
  readonly trumpRank: RegularRank;
  readonly options: EvalRuleOptions;
  readonly target: EvaluatedPlay | null;
  readonly bestByClass: Map<string, EvaluatedPlay>;
}

function collectCandidate(
  collector: CandidateCollector,
  cards: readonly Card[],
): EvaluatedPlay | null {
  const evaluation = evaluatePlay(cards, collector.trumpRank, collector.options);
  if (!evaluation.ok) {
    return null;
  }

  const play = evaluation.value;
  if (
    collector.target !== null &&
    (play.road !== collector.target.road || !canBeat(play, collector.target, collector.options))
  ) {
    return null;
  }

  const key = playClassKey(play, collector.options.flushTieBreakMode);
  const existing = collector.bestByClass.get(key);
  if (
    existing === undefined ||
    isStrictlyCheaperRepresentative(play, existing, collector.trumpRank)
  ) {
    collector.bestByClass.set(key, play);
  }
  return play;
}

function generateSingles(index: HandIndex, collector: CandidateCollector): void {
  for (const rank of index.ranksByPowerAsc) {
    const first = index.byRank.get(rank)?.[0];
    if (first !== undefined) {
      collectCandidate(collector, [first]);
    }
  }
  const firstSmall = index.smallJokers[0];
  if (firstSmall !== undefined) {
    collectCandidate(collector, [firstSmall]);
  }
  const firstBig = index.bigJokers[0];
  if (firstBig !== undefined) {
    collectCandidate(collector, [firstBig]);
  }
}

function generateSameRankMulti(
  index: HandIndex,
  collector: CandidateCollector,
  size: 2 | 3 | 5,
): void {
  for (const rank of index.ranksByPowerAsc) {
    const regulars = index.byRank.get(rank);
    if (regulars === undefined || regulars.length === 0) continue;
    const takeReg = Math.min(size, regulars.length);
    const needWilds = size - takeReg;
    if (needWilds <= index.wildPool.length) {
      collectCandidate(collector, [
        ...regulars.slice(0, takeReg),
        ...index.wildPool.slice(0, needWilds),
      ]);
    }
  }

  if (index.smallJokers.length >= 1 && index.wildPool.length >= size) {
    const takeSmall = Math.min(size, index.smallJokers.length);
    const takeBig = size - takeSmall;
    collectCandidate(collector, [
      ...index.smallJokers.slice(0, takeSmall),
      ...index.bigJokers.slice(0, takeBig),
    ]);
  }

  if (index.bigJokers.length >= size) {
    collectCandidate(collector, index.bigJokers.slice(0, size));
  }
}

function generateStraightFlushes(index: HandIndex, collector: CandidateCollector): void {
  for (const suit of SUITS) {
    const suitMap = index.bySuitAndRank[suit];
    for (const window of STRAIGHT_WINDOWS) {
      const present: RegularCard[] = [];
      for (const rank of window) {
        const card = suitMap.get(rank)?.[0];
        if (card !== undefined) {
          present.push(card);
        }
      }
      if (present.length >= 2) {
        const needWilds = 5 - present.length;
        if (needWilds <= index.wildPool.length) {
          collectCandidate(collector, [...present, ...index.wildPool.slice(0, needWilds)]);
        }
      }
    }
  }
}

function groupPreferencePriority(count: number): number {
  if (count === 1) return 0;
  if (count === 2) return 1;
  return 2;
}

function generateFourPlusOnes(index: HandIndex, collector: CandidateCollector): void {
  for (const quadRank of index.ranksByPowerAsc) {
    const regulars = index.byRank.get(quadRank);
    if (regulars === undefined || regulars.length === 0) continue;
    const takeReg = Math.min(4, regulars.length);
    const needWilds = 4 - takeReg;
    if (needWilds > index.wildPool.length) continue;

    const baseQuad: readonly Card[] = [
      ...regulars.slice(0, takeReg),
      ...index.wildPool.slice(0, needWilds),
    ];

    if (takeReg >= 2) {
      let bestKicker: RegularCard | null = null;
      let bestPriority = Number.POSITIVE_INFINITY;
      let bestPower = Number.POSITIVE_INFINITY;

      for (const kickerRank of index.ranksByPowerAsc) {
        if (kickerRank === quadRank) continue;
        const kickerBucket = index.byRank.get(kickerRank);
        const kickerCard = kickerBucket?.[0];
        if (kickerBucket === undefined || kickerCard === undefined) continue;

        const priority = groupPreferencePriority(kickerBucket.length);
        const power = effectiveRankPower(kickerRank, collector.trumpRank);
        if (priority < bestPriority || (priority === bestPriority && power < bestPower)) {
          bestKicker = kickerCard;
          bestPriority = priority;
          bestPower = power;
        }
      }

      if (bestKicker !== null) {
        collectCandidate(collector, [...baseQuad, bestKicker]);
      }
      continue;
    }

    const qCard = regulars[0];
    if (qCard === undefined) continue;
    const quadPower = effectiveRankPower(quadRank, collector.trumpRank);
    let bestKicker: RegularCard | null = null;
    let bestPriority = Number.POSITIVE_INFINITY;
    let bestPower = Number.POSITIVE_INFINITY;

    for (const kickerRank of index.ranksByPowerAsc) {
      if (kickerRank === quadRank) continue;
      const kickerPower = effectiveRankPower(kickerRank, collector.trumpRank);
      if (collector.options.wildcardRankMode === 'strongest') {
        if (kickerPower >= quadPower) continue;
      } else if (kickerPower <= quadPower) {
        continue;
      }

      const kickerBucket = index.byRank.get(kickerRank);
      if (kickerBucket === undefined || kickerBucket.length === 0) continue;

      let nonSfKicker: RegularCard | undefined;
      for (const candidateCard of kickerBucket) {
        if (
          candidateCard.suit !== qCard.suit ||
          !isPairInStraightWindow(qCard.rank, candidateCard.rank)
        ) {
          nonSfKicker = candidateCard;
          break;
        }
      }
      if (nonSfKicker === undefined) continue;

      const priority = groupPreferencePriority(kickerBucket.length);
      if (priority < bestPriority || (priority === bestPriority && kickerPower < bestPower)) {
        bestKicker = nonSfKicker;
        bestPriority = priority;
        bestPower = kickerPower;
      }
    }

    if (bestKicker !== null) {
      collectCandidate(collector, [...baseQuad, bestKicker]);
    }
  }
}

function generateFullHouses(index: HandIndex, collector: CandidateCollector): void {
  const pairEligibleRanks = index.ranksByPowerAsc.filter(
    (rank) => (index.byRank.get(rank)?.length ?? 0) >= 2,
  );

  const pickBestPartner = (
    tripleRank: RegularRank,
    predicate?: (partnerRank: RegularRank) => boolean,
  ): RegularRank | null => {
    let bestRank: RegularRank | null = null;
    let bestPriority = Number.POSITIVE_INFINITY;
    let bestPower = Number.POSITIVE_INFINITY;

    for (const partnerRank of pairEligibleRanks) {
      if (partnerRank === tripleRank) continue;
      if (predicate !== undefined && !predicate(partnerRank)) continue;
      const count = index.byRank.get(partnerRank)?.length ?? 0;
      const priority = count === 2 ? 0 : 1;
      const power = effectiveRankPower(partnerRank, collector.trumpRank);
      if (priority < bestPriority || (priority === bestPriority && power < bestPower)) {
        bestRank = partnerRank;
        bestPriority = priority;
        bestPower = power;
      }
    }
    return bestRank;
  };

  for (const tripleRank of index.ranksByPowerAsc) {
    const regulars = index.byRank.get(tripleRank);
    if (regulars === undefined) continue;

    if (regulars.length >= 3) {
      const partner = pickBestPartner(tripleRank);
      if (partner !== null) {
        const partnerCards = index.byRank.get(partner);
        if (partnerCards !== undefined && partnerCards.length >= 2) {
          collectCandidate(collector, [...regulars.slice(0, 3), ...partnerCards.slice(0, 2)]);
        }
      }
      continue;
    }

    if (regulars.length === 2 && index.wildPool.length >= 1) {
      const firstWild = index.wildPool[0];
      if (firstWild === undefined) continue;
      const triplePower = effectiveRankPower(tripleRank, collector.trumpRank);
      const partner =
        collector.options.wildcardRankMode === 'strongest'
          ? pickBestPartner(
              tripleRank,
              (rank) => effectiveRankPower(rank, collector.trumpRank) < triplePower,
            )
          : pickBestPartner(
              tripleRank,
              (rank) => effectiveRankPower(rank, collector.trumpRank) > triplePower,
            );
      if (partner !== null) {
        const partnerCards = index.byRank.get(partner);
        if (partnerCards !== undefined && partnerCards.length >= 2) {
          collectCandidate(collector, [
            ...regulars.slice(0, 2),
            firstWild,
            ...partnerCards.slice(0, 2),
          ]);
        }
      }
    }
  }
}

function mergeFlushPowers(
  regularPowersDesc: readonly number[],
  wildCount: number,
  wildPower: number,
): readonly number[] {
  if (wildCount === 0) {
    return regularPowersDesc;
  }
  const merged: number[] = [];
  let inserted = false;
  for (const power of regularPowersDesc) {
    if (!inserted && wildPower >= power) {
      for (let i = 0; i < wildCount; i += 1) {
        merged.push(wildPower);
      }
      inserted = true;
    }
    merged.push(power);
  }
  if (!inserted) {
    for (let i = 0; i < wildCount; i += 1) {
      merged.push(wildPower);
    }
  }
  return merged;
}

function buildSuffixCaps(buckets: readonly SuitRankBucket[], maxPerRank: number): readonly number[] {
  const suffix = new Array<number>(buckets.length + 1).fill(0);
  for (let i = buckets.length - 1; i >= 0; i -= 1) {
    const bucket = buckets[i];
    const next = suffix[i + 1] ?? 0;
    suffix[i] = next + (bucket === undefined ? 0 : Math.min(bucket.cards.length, maxPerRank));
  }
  return suffix;
}

function canPickFlushBucket(
  wildCount: number,
  maxPerRank: number,
  bucket: SuitRankBucket,
  isSameAsPrev: boolean,
  curRunLen: number,
  maxFinishedRunLen: number,
): boolean {
  if (!isSameAsPrev) {
    return bucket.cards.length > 0 && maxPerRank >= 1;
  }
  const nextRunLen = curRunLen + 1;
  if (curRunLen >= bucket.cards.length || nextRunLen > maxPerRank) {
    return false;
  }
  if (wildCount === 1 && nextRunLen === 2 && maxFinishedRunLen >= 2) {
    return false;
  }
  if (
    wildCount === 0 &&
    ((nextRunLen === 3 && maxFinishedRunLen >= 2) || (nextRunLen === 2 && maxFinishedRunLen >= 3))
  ) {
    return false;
  }
  return true;
}

function findExtremalFlush(
  buckets: readonly SuitRankBucket[],
  wildCount: number,
  direction: 'max' | 'min',
  fixedFirstBucketIdx?: number,
): readonly RegularCard[] | null {
  const k = 5 - wildCount;
  const maxPerRank = wildCount === 2 ? 1 : wildCount === 1 ? 2 : 3;
  const bucketCount = buckets.length;
  if (bucketCount < 3) {
    return null;
  }
  const suffixCaps = buildSuffixCaps(buckets, maxPerRank);
  if ((suffixCaps[0] ?? 0) < k) {
    return null;
  }

  const pickedCards: RegularCard[] = [];

  const dfs = (
    step: number,
    prevIdx: number,
    curRunLen: number,
    maxFinishedRunLen: number,
    distinctCount: number,
    rankMask: number,
  ): readonly RegularCard[] | null => {
    if (step === k) {
      if (distinctCount >= 3 && (distinctCount < k || !isSubsetOfStraightWindow(rankMask))) {
        return [...pickedCards];
      }
      return null;
    }

    const remAfterPick = k - (step + 1);
    const tryBucket = (idx: number): readonly RegularCard[] | null => {
      const bucket = buckets[idx];
      if (bucket === undefined) return null;
      const isSameAsPrev = idx === prevIdx;
      if (
        !canPickFlushBucket(
          wildCount,
          maxPerRank,
          bucket,
          isSameAsPrev,
          curRunLen,
          maxFinishedRunLen,
        )
      ) {
        return null;
      }

      const nextRunLen = isSameAsPrev ? curRunLen + 1 : 1;
      const nextMaxFinished = isSameAsPrev
        ? maxFinishedRunLen
        : Math.max(maxFinishedRunLen, curRunLen);
      const nextDistinct = isSameAsPrev ? distinctCount : distinctCount + 1;
      const nextMask = isSameAsPrev ? rankMask : rankMask | (1 << bucket.rank);
      const card = bucket.cards[isSameAsPrev ? curRunLen : 0];
      if (card === undefined) return null;

      const availAfterPick = (suffixCaps[idx] ?? 0) - nextRunLen;
      if (availAfterPick < remAfterPick) return null;
      if (nextDistinct + (bucketCount - idx - 1) < 3) return null;

      pickedCards.push(card);
      const found = dfs(step + 1, idx, nextRunLen, nextMaxFinished, nextDistinct, nextMask);
      if (found !== null) {
        return found;
      }
      pickedCards.pop();
      return null;
    };

    if (step === 0 && fixedFirstBucketIdx !== undefined) {
      return tryBucket(fixedFirstBucketIdx);
    }

    const minIdx = prevIdx === -1 ? 0 : prevIdx;
    if (direction === 'max') {
      for (let idx = minIdx; idx < bucketCount; idx += 1) {
        const found = tryBucket(idx);
        if (found !== null) return found;
      }
      return null;
    }

    for (let idx = bucketCount - 1; idx >= minIdx; idx -= 1) {
      const found = tryBucket(idx);
      if (found !== null) return found;
    }
    return null;
  };

  return dfs(0, -1, 0, 0, 0, 0);
}

function findMinBeatingFlush(
  buckets: readonly SuitRankBucket[],
  wildCount: number,
  wildPower: number,
  targetKey: readonly number[],
  flushTieBreakMode: FlushTieBreakMode,
): readonly RegularCard[] | null {
  const k = 5 - wildCount;
  const maxPerRank = wildCount === 2 ? 1 : wildCount === 1 ? 2 : 3;
  const bucketCount = buckets.length;
  if (bucketCount < 3) {
    return null;
  }
  const suffixCaps = buildSuffixCaps(buckets, maxPerRank);
  if ((suffixCaps[0] ?? 0) < k) {
    return null;
  }

  const pickedCards: RegularCard[] = [];
  const pickedPowers: number[] = [];

  const canBeatOptimistically = (
    idx: number,
    nextRunLen: number,
    remAfterPick: number,
  ): boolean => {
    const optimisticRegPowers = [...pickedPowers];
    let remaining = remAfterPick;
    for (let j = idx; j < bucketCount && remaining > 0; j += 1) {
      const bucket = buckets[j];
      if (bucket === undefined) break;
      const cap = Math.min(bucket.cards.length, maxPerRank) - (j === idx ? nextRunLen : 0);
      const take = Math.min(cap, remaining);
      for (let t = 0; t < take; t += 1) {
        optimisticRegPowers.push(bucket.power);
      }
      remaining -= take;
    }
    if (remaining > 0) {
      return false;
    }
    const optimisticKey = mergeFlushPowers(optimisticRegPowers, wildCount, wildPower);
    return compareFlushVectors(optimisticKey, targetKey, flushTieBreakMode) > 0;
  };

  const dfs = (
    step: number,
    prevIdx: number,
    curRunLen: number,
    maxFinishedRunLen: number,
    distinctCount: number,
    rankMask: number,
  ): readonly RegularCard[] | null => {
    if (step === k) {
      if (distinctCount < 3 || (distinctCount === k && isSubsetOfStraightWindow(rankMask))) {
        return null;
      }
      const leafKey = mergeFlushPowers(pickedPowers, wildCount, wildPower);
      if (compareFlushVectors(leafKey, targetKey, flushTieBreakMode) > 0) {
        return [...pickedCards];
      }
      return null;
    }

    const remAfterPick = k - (step + 1);
    const minIdx = prevIdx === -1 ? 0 : prevIdx;

    for (let idx = bucketCount - 1; idx >= minIdx; idx -= 1) {
      const bucket = buckets[idx];
      if (bucket === undefined) continue;
      const isSameAsPrev = idx === prevIdx;
      if (
        !canPickFlushBucket(
          wildCount,
          maxPerRank,
          bucket,
          isSameAsPrev,
          curRunLen,
          maxFinishedRunLen,
        )
      ) {
        continue;
      }

      const nextRunLen = isSameAsPrev ? curRunLen + 1 : 1;
      const nextMaxFinished = isSameAsPrev
        ? maxFinishedRunLen
        : Math.max(maxFinishedRunLen, curRunLen);
      const nextDistinct = isSameAsPrev ? distinctCount : distinctCount + 1;
      const nextMask = isSameAsPrev ? rankMask : rankMask | (1 << bucket.rank);
      const card = bucket.cards[isSameAsPrev ? curRunLen : 0];
      if (card === undefined) continue;

      const availAfterPick = (suffixCaps[idx] ?? 0) - nextRunLen;
      if (availAfterPick < remAfterPick) continue;
      if (nextDistinct + (bucketCount - idx - 1) < 3) continue;

      pickedCards.push(card);
      pickedPowers.push(bucket.power);

      if (canBeatOptimistically(idx, nextRunLen, remAfterPick)) {
        const found = dfs(step + 1, idx, nextRunLen, nextMaxFinished, nextDistinct, nextMask);
        if (found !== null) {
          return found;
        }
      }

      pickedCards.pop();
      pickedPowers.pop();
    }

    return null;
  };

  return dfs(0, -1, 0, 0, 0, 0);
}

function generateFlushes(index: HandIndex, collector: CandidateCollector): void {
  const maxWilds = Math.min(2, index.wildPool.length);
  const wildPower = collector.options.wildcardRankMode === 'strongest' ? 12 : 0;
  const targetFlush =
    collector.target !== null &&
    collector.target.road === 5 &&
    collector.target.category === 'flush'
      ? collector.target
      : null;

  for (const suit of SUITS) {
    const buckets = index.suitBuckets[suit];
    if (buckets.length < 3) continue;

    for (let w = 0; w <= maxWilds; w += 1) {
      const wilds = index.wildPool.slice(0, w);

      if (targetFlush !== null) {
        const minBeat = findMinBeatingFlush(
          buckets,
          w,
          wildPower,
          targetFlush.compareKey,
          collector.options.flushTieBreakMode,
        );
        if (minBeat === null) {
          continue;
        }
        collectCandidate(collector, [...minBeat, ...wilds]);

        const maxFlush = findExtremalFlush(buckets, w, 'max');
        if (maxFlush !== null) {
          collectCandidate(collector, [...maxFlush, ...wilds]);
        }

        if (w === 0) {
          const targetHigh = targetFlush.compareKey[0] ?? -1;
          for (let idx = 0; idx < buckets.length; idx += 1) {
            const bucket = buckets[idx];
            if (bucket !== undefined && bucket.power > targetHigh) {
              const anchored = findExtremalFlush(buckets, 0, 'min', idx);
              if (anchored !== null) {
                collectCandidate(collector, anchored);
              }
            }
          }
        }
      } else {
        const minFlush = findExtremalFlush(buckets, w, 'min');
        if (minFlush === null) {
          continue;
        }
        collectCandidate(collector, [...minFlush, ...wilds]);

        const maxFlush = findExtremalFlush(buckets, w, 'max');
        if (maxFlush !== null) {
          collectCandidate(collector, [...maxFlush, ...wilds]);
        }

        if (w === 0) {
          for (let idx = 0; idx < buckets.length; idx += 1) {
            const anchored = findExtremalFlush(buckets, 0, 'min', idx);
            if (anchored !== null) {
              collectCandidate(collector, anchored);
            }
          }
        }
      }
    }
  }
}

function generateStraights(index: HandIndex, collector: CandidateCollector): void {
  for (const window of STRAIGHT_WINDOWS) {
    const presentBuckets: (readonly RegularCard[])[] = [];
    for (const rank of window) {
      const bucket = index.byRank.get(rank);
      if (bucket !== undefined && bucket.length > 0) {
        presentBuckets.push(bucket);
      }
    }

    if (presentBuckets.length < 3) continue;
    const needWilds = 5 - presentBuckets.length;
    if (needWilds > index.wildPool.length) continue;

    const picked: RegularCard[] = [];
    for (const bucket of presentBuckets) {
      const first = bucket[0];
      if (first !== undefined) {
        picked.push(first);
      }
    }
    const firstPicked = picked[0];
    if (firstPicked === undefined) continue;

    let isMixedSuit = picked.some((card) => card.suit !== firstPicked.suit);
    if (!isMixedSuit) {
      for (let i = 0; i < presentBuckets.length; i += 1) {
        const bucket = presentBuckets[i];
        if (bucket === undefined) continue;
        const alt = bucket.find((card) => card.suit !== firstPicked.suit);
        if (alt !== undefined) {
          picked[i] = alt;
          isMixedSuit = true;
          break;
        }
      }
    }

    if (!isMixedSuit) continue;
    collectCandidate(collector, [...picked, ...index.wildPool.slice(0, needWilds)]);
  }
}

function generateFiveCardPlays(
  index: HandIndex,
  collector: CandidateCollector,
  minTier: FiveCardTier,
): void {
  if (minTier <= 6) generateSameRankMulti(index, collector, 5);
  if (minTier <= 5) generateStraightFlushes(index, collector);
  if (minTier <= 4) generateFourPlusOnes(index, collector);
  if (minTier <= 3) generateFullHouses(index, collector);
  if (minTier <= 2) generateFlushes(index, collector);
  if (minTier <= 1) generateStraights(index, collector);
}

function compareBeatingPlays(
  a: EvaluatedPlay,
  b: EvaluatedPlay,
  trumpRank: RegularRank,
): number {
  if (a.road === 1 && b.road === 1) {
    const powerDiff = a.power - b.power;
    if (powerDiff !== 0) return powerDiff;
    return compareStrings(canonicalCardIdsKey(a), canonicalCardIdsKey(b));
  }

  if (a.road !== 5 && b.road !== 5) {
    const jokerDiff = jokerCount(a) - jokerCount(b);
    if (jokerDiff !== 0) return jokerDiff;

    const powerDiff = a.power - b.power;
    if (powerDiff !== 0) return powerDiff;

    const bigDiff = bigJokerCount(a) - bigJokerCount(b);
    if (bigDiff !== 0) return bigDiff;

    return compareStrings(canonicalCardIdsKey(a), canonicalCardIdsKey(b));
  }

  if (a.road === 5 && b.road === 5) {
    const tierDiff = a.categoryTier - b.categoryTier;
    if (tierDiff !== 0) return tierDiff;

    const jokerDiff = jokerCount(a) - jokerCount(b);
    if (jokerDiff !== 0) return jokerDiff;

    const keyDiff = compareNumberArrays(a.compareKey, b.compareKey);
    if (keyDiff !== 0) return keyDiff;

    const bigDiff = bigJokerCount(a) - bigJokerCount(b);
    if (bigDiff !== 0) return bigDiff;

    const powerSumDiff = totalCardPowerSum(a, trumpRank) - totalCardPowerSum(b, trumpRank);
    if (powerSumDiff !== 0) return powerSumDiff;

    return compareStrings(canonicalCardIdsKey(a), canonicalCardIdsKey(b));
  }

  return a.road - b.road;
}

function compareLeadPlays(a: EvaluatedPlay, b: EvaluatedPlay, trumpRank: RegularRank): number {
  const jokerDiff = jokerCount(a) - jokerCount(b);
  if (jokerDiff !== 0) return jokerDiff;

  const roadDiff = ROAD_LEAD_PRIORITY[a.road] - ROAD_LEAD_PRIORITY[b.road];
  if (roadDiff !== 0) return roadDiff;

  if (a.road === 5 && b.road === 5) {
    const tierDiff = a.categoryTier - b.categoryTier;
    if (tierDiff !== 0) return tierDiff;

    const keyDiff = compareNumberArrays(a.compareKey, b.compareKey);
    if (keyDiff !== 0) return keyDiff;
  } else if (a.road !== 5 && b.road !== 5) {
    const powerDiff = a.power - b.power;
    if (powerDiff !== 0) return powerDiff;
  }

  const bigDiff = bigJokerCount(a) - bigJokerCount(b);
  if (bigDiff !== 0) return bigDiff;

  const powerSumDiff = totalCardPowerSum(a, trumpRank) - totalCardPowerSum(b, trumpRank);
  if (powerSumDiff !== 0) return powerSumDiff;

  return compareStrings(canonicalCardIdsKey(a), canonicalCardIdsKey(b));
}

export function findBeatingPlays(
  hand: readonly Card[],
  target: EvaluatedPlay,
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): readonly EvaluatedPlay[] {
  const resolvedOptions = resolveEvalOptions(options);
  const index = indexHand(hand, trumpRank);
  if (index.handSize < target.road) {
    return [];
  }

  const collector: CandidateCollector = {
    trumpRank,
    options: resolvedOptions,
    target,
    bestByClass: new Map<string, EvaluatedPlay>(),
  };

  if (target.road === 1) {
    generateSingles(index, collector);
  } else if (target.road === 2) {
    generateSameRankMulti(index, collector, 2);
  } else if (target.road === 3) {
    generateSameRankMulti(index, collector, 3);
  } else {
    generateFiveCardPlays(index, collector, target.categoryTier);
  }

  return [...collector.bestByClass.values()].sort((a, b) =>
    compareBeatingPlays(a, b, trumpRank),
  );
}

export function enumerateLeadPlays(
  hand: readonly Card[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): readonly EvaluatedPlay[] {
  const resolvedOptions = resolveEvalOptions(options);
  const index = indexHand(hand, trumpRank);
  if (index.handSize === 0) {
    return [];
  }

  const collector: CandidateCollector = {
    trumpRank,
    options: resolvedOptions,
    target: null,
    bestByClass: new Map<string, EvaluatedPlay>(),
  };

  generateSingles(index, collector);
  if (index.handSize >= 2) generateSameRankMulti(index, collector, 2);
  if (index.handSize >= 3) generateSameRankMulti(index, collector, 3);
  if (index.handSize >= 5) generateFiveCardPlays(index, collector, 1);

  return [...collector.bestByClass.values()].sort((a, b) => compareLeadPlays(a, b, trumpRank));
}

export function getHintPlays(
  hand: readonly Card[],
  target: EvaluatedPlay | null,
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): readonly EvaluatedPlay[] {
  if (target !== null) {
    return findBeatingPlays(hand, target, trumpRank, options);
  }

  const index = indexHand(hand, trumpRank);
  const leads = enumerateLeadPlays(hand, trumpRank, options);
  if (
    index.handSize !== 1 &&
    index.handSize !== 2 &&
    index.handSize !== 3 &&
    index.handSize !== 5
  ) {
    return leads;
  }

  const oneShotFinishes: EvaluatedPlay[] = [];
  const otherLeads: EvaluatedPlay[] = [];
  for (const play of leads) {
    if (play.cards.length === index.handSize) {
      oneShotFinishes.push(play);
    } else {
      otherLeads.push(play);
    }
  }

  return oneShotFinishes.length > 0 ? [...oneShotFinishes, ...otherLeads] : leads;
}
