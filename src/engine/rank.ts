import { REGULAR_RANKS } from './deck';
import type { Card, EffectiveRank, HandSortMode, RegularRank, Suit, TargetLevel } from './types';

const SUIT_SORT_ORDER: Readonly<Record<Suit, number>> = {
  spades: 0,
  hearts: 1,
  clubs: 2,
  diamonds: 3,
};

const RANK_LABELS: Readonly<Record<EffectiveRank, string>> = {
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

function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function cardEffectiveRank(card: Card): EffectiveRank {
  if (card.kind === 'regular') {
    return card.rank;
  }
  return card.joker === 'big' ? 'big_joker' : 'small_joker';
}

export function naturalRank(card: Card): RegularRank | null {
  return card.kind === 'regular' ? card.rank : null;
}

export function effectiveRankPower(rank: EffectiveRank, trumpRank: RegularRank): number {
  if (rank === 'big_joker') return 14;
  if (rank === 'small_joker') return 13;
  if (rank === trumpRank) return 12;
  return rank < trumpRank ? rank - 2 : rank - 3;
}

export function compareEffectiveRanks(
  a: EffectiveRank,
  b: EffectiveRank,
  trumpRank: RegularRank,
): -1 | 0 | 1 {
  const powerA = effectiveRankPower(a, trumpRank);
  const powerB = effectiveRankPower(b, trumpRank);
  if (powerA < powerB) return -1;
  if (powerA > powerB) return 1;
  return 0;
}

function suitSortGroup(card: Card): number {
  return card.kind === 'joker' ? 0 : 1 + SUIT_SORT_ORDER[card.suit];
}

export function sortHand(
  cards: readonly Card[],
  trumpRank: RegularRank,
  sortBy: HandSortMode,
): readonly Card[] {
  return [...cards].sort((a, b) => {
    if (sortBy === 'suit') {
      const groupDiff = suitSortGroup(a) - suitSortGroup(b);
      if (groupDiff !== 0) return groupDiff;

      const powerDiff =
        effectiveRankPower(cardEffectiveRank(b), trumpRank) -
        effectiveRankPower(cardEffectiveRank(a), trumpRank);
      if (powerDiff !== 0) return powerDiff;

      const deckDiff = a.deckIndex - b.deckIndex;
      if (deckDiff !== 0) return deckDiff;
      return compareIds(a.id, b.id);
    }

    const powerDiff =
      effectiveRankPower(cardEffectiveRank(b), trumpRank) -
      effectiveRankPower(cardEffectiveRank(a), trumpRank);
    if (powerDiff !== 0) return powerDiff;

    if (a.kind === 'regular' && b.kind === 'regular') {
      const suitDiff = SUIT_SORT_ORDER[a.suit] - SUIT_SORT_ORDER[b.suit];
      if (suitDiff !== 0) return suitDiff;
    }

    const deckDiff = a.deckIndex - b.deckIndex;
    if (deckDiff !== 0) return deckDiff;
    return compareIds(a.id, b.id);
  });
}

export function nextLevelRank(
  current: RegularRank,
  delta: number,
  targetLevel: TargetLevel = 14,
  mustPlayTargetLevel = true,
): RegularRank {
  if (!Number.isFinite(delta) || delta <= 0 || targetLevel === 'single_round') {
    return current;
  }
  const raw = current + Math.trunc(delta);
  const cap = mustPlayTargetLevel ? Math.min(Math.max(current, targetLevel), 14) : 14;
  const clamped = Math.min(raw, cap);
  const clampedIndex = Math.max(0, Math.min(REGULAR_RANKS.length - 1, clamped - 2));
  return REGULAR_RANKS[clampedIndex] ?? current;
}

export function formatRankLabel(rank: EffectiveRank): string {
  return RANK_LABELS[rank];
}
