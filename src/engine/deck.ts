import { createPrng, shuffleWithRng } from '../shared';
import type { Card, GuailuziMode, RegularRank, Suit } from './types';
import { MODE_CONFIGS } from './variants';

export const SUITS: readonly Suit[] = Object.freeze(['spades', 'hearts', 'clubs', 'diamonds']);

export const REGULAR_RANKS: readonly RegularRank[] = Object.freeze([
  2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
]);

export function createDeck(mode: GuailuziMode): readonly Card[] {
  const config = MODE_CONFIGS[mode];
  const cards: Card[] = [];

  for (let deckIndex = 0; deckIndex < config.deckCount; deckIndex += 1) {
    for (const suit of SUITS) {
      for (const rank of REGULAR_RANKS) {
        cards.push({
          id: `d${deckIndex}-${suit}-${rank}`,
          kind: 'regular',
          suit,
          rank,
          deckIndex,
        });
      }
    }
    cards.push({
      id: `d${deckIndex}-joker-small`,
      kind: 'joker',
      joker: 'small',
      deckIndex,
    });
    cards.push({
      id: `d${deckIndex}-joker-big`,
      kind: 'joker',
      joker: 'big',
      deckIndex,
    });
  }

  return cards;
}

export function dealHands(mode: GuailuziMode, seed: number): readonly (readonly Card[])[] {
  const config = MODE_CONFIGS[mode];
  const deck = createDeck(mode);
  const rng = createPrng(seed);
  const shuffled = shuffleWithRng(deck, rng);

  const hands: (readonly Card[])[] = [];
  for (let seat = 0; seat < config.playerCount; seat += 1) {
    const start = seat * config.cardsPerPlayer;
    hands.push(shuffled.slice(start, start + config.cardsPerPlayer));
  }
  return hands;
}
