import { describe, expect, it, vi } from 'vitest';
import { REGULAR_RANKS, SUITS, createDeck, dealHands } from '../../src/engine/deck';
import type { GuailuziMode } from '../../src/engine/types';
import { MODE_CONFIGS } from '../../src/engine/variants';

const CSS_SAFE_ID_PATTERN = /^[a-z0-9-]+$/;

describe('engine/deck', () => {
  it('exports frozen canonical SUITS and REGULAR_RANKS constants', () => {
    expect(SUITS).toEqual(['spades', 'hearts', 'clubs', 'diamonds']);
    expect(REGULAR_RANKS).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(Object.isFrozen(SUITS)).toBe(true);
    expect(Object.isFrozen(REGULAR_RANKS)).toBe(true);
  });

  it.each<[GuailuziMode, number, number]>([
    ['daguai', 162, 3],
    ['zhongguai', 108, 2],
  ])('builds exact unique CSS-safe shoe for %s (%i cards, %i decks)', (mode, expectedTotal, decks) => {
    const deckA = createDeck(mode);
    const deckB = createDeck(mode);

    expect(deckA).toHaveLength(expectedTotal);
    expect(deckA).toEqual(deckB);
    expect(deckA).not.toBe(deckB);

    const ids = new Set<string>();
    const regularCounts = new Map<string, Set<number>>();
    const smallJokerDecks = new Set<number>();
    const bigJokerDecks = new Set<number>();

    for (const card of deckA) {
      expect(CSS_SAFE_ID_PATTERN.test(card.id)).toBe(true);
      ids.add(card.id);
      expect(card.deckIndex).toBeGreaterThanOrEqual(0);
      expect(card.deckIndex).toBeLessThan(decks);

      if (card.kind === 'regular') {
        expect(card.id).toBe(`d${card.deckIndex}-${card.suit}-${card.rank}`);
        const key = `${card.suit}-${card.rank}`;
        const existing = regularCounts.get(key) ?? new Set<number>();
        existing.add(card.deckIndex);
        regularCounts.set(key, existing);
      } else if (card.joker === 'small') {
        expect(card.id).toBe(`d${card.deckIndex}-joker-small`);
        smallJokerDecks.add(card.deckIndex);
      } else {
        expect(card.id).toBe(`d${card.deckIndex}-joker-big`);
        bigJokerDecks.add(card.deckIndex);
      }
    }

    expect(ids.size).toBe(expectedTotal);
    expect(smallJokerDecks.size).toBe(decks);
    expect(bigJokerDecks.size).toBe(decks);
    expect(regularCounts.size).toBe(SUITS.length * REGULAR_RANKS.length);
    for (const deckSet of regularCounts.values()) {
      expect(deckSet.size).toBe(decks);
    }
  });

  it.each<GuailuziMode>(['daguai', 'zhongguai'])(
    'deals equal 27-card hands with zero bottom cards and full card conservation for %s',
    (mode) => {
      const config = MODE_CONFIGS[mode];
      const hands = dealHands(mode, 2026);

      expect(hands).toHaveLength(config.playerCount);
      for (const hand of hands) {
        expect(hand).toHaveLength(27);
      }

      const dealtIds = hands.flat().map((card) => card.id);
      const shoeIds = createDeck(mode).map((card) => card.id);

      expect(dealtIds).toHaveLength(config.totalCards);
      expect(new Set(dealtIds)).toEqual(new Set(shoeIds));
    },
  );

  it.each<GuailuziMode>(['daguai', 'zhongguai'])(
    'deals deterministically by seed, differs across seeds, and actually shuffles %s',
    (mode) => {
      const config = MODE_CONFIGS[mode];
      const dealA = dealHands(mode, 1);
      const dealB = dealHands(mode, 1);
      const dealC = dealHands(mode, 2);
      const dealZero = dealHands(mode, 0);
      const dealNegZero = dealHands(mode, -0);
      const dealNegOne = dealHands(mode, -1);
      const dealTwo32 = dealHands(mode, 0x100000000);

      expect(dealA).toEqual(dealB);
      expect(dealZero).toEqual(dealNegZero);
      expect(dealA).not.toEqual(dealC);
      expect(dealZero).not.toEqual(dealTwo32);
      expect(dealNegOne).not.toEqual(dealZero);

      const unshuffled = createDeck(mode);
      const unshuffledSlices = Array.from({ length: config.playerCount }, (_, seat) =>
        unshuffled.slice(seat * 27, (seat + 1) * 27),
      );
      expect(dealA).not.toEqual(unshuffledSlices);
    },
  );

  it('never calls Math.random() during createDeck or dealHands', () => {
    const spy = vi.spyOn(Math, 'random');
    try {
      createDeck('daguai');
      createDeck('zhongguai');
      dealHands('daguai', 42);
      dealHands('zhongguai', 42);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});
