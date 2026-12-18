import { describe, expect, it, vi } from 'vitest';
import * as ai from '../../src/ai';
import {
  analyzeHand,
  chooseBestReturnCard,
  chooseBestTributeCard,
  decideBotAction,
  removeCardsFromHand,
  scoreCardRemovalForReturn,
} from '../../src/ai';
import {
  MODE_CONFIGS,
  applyAction,
  computeRoundOutcome,
  createDeck,
  createMatch,
  dealHands,
  evaluatePlay,
  getEligibleTributeCards,
  resolveRuleOptions,
  sortHand,
  toPlayerView,
  type ActionError,
  type AiDifficulty,
  type Card,
  type GameAction,
  type GameState,
  type GuailuziMode,
  type MatchOverPlayerView,
  type PlayerView,
  type PlayingPhaseState,
  type RegularRank,
  type Result,
  type ReturnTributePhaseState,
  type RoundOverPhaseState,
  type RuleOptions,
  type SeatIndex,
  type Suit,
  type TributePhaseState,
} from '../../src/engine';

interface RuntimeBotCaller {
  call(view: unknown, difficulty: unknown, seed: unknown): GameAction;
}

const runtimeBotCaller: RuntimeBotCaller = {
  call: decideBotAction,
};

function reg(
  suit: Suit,
  rank: RegularRank,
  deckIndex = 0,
  id = `d${deckIndex}-${suit}-${rank}`,
): Card {
  return { id, kind: 'regular', suit, rank, deckIndex };
}

function joker(
  kind: 'small' | 'big',
  deckIndex = 0,
  id = `d${deckIndex}-joker-${kind}`,
): Card {
  return { id, kind: 'joker', joker: kind, deckIndex };
}

function expectOk(result: Result<GameState, ActionError>): GameState {
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(`Expected ok, got ${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (!Object.isFrozen(value)) {
    Object.freeze(value);
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      deepFreeze(item);
    }
    return value;
  }
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor !== undefined && 'value' in descriptor) {
      deepFreeze(descriptor.value);
    }
  }
  return value;
}

function withForbiddenMathRandom<T>(fn: () => T): T {
  const spy = vi.spyOn(Math, 'random').mockImplementation(() => {
    throw new Error('FORBIDDEN_MATH_RANDOM');
  });
  try {
    return fn();
  } finally {
    spy.mockRestore();
  }
}

function makeControlledPlayingState(params: {
  readonly mode: GuailuziMode;
  readonly hands: readonly (readonly Card[])[];
  readonly currentTurnSeat?: SeatIndex;
  readonly finishOrder?: readonly SeatIndex[];
  readonly options?: Partial<RuleOptions>;
  readonly trumpRank?: RegularRank;
  readonly dealerTeam?: 0 | 1;
  readonly teamLevels?: readonly [RegularRank, RegularRank];
}): PlayingPhaseState {
  const dealerTeam = params.dealerTeam ?? 0;
  const teamLevels = params.teamLevels ?? [2, 2];
  const trumpRank = params.trumpRank ?? teamLevels[dealerTeam];
  const base = createMatch({
    mode: params.mode,
    seed: 101,
    dealerTeam,
    options: params.options,
  });
  if (base.phase !== 'playing') {
    throw new Error('Expected playing state from createMatch');
  }

  const usedIds = new Set<string>();
  for (const hand of params.hands) {
    for (const card of hand) {
      usedIds.add(card.id);
    }
  }
  const playedCards = createDeck(params.mode).filter((card) => !usedIds.has(card.id));

  return {
    ...base,
    dealerTeam,
    teamLevels,
    trumpRank,
    hands: params.hands,
    currentTurnSeat: params.currentTurnSeat ?? 0,
    finishOrder: params.finishOrder ?? [],
    playedCards,
    trick: null,
  };
}

function fillHandsTo27(
  mode: GuailuziMode,
  pinnedHands: readonly (readonly Card[])[],
  trumpRank: RegularRank,
): readonly (readonly Card[])[] {
  const config = MODE_CONFIGS[mode];
  const usedIds = new Set<string>();
  for (const hand of pinnedHands) {
    for (const card of hand) {
      if (usedIds.has(card.id)) {
        throw new Error(`Duplicate pinned card ${card.id}`);
      }
      usedIds.add(card.id);
    }
  }

  const remaining = createDeck(mode).filter((card) => !usedIds.has(card.id));
  let cursor = 0;
  const fullHands: (readonly Card[])[] = [];

  for (let seat = 0; seat < config.playerCount; seat += 1) {
    const pinned = pinnedHands[seat] ?? [];
    const need = config.cardsPerPlayer - pinned.length;
    if (need < 0) {
      throw new Error(`Seat ${seat} pinned hand exceeds 27 cards`);
    }
    const extra = remaining.slice(cursor, cursor + need);
    cursor += need;
    fullHands.push(sortHand([...pinned, ...extra], trumpRank, 'rank'));
  }

  return fullHands;
}

function buildControlledTributeState(params: {
  readonly mode: GuailuziMode;
  readonly pinnedHands: readonly (readonly Card[])[];
  readonly trumpRank?: RegularRank;
  readonly options?: Partial<RuleOptions>;
}): TributePhaseState {
  const config = MODE_CONFIGS[params.mode];
  const options = resolveRuleOptions(params.options, 'traditional');
  const trumpRank: RegularRank = params.trumpRank ?? 2;
  const fullHands = fillHandsTo27(params.mode, params.pinnedHands, trumpRank);

  const finishOrder: readonly SeatIndex[] =
    params.mode === 'daguai' ? [0, 3, 2, 5, 4] : [0, 3, 2];
  const outcome = computeRoundOutcome({
    roundNumber: 1,
    finishOrder,
    config,
    dealerTeam: 0,
    teamLevels: [trumpRank, trumpRank],
    options,
  });
  if (outcome.isDraw) {
    throw new Error('Expected decisive outcome');
  }

  const pendingRequirements = outcome.loserSeats.map((giverSeat) => {
    const giverHand = fullHands[giverSeat] ?? [];
    const eligible = getEligibleTributeCards(giverHand, trumpRank, config.tributeExcludesJokers);
    return {
      giverSeat,
      eligibleCardIds: eligible.map((card) => card.id),
    };
  });

  const firstPending = pendingRequirements[0];
  if (firstPending === undefined) {
    throw new Error('Expected at least one pending tribute requirement');
  }

  return {
    phase: 'tribute',
    config,
    options,
    matchSeed: 77,
    roundSeed: 77,
    roundNumber: 2,
    dealerTeam: outcome.nextDealerTeam,
    teamLevels: [trumpRank, trumpRank],
    trumpRank,
    hands: fullHands,
    finishOrder: [],
    completedTrickCount: 0,
    playedCards: [],
    roundTributeSwaps: [],
    lastCardCountReports: [],
    currentTurnSeat: firstPending.giverSeat,
    tribute: {
      stage: 'collecting',
      firstFinisherSeat: outcome.firstFinisherSeat,
      recipientSeats: outcome.tributeRecipientSeats,
      pendingRequirements,
      submitted: [],
    },
    trick: null,
    lastRoundOutcome: outcome,
    winnerTeam: null,
  };
}

function buildControlledReturnState(params: {
  readonly mode: GuailuziMode;
  readonly recipientPinnedCards: readonly Card[];
  readonly giverPinnedCards?: readonly Card[];
  readonly trumpRank?: RegularRank;
  readonly options?: Partial<RuleOptions>;
}): ReturnTributePhaseState {
  const config = MODE_CONFIGS[params.mode];
  const trumpRank: RegularRank = params.trumpRank ?? 2;
  const pinnedHands: (readonly Card[])[] = [];
  for (let seat = 0; seat < config.playerCount; seat += 1) {
    if (seat === 0) {
      pinnedHands.push(params.recipientPinnedCards);
    } else if (seat === 1 && params.giverPinnedCards !== undefined) {
      pinnedHands.push(params.giverPinnedCards);
    } else {
      pinnedHands.push([]);
    }
  }

  const tributeState = buildControlledTributeState({
    mode: params.mode,
    pinnedHands,
    trumpRank,
    options: params.options,
  });

  const giverView = toPlayerView(tributeState, 1);
  if (giverView.phase !== 'tribute' || giverView.tribute.myRequirement === null) {
    throw new Error('Expected seat 1 tribute requirement');
  }
  const tributeCardId = giverView.tribute.myRequirement.eligibleCardIds[0];
  if (tributeCardId === undefined) {
    throw new Error('Expected eligible tribute card');
  }

  const nextState = expectOk(
    applyAction(tributeState, {
      type: 'submit_tribute',
      seat: 1,
      cardId: tributeCardId,
    }),
  );
  if (nextState.phase !== 'return_tribute') {
    throw new Error(`Expected return_tribute phase, got ${nextState.phase}`);
  }
  return nextState;
}

function buildControlledRoundOverState(mode: GuailuziMode): RoundOverPhaseState {
  const hands: (readonly Card[])[] =
    mode === 'daguai'
      ? [[reg('spades', 14)], [reg('hearts', 5)], [], [reg('clubs', 6)], [], [reg('diamonds', 7)]]
      : [[reg('spades', 14)], [reg('hearts', 5)], [], [reg('clubs', 6)]];
  const finishOrder: readonly SeatIndex[] = mode === 'daguai' ? [2, 4] : [2];
  const playing = makeControlledPlayingState({
    mode,
    hands,
    currentTurnSeat: 0,
    finishOrder,
    options: { targetLevel: 5 },
  });
  const next = expectOk(
    applyAction(playing, { type: 'play', seat: 0, cardIds: [reg('spades', 14).id] }),
  );
  if (next.phase !== 'round_over') {
    throw new Error(`Expected round_over phase, got ${next.phase}`);
  }
  return next;
}

function buildControlledMatchOverView(mode: GuailuziMode): MatchOverPlayerView {
  const hands: (readonly Card[])[] =
    mode === 'daguai'
      ? [[reg('spades', 14)], [reg('hearts', 5)], [], [reg('clubs', 6)], [], [reg('diamonds', 7)]]
      : [[reg('spades', 14)], [reg('hearts', 5)], [], [reg('clubs', 6)]];
  const finishOrder: readonly SeatIndex[] = mode === 'daguai' ? [2, 4] : [2];
  const playing = makeControlledPlayingState({
    mode,
    hands,
    currentTurnSeat: 0,
    finishOrder,
    options: { targetLevel: 'single_round' },
  });
  const next = expectOk(
    applyAction(playing, { type: 'play', seat: 0, cardIds: [reg('spades', 14).id] }),
  );
  const view = toPlayerView(next, 0);
  if (view.phase !== 'match_over') {
    throw new Error(`Expected match_over view, got ${view.phase}`);
  }
  return view;
}

function runSingleRoundMatch(params: {
  readonly mode: GuailuziMode;
  readonly seed: number;
  readonly team0Difficulty: AiDifficulty;
  readonly team1Difficulty: AiDifficulty;
}): {
  readonly winnerTeam: 0 | 1;
  readonly decisions: number;
  readonly decisionMs: number;
} {
  let state: GameState = createMatch({
    mode: params.mode,
    seed: params.seed,
    options: { targetLevel: 'single_round' },
  });
  let decisions = 0;
  let decisionMs = 0;
  let guard = 0;

  while (state.phase !== 'match_over') {
    guard += 1;
    if (guard > 5_000) {
      throw new Error(`Match stalled on seed ${params.seed}`);
    }
    const seat: SeatIndex = state.phase === 'round_over' ? 0 : state.currentTurnSeat;
    const team = state.config.seatTeams[seat] ?? 0;
    const difficulty = team === 0 ? params.team0Difficulty : params.team1Difficulty;
    const view = toPlayerView(state, seat);
    const start = performance.now();
    const action = decideBotAction(view, difficulty, (params.seed * 131 + decisions * 17 + seat) | 0);
    decisionMs += performance.now() - start;
    decisions += 1;
    expect(action.type).not.toBe('ask_card_count');
    state = expectOk(applyAction(state, action));
  }

  return {
    winnerTeam: state.winnerTeam,
    decisions,
    decisionMs,
  };
}

describe('public AI barrel', () => {
  it('T1: exposes only the intended public AI functions without leaking internal helpers', () => {
    expect(typeof ai.decideBotAction).toBe('function');
    expect(typeof ai.analyzeHand).toBe('function');
    expect(typeof ai.chooseBestReturnCard).toBe('function');
    expect(typeof ai.chooseBestTributeCard).toBe('function');
    expect(typeof ai.removeCardsFromHand).toBe('function');
    expect(typeof ai.scoreCardRemovalForReturn).toBe('function');
    expect(Object.keys(ai).sort()).toEqual([
      'analyzeHand',
      'chooseBestReturnCard',
      'chooseBestTributeCard',
      'decideBotAction',
      'removeCardsFromHand',
      'scoreCardRemovalForReturn',
    ]);
  });
});

describe('handAnalyzer', () => {
  it('T2: handles empty hand, exact 1-turn plays across all roads/tiers, all-joker hands 1..6, and quads', () => {
    const empty = analyzeHand([], 2);
    expect(empty.turnsToEmpty).toBe(0);
    expect(empty.cardCount).toBe(0);
    expect(empty.groups).toEqual([]);
    expect(empty.controlPower).toBe(0);
    expect(empty.handScore).toBe(1000);
    expect(Number.isFinite(empty.handScore)).toBe(true);

    const lowSingle = analyzeHand([reg('spades', 3)], 2);
    const aceSingle = analyzeHand([reg('spades', 14)], 2);
    const trumpSingle = analyzeHand([reg('spades', 2)], 2);
    const smallJokerSingle = analyzeHand([joker('small', 0)], 2);
    const bigJokerSingle = analyzeHand([joker('big', 0)], 2);
    expect(lowSingle.turnsToEmpty).toBe(1);
    expect(bigJokerSingle.controlPower).toBeGreaterThan(smallJokerSingle.controlPower);
    expect(smallJokerSingle.controlPower).toBeGreaterThan(trumpSingle.controlPower);
    expect(trumpSingle.controlPower).toBeGreaterThan(aceSingle.controlPower);
    expect(aceSingle.controlPower).toBeGreaterThan(lowSingle.controlPower);

    const trump14Ace = analyzeHand([reg('spades', 14)], 14);
    const trump14Two = analyzeHand([reg('spades', 2)], 14);
    expect(trump14Ace.controlPower).toBeGreaterThan(trump14Two.controlPower);
    expect(trump14Ace.trumpCardCount).toBe(1);
    expect(trump14Two.trumpCardCount).toBe(0);

    const singleTurnHands: readonly (readonly Card[])[] = [
      [reg('hearts', 9)],
      [reg('spades', 8), reg('hearts', 8)],
      [joker('big', 0), joker('small', 0)],
      [reg('spades', 7), reg('hearts', 7), reg('clubs', 7)],
      [reg('spades', 14), reg('hearts', 2), reg('clubs', 3), reg('diamonds', 4), reg('spades', 5)],
      [reg('spades', 10), reg('hearts', 11), reg('clubs', 12), reg('diamonds', 13), reg('spades', 14)],
      [reg('spades', 3, 0), reg('spades', 3, 1), reg('spades', 7, 0), reg('spades', 9, 0), reg('spades', 12, 0)],
      [reg('spades', 6), reg('hearts', 6), reg('clubs', 6), reg('diamonds', 9), reg('spades', 9)],
      [reg('spades', 8), reg('hearts', 8), reg('clubs', 8), reg('diamonds', 8), reg('spades', 3)],
      [reg('hearts', 5), reg('hearts', 6), reg('hearts', 7), reg('hearts', 8), joker('small', 0)],
      [joker('big', 0), joker('big', 1), joker('big', 2), joker('small', 0), joker('small', 1)],
      [reg('spades', 7, 0), reg('hearts', 7, 0), reg('clubs', 7, 0), reg('diamonds', 7, 0), reg('spades', 7, 1)],
    ];

    const wildModes: readonly ('strongest' | 'weakest')[] = ['strongest', 'weakest'];
    const flushModes: readonly ('lexicographic' | 'high_card')[] = ['lexicographic', 'high_card'];
    for (const wildcardRankMode of wildModes) {
      for (const flushTieBreakMode of flushModes) {
        const opts = { wildcardRankMode, flushTieBreakMode };
        for (const hand of singleTurnHands) {
          const analysis = analyzeHand(hand, 2, opts);
          const expected = evaluatePlay(sortHand(hand, 2, 'rank'), 2, opts);
          expect(expected.ok).toBe(true);
          if (!expected.ok) continue;
          expect(analysis.turnsToEmpty).toBe(1);
          expect(analysis.groups).toHaveLength(1);
          expect(analysis.groups[0]?.play).toEqual(expected.value);
        }
      }
    }

    const jokerHands: readonly { readonly cards: readonly Card[]; readonly expectedTurns: number }[] = [
      { cards: [joker('big', 0)], expectedTurns: 1 },
      { cards: [joker('big', 0), joker('small', 0)], expectedTurns: 1 },
      { cards: [joker('big', 0), joker('big', 1), joker('small', 0)], expectedTurns: 1 },
      { cards: [joker('big', 0), joker('big', 1), joker('small', 0), joker('small', 1)], expectedTurns: 2 },
      {
        cards: [joker('big', 0), joker('big', 1), joker('big', 2), joker('small', 0), joker('small', 1)],
        expectedTurns: 1,
      },
      {
        cards: [
          joker('big', 0),
          joker('big', 1),
          joker('big', 2),
          joker('small', 0),
          joker('small', 1),
          joker('small', 2),
        ],
        expectedTurns: 2,
      },
    ];
    for (const item of jokerHands) {
      const analysis = analyzeHand(item.cards, 2);
      expect(analysis.turnsToEmpty).toBe(item.expectedTurns);
    }

    const soloQuad = analyzeHand(
      [reg('spades', 9), reg('hearts', 9), reg('clubs', 9), reg('diamonds', 9)],
      2,
    );
    expect(soloQuad.turnsToEmpty).toBe(2);
    for (const group of soloQuad.groups) {
      expect(group.road).toBe(2);
    }

    const doubleQuad = analyzeHand(
      [
        reg('spades', 13),
        reg('hearts', 13),
        reg('clubs', 13),
        reg('diamonds', 13),
        reg('spades', 5),
        reg('hearts', 5),
        reg('clubs', 5),
        reg('diamonds', 5),
      ],
      2,
    );
    expect(doubleQuad.turnsToEmpty).toBe(2);
    expect(doubleQuad.bombCount).toBe(1);
  });

  it('T3: guarantees disjoint complete 27-card partition, permutation invariance, and purity', () => {
    withForbiddenMathRandom(() => {
      const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
      const trumps: readonly RegularRank[] = [2, 7, 14];
      const wildModes: readonly ('strongest' | 'weakest')[] = ['strongest', 'weakest'];

      for (const mode of modes) {
        const hands = dealHands(mode, mode === 'daguai' ? 2026 : 4099);
        for (const trumpRank of trumps) {
          for (const wildcardRankMode of wildModes) {
            const hand = hands[0];
            if (hand === undefined) {
              throw new Error('Missing dealt hand');
            }
            const frozen = deepFreeze([...hand]);
            const analysis = analyzeHand(frozen, trumpRank, { wildcardRankMode });
            expect(analysis.cardCount).toBe(27);
            expect(analysis.turnsToEmpty).toBe(analysis.groups.length);

            const seenIds = new Set<string>();
            for (const group of analysis.groups) {
              const reEval = evaluatePlay(group.play.cards, trumpRank, { wildcardRankMode });
              expect(reEval.ok).toBe(true);
              if (reEval.ok) {
                expect(reEval.value).toEqual(group.play);
              }
              for (const card of group.play.cards) {
                expect(seenIds.has(card.id)).toBe(false);
                seenIds.add(card.id);
              }
            }
            expect(seenIds.size).toBe(27);
            expect(seenIds).toEqual(new Set(hand.map((card) => card.id)));

            const reversed = [...hand].reverse();
            const permuted = analyzeHand(reversed, trumpRank, { wildcardRankMode });
            expect(permuted).toEqual(analysis);
          }
        }
      }

      const sixJokerHand: readonly Card[] = [
        joker('big', 0),
        joker('big', 1),
        joker('big', 2),
        joker('small', 0),
        joker('small', 1),
        joker('small', 2),
        ...createDeck('daguai')
          .filter((card) => card.kind === 'regular')
          .slice(0, 21),
      ];
      const sixJokerAnalysis = analyzeHand(deepFreeze(sixJokerHand), 2);
      expect(sixJokerAnalysis.cardCount).toBe(27);
      expect(sixJokerAnalysis.jokerCount).toBe(6);
      expect(sixJokerAnalysis.bigJokerCount).toBe(3);
      expect(sixJokerAnalysis.smallJokerCount).toBe(3);
      const partitionedIds = sixJokerAnalysis.groups.flatMap((group) =>
        group.play.cards.map((card) => card.id),
      );
      expect(partitionedIds).toHaveLength(27);
      expect(new Set(partitionedIds)).toEqual(new Set(sixJokerHand.map((card) => card.id)));
    });
  });

  it('T4: scores cohesive strong hands strictly above fragmented weak hands and ranks residual plays monotonically', () => {
    const emptyScore = analyzeHand([], 2).handScore;
    const maxCombo = analyzeHand(
      [joker('big', 0), joker('big', 1), joker('big', 2), joker('small', 0), joker('small', 1)],
      2,
    );
    expect(emptyScore).toBeGreaterThan(maxCombo.handScore);

    const strongHand: readonly Card[] = [
      joker('big', 0),
      joker('small', 0),
      reg('spades', 2, 0),
      reg('hearts', 2, 0),
      reg('clubs', 2, 0),
      reg('hearts', 10, 0),
      reg('hearts', 11, 0),
      reg('hearts', 12, 0),
      reg('hearts', 13, 0),
      reg('hearts', 14, 0),
    ];
    const weakHand: readonly Card[] = [
      reg('spades', 3, 0),
      reg('hearts', 4, 0),
      reg('clubs', 6, 0),
      reg('diamonds', 7, 0),
      reg('spades', 9, 0),
      reg('hearts', 10, 0),
      reg('clubs', 12, 0),
      reg('diamonds', 13, 0),
      reg('spades', 5, 0),
      reg('hearts', 8, 0),
    ];
    const strongAnalysis = analyzeHand(strongHand, 2);
    const weakAnalysis = analyzeHand(weakHand, 2);
    expect(strongAnalysis.handScore).toBeGreaterThan(weakAnalysis.handScore);
    expect(strongAnalysis.turnsToEmpty).toBeLessThan(weakAnalysis.turnsToEmpty);

    const hand = deepFreeze([
      joker('big', 0),
      reg('spades', 14),
      reg('hearts', 14),
      reg('clubs', 3),
    ]);
    const afterLowSingle = analyzeHand(removeCardsFromHand(hand, [reg('clubs', 3).id]), 2);
    const afterBigJoker = analyzeHand(removeCardsFromHand(hand, [joker('big', 0).id]), 2);
    const afterBreakAcePair = analyzeHand(removeCardsFromHand(hand, [reg('spades', 14).id]), 2);
    expect(afterLowSingle.handScore).toBeGreaterThan(afterBigJoker.handScore);
    expect(afterBigJoker.handScore).toBeGreaterThan(afterBreakAcePair.handScore);

    expect(scoreCardRemovalForReturn(hand, reg('clubs', 3), 2)).toBeGreaterThan(
      scoreCardRemovalForReturn(hand, joker('big', 0), 2),
    );
    expect(chooseBestReturnCard(hand, 2).id).toBe(reg('clubs', 3).id);

    const repro1Hand: readonly Card[] = [
      joker('big', 0),
      reg('clubs', 14, 0),
      reg('diamonds', 14, 0),
      reg('spades', 13, 0),
      reg('clubs', 13, 0),
      reg('diamonds', 13, 0),
      reg('spades', 12, 0),
      reg('hearts', 11, 0),
      reg('hearts', 10, 0),
      reg('clubs', 10, 0),
      reg('diamonds', 10, 0),
      reg('hearts', 9, 0),
      reg('clubs', 9, 0),
      reg('spades', 8, 0),
      reg('hearts', 8, 0),
      reg('clubs', 8, 0),
      reg('diamonds', 8, 0),
      reg('spades', 6, 0),
      reg('hearts', 6, 0),
      reg('diamonds', 6, 0),
      reg('spades', 4, 0),
      reg('diamonds', 4, 0),
    ];
    const repro1Analysis = analyzeHand(repro1Hand, 2);
    expect(repro1Analysis.turnsToEmpty).toBeLessThanOrEqual(6);
    expect(
      repro1Analysis.groups.some(
        (group) => group.play.road === 5 && group.play.category === 'straight',
      ),
    ).toBe(false);
  });
});

describe('phases & legality', () => {
  it('T5: returns legal engine-accepted actions across all actionable phases, both modes, and all 3 difficulties', () => {
    const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
    const difficulties: readonly AiDifficulty[] = ['easy', 'normal', 'hard'];

    for (const mode of modes) {
      const leadState = createMatch({ mode, seed: 505 });
      if (leadState.phase !== 'playing') {
        throw new Error('Expected playing state');
      }
      const leadView = toPlayerView(leadState, leadState.currentTurnSeat);

      const respondLead = makeControlledPlayingState({
        mode,
        hands:
          mode === 'daguai'
            ? [
                [reg('spades', 5), reg('hearts', 9), reg('clubs', 12)],
                [reg('diamonds', 8), reg('spades', 13), reg('hearts', 3)],
                [reg('clubs', 4), reg('diamonds', 7), reg('spades', 10)],
                [reg('hearts', 6), reg('clubs', 11), reg('diamonds', 14)],
                [reg('spades', 4), reg('hearts', 7), reg('clubs', 10)],
                [reg('diamonds', 6), reg('spades', 11), reg('hearts', 13)],
              ]
            : [
                [reg('spades', 5), reg('hearts', 9), reg('clubs', 12)],
                [reg('diamonds', 8), reg('spades', 13), reg('hearts', 3)],
                [reg('clubs', 4), reg('diamonds', 7), reg('spades', 10)],
                [reg('hearts', 6), reg('clubs', 11), reg('diamonds', 14)],
              ],
        currentTurnSeat: 0,
      });
      const beatableState = expectOk(
        applyAction(respondLead, { type: 'play', seat: 0, cardIds: [reg('spades', 5).id] }),
      );
      const beatableView = toPlayerView(beatableState, 1);

      const unbeatableBase = makeControlledPlayingState({
        mode,
        hands:
          mode === 'daguai'
            ? [
                [joker('big', 0), reg('hearts', 9)],
                [reg('diamonds', 8), reg('spades', 13)],
                [reg('clubs', 4), reg('diamonds', 7)],
                [reg('hearts', 6), reg('clubs', 11)],
                [reg('spades', 4), reg('hearts', 7)],
                [reg('diamonds', 6), reg('spades', 11)],
              ]
            : [
                [joker('big', 0), reg('hearts', 9)],
                [reg('diamonds', 8), reg('spades', 13)],
                [reg('clubs', 4), reg('diamonds', 7)],
                [reg('hearts', 6), reg('clubs', 11)],
              ],
        currentTurnSeat: 0,
      });
      const unbeatableState = expectOk(
        applyAction(unbeatableBase, { type: 'play', seat: 0, cardIds: [joker('big', 0).id] }),
      );
      const unbeatableView = toPlayerView(unbeatableState, 1);

      const tributeState = buildControlledTributeState({
        mode,
        pinnedHands:
          mode === 'daguai'
            ? [[], [joker('big', 0), reg('spades', 2)], [], [], [], []]
            : [[], [joker('big', 0), reg('spades', 2), reg('hearts', 2)], [], []],
      });
      const tributeView = toPlayerView(tributeState, 1);

      const returnState = buildControlledReturnState({
        mode,
        recipientPinnedCards: [reg('diamonds', 3)],
        giverPinnedCards: [reg('spades', 2)],
      });
      const returnView = toPlayerView(returnState, 0);

      const roundOverState = buildControlledRoundOverState(mode);
      const roundOverView = toPlayerView(roundOverState, 0);

      for (const difficulty of difficulties) {
        const leadAction = decideBotAction(leadView, difficulty, 123);
        expect(leadAction.type).toBe('play');
        expectOk(applyAction(leadState, leadAction));

        const beatAction = decideBotAction(beatableView, difficulty, 123);
        expect(beatAction.type === 'play' || beatAction.type === 'pass').toBe(true);
        expectOk(applyAction(beatableState, beatAction));

        const unbeatAction = decideBotAction(unbeatableView, difficulty, 123);
        expect(unbeatAction).toEqual({ type: 'pass', seat: 1 });
        expectOk(applyAction(unbeatableState, unbeatAction));

        const tribAction = decideBotAction(tributeView, difficulty, 123);
        expect(tribAction.type).toBe('submit_tribute');
        if (tribAction.type === 'submit_tribute' && tributeView.phase === 'tribute') {
          expect(tributeView.tribute.myRequirement?.eligibleCardIds).toContain(tribAction.cardId);
          if (mode === 'daguai') {
            expect(tribAction.cardId).toBe(joker('big', 0).id);
          } else {
            expect(tribAction.cardId).not.toBe(joker('big', 0).id);
          }
        }
        expectOk(applyAction(tributeState, tribAction));

        const retAction = decideBotAction(returnView, difficulty, 123);
        expect(retAction.type).toBe('submit_return_tribute');
        if (retAction.type === 'submit_return_tribute') {
          expect(returnView.hand.map((card) => card.id)).toContain(retAction.cardId);
        }
        expectOk(applyAction(returnState, retAction));

        const nextRoundAction = decideBotAction(roundOverView, difficulty, 123);
        expect(nextRoundAction).toEqual({ type: 'start_next_round' });
        expect('seed' in nextRoundAction).toBe(false);
        expectOk(applyAction(roundOverState, nextRoundAction));
      }
    }
  });

  it('T6: throws explicit errors on terminal, off-turn, empty-hand, non-actionable, and malformed inputs', () => {
    const matchOverView = buildControlledMatchOverView('zhongguai');
    expect(() => decideBotAction(matchOverView, 'hard', 1)).toThrow(Error);

    const playingState = createMatch({ mode: 'zhongguai', seed: 99 });
    if (playingState.phase !== 'playing') {
      throw new Error('Expected playing phase');
    }
    const offTurnSeat: SeatIndex = playingState.currentTurnSeat === 0 ? 1 : 0;
    const offTurnView = toPlayerView(playingState, offTurnSeat);
    expect(() => decideBotAction(offTurnView, 'normal', 1)).toThrow(Error);

    const emptyHandPlayingView: PlayerView = {
      ...toPlayerView(playingState, playingState.currentTurnSeat),
      phase: 'playing',
      currentTurnSeat: playingState.currentTurnSeat,
      tribute: null,
      trick: null,
      lastRoundOutcome: null,
      winnerTeam: null,
      hand: [],
    };
    expect(() => decideBotAction(emptyHandPlayingView, 'easy', 1)).toThrow(Error);

    const tributeState = buildControlledTributeState({
      mode: 'zhongguai',
      pinnedHands: [[], [reg('spades', 2)], [], []],
    });
    const nonGiverTributeView = toPlayerView(tributeState, 0);
    expect(() => decideBotAction(nonGiverTributeView, 'hard', 1)).toThrow(Error);

    const giverTributeView = toPlayerView(tributeState, 1);
    if (giverTributeView.phase !== 'tribute' || giverTributeView.tribute.myRequirement === null) {
      throw new Error('Expected giver tribute view');
    }
    const emptyEligibleView: PlayerView = {
      ...giverTributeView,
      tribute: {
        ...giverTributeView.tribute,
        myRequirement: {
          ...giverTributeView.tribute.myRequirement,
          eligibleCardIds: [],
        },
      },
    };
    expect(() => decideBotAction(emptyEligibleView, 'hard', 1)).toThrow(Error);

    const returnState = buildControlledReturnState({
      mode: 'zhongguai',
      recipientPinnedCards: [reg('diamonds', 3)],
      giverPinnedCards: [reg('spades', 2)],
    });
    const nonRecipientReturnView = toPlayerView(returnState, 1);
    expect(() => decideBotAction(nonRecipientReturnView, 'hard', 1)).toThrow(Error);

    const recipientReturnView = toPlayerView(returnState, 0);
    if (recipientReturnView.phase !== 'return_tribute') {
      throw new Error('Expected return_tribute view');
    }
    const emptyReturnHandView: PlayerView = {
      ...recipientReturnView,
      hand: [],
    };
    expect(() => decideBotAction(emptyReturnHandView, 'hard', 1)).toThrow(Error);

    const validView = toPlayerView(playingState, playingState.currentTurnSeat);
    expect(() => runtimeBotCaller.call(null, 'hard', 1)).toThrow(TypeError);
    expect(() => runtimeBotCaller.call(validView, 'impossible', 1)).toThrow(RangeError);
    expect(() => runtimeBotCaller.call(validView, 'hard', 'not-a-number')).toThrow(TypeError);
    expect(() =>
      runtimeBotCaller.call({ ...validView, phase: 'bogus_phase' }, 'hard', 1),
    ).toThrow(Error);
    expect(() =>
      runtimeBotCaller.call({ ...validView, viewerSeat: 99 }, 'hard', 1),
    ).toThrow(RangeError);

    const roundOverView = toPlayerView(buildControlledRoundOverState('zhongguai'), 0);
    expect(() => runtimeBotCaller.call([], 'hard', 1)).toThrow(TypeError);
    expect(() => runtimeBotCaller.call({}, 'hard', 1)).toThrow(TypeError);
    expect(() => runtimeBotCaller.call({ ...validView, config: null }, 'hard', 1)).toThrow(
      TypeError,
    );
    expect(() => runtimeBotCaller.call({ ...validView, config: undefined }, 'hard', 1)).toThrow(
      TypeError,
    );
    expect(() => runtimeBotCaller.call({ ...validView, config: {} }, 'hard', 1)).toThrow(
      RangeError,
    );
    expect(() =>
      runtimeBotCaller.call({ ...validView, config: { playerCount: 4 } }, 'hard', 1),
    ).toThrow(TypeError);
    expect(() =>
      runtimeBotCaller.call(
        { ...validView, config: { ...validView.config, seatTeams: [0, 1] } },
        'hard',
        1,
      ),
    ).toThrow(RangeError);
    expect(() =>
      runtimeBotCaller.call(
        { ...validView, config: { ...validView.config, seatTeams: [0, 1, 2, 1] } },
        'hard',
        1,
      ),
    ).toThrow(RangeError);
    expect(() =>
      runtimeBotCaller.call(
        {
          ...validView,
          viewerSeat: 99,
          currentTurnSeat: 99,
          config: { ...validView.config, playerCount: Number.NaN },
        },
        'hard',
        1,
      ),
    ).toThrow(RangeError);
    expect(() =>
      runtimeBotCaller.call(
        {
          ...validView,
          viewerSeat: 99,
          currentTurnSeat: 99,
          config: { ...validView.config, playerCount: undefined },
        },
        'hard',
        1,
      ),
    ).toThrow(RangeError);
    expect(() =>
      runtimeBotCaller.call(
        {
          ...validView,
          viewerSeat: 50,
          currentTurnSeat: 50,
          config: { ...validView.config, playerCount: 100 },
        },
        'hard',
        1,
      ),
    ).toThrow(RangeError);
    expect(() => runtimeBotCaller.call({ ...validView, hand: null }, 'hard', 1)).toThrow(
      TypeError,
    );
    expect(() =>
      runtimeBotCaller.call({ ...validView, hand: 'not-an-array' }, 'hard', 1),
    ).toThrow(TypeError);
    expect(() => runtimeBotCaller.call({ ...validView, seats: null }, 'hard', 1)).toThrow(
      TypeError,
    );
    expect(() => runtimeBotCaller.call({ ...validView, options: null }, 'hard', 1)).toThrow(
      TypeError,
    );
    expect(() =>
      runtimeBotCaller.call(
        {
          ...roundOverView,
          viewerSeat: 99,
          config: { playerCount: Number.NaN },
        },
        'hard',
        1,
      ),
    ).toThrow(RangeError);
    expect(() => runtimeBotCaller.call({ ...roundOverView, config: {} }, 'hard', 1)).toThrow(
      RangeError,
    );
    expect(() => runtimeBotCaller.call({ ...roundOverView, hand: null }, 'hard', 1)).toThrow(
      TypeError,
    );

    expect(() => chooseBestReturnCard([], 2)).toThrow(RangeError);
    expect(() => chooseBestTributeCard([reg('spades', 3)], ['missing-id'], 2)).toThrow(RangeError);
  });
});

describe('determinism & purity', () => {
  it('T7: is deterministic, zero Math.random(), deep-freeze safe, and resilient to edge seeds and -0', () => {
    const edgeSeeds = [0, -0, -42, 1_000_000_007, Number.NaN, Number.POSITIVE_INFINITY];
    const difficulties: readonly AiDifficulty[] = ['easy', 'normal', 'hard'];
    const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];

    withForbiddenMathRandom(() => {
      for (const mode of modes) {
        const state = createMatch({ mode, seed: 2025 });
        if (state.phase !== 'playing') {
          throw new Error('Expected playing state');
        }
        const view = deepFreeze(toPlayerView(state, state.currentTurnSeat));

        for (const difficulty of difficulties) {
          for (const seed of edgeSeeds) {
            const first = decideBotAction(view, difficulty, seed);
            const second = decideBotAction(view, difficulty, seed);
            expect(second).toEqual(first);
            expectOk(applyAction(state, first));
          }
        }

        const seat0State = createMatch({ mode, seed: 303 });
        if (seat0State.phase !== 'playing') {
          throw new Error('Expected playing state');
        }
        const seat0View = toPlayerView(seat0State, 0);
        const negativeZeroSeatView = {
          ...seat0View,
          viewerSeat: -0,
          currentTurnSeat: 0,
        };
        const action = runtimeBotCaller.call(negativeZeroSeatView, 'hard', -0);
        expect(action.type).toBe('play');
        if (action.type === 'play') {
          expect(Object.is(action.seat, 0)).toBe(true);
        }
      }
    });
  });

  it('T8: obeys strict masked-view fair-AI invariance across hidden opponent hand permutations', () => {
    const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
    const difficulties: readonly AiDifficulty[] = ['easy', 'normal', 'hard'];

    const visibilities: readonly ('strict_10' | 'always_visible')[] = [
      'strict_10',
      'always_visible',
    ];
    for (const mode of modes) {
      for (const cardCountVisibility of visibilities) {
        const deck = createDeck(mode);
        const seat0Hand = deck.slice(0, 14);
        const hiddenPool = deck.slice(14);
        const playerCount = MODE_CONFIGS[mode].playerCount;
        const perOther = Math.floor(hiddenPool.length / (playerCount - 1));
        const activeHidden = hiddenPool.slice(0, perOther * (playerCount - 1));

        const handsA: (readonly Card[])[] = [seat0Hand];
        const handsB: (readonly Card[])[] = [seat0Hand];
        const reversedHidden = [...activeHidden].reverse();

        for (let i = 0; i < playerCount - 1; i += 1) {
          handsA.push(activeHidden.slice(i * perOther, (i + 1) * perOther));
          handsB.push(reversedHidden.slice(i * perOther, (i + 1) * perOther));
        }

        const stateA = makeControlledPlayingState({
          mode,
          hands: handsA,
          currentTurnSeat: 0,
          options: { cardCountVisibility },
        });
        const stateB = makeControlledPlayingState({
          mode,
          hands: handsB,
          currentTurnSeat: 0,
          options: { cardCountVisibility },
        });

        const viewA = toPlayerView(stateA, 0);
        const viewB = toPlayerView(stateB, 0);
        expect(viewA).toEqual(viewB);
        if (cardCountVisibility === 'strict_10') {
          expect(viewA.seats[1]?.visibleCardCount).toBeNull();
        } else {
          expect(viewA.seats[1]?.visibleCardCount).toBe(perOther);
        }

        for (const difficulty of difficulties) {
          expect(decideBotAction(viewA, difficulty, 777)).toEqual(
            decideBotAction(viewB, difficulty, 777),
          );
        }
      }
    }
  });
});

describe('tactical intelligence', () => {
  it('T9: takes one-shot finish immediately on lead (1/2/3/5 cards) and respond even over teammate', () => {
    const difficulties: readonly AiDifficulty[] = ['easy', 'normal', 'hard'];
    const finishHands: readonly (readonly Card[])[] = [
      [reg('spades', 9)],
      [reg('spades', 8), reg('hearts', 8)],
      [reg('spades', 7), reg('hearts', 7), reg('clubs', 7)],
      [reg('spades', 5), reg('hearts', 6), reg('clubs', 7), reg('diamonds', 8), reg('spades', 9)],
    ];

    for (const hand of finishHands) {
      const state = makeControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          hand,
          [reg('hearts', 3), reg('clubs', 4)],
          [reg('diamonds', 10), reg('spades', 11)],
          [reg('hearts', 12), reg('clubs', 13)],
        ],
        currentTurnSeat: 0,
      });
      const view = toPlayerView(state, 0);
      for (const difficulty of difficulties) {
        const action = decideBotAction(view, difficulty, 42);
        expect(action.type).toBe('play');
        if (action.type === 'play') {
          expect(new Set(action.cardIds)).toEqual(new Set(hand.map((card) => card.id)));
        }
        expectOk(applyAction(state, action));
      }
    }

    const baseSingle = makeControlledPlayingState({
      mode: 'zhongguai',
      hands: [
        [reg('spades', 14)],
        [reg('hearts', 3), reg('clubs', 4), reg('diamonds', 5)],
        [reg('spades', 7), reg('hearts', 10), reg('clubs', 11)],
        [reg('diamonds', 3), reg('spades', 4), reg('hearts', 6)],
      ],
      currentTurnSeat: 2,
    });
    const s1 = expectOk(
      applyAction(baseSingle, { type: 'play', seat: 2, cardIds: [reg('spades', 7).id] }),
    );
    const s2 = expectOk(applyAction(s1, { type: 'pass', seat: 3 }));
    const respondSingleView = toPlayerView(s2, 0);
    for (const difficulty of difficulties) {
      const action = decideBotAction(respondSingleView, difficulty, 42);
      expect(action).toEqual({ type: 'play', seat: 0, cardIds: [reg('spades', 14).id] });
      expectOk(applyAction(s2, action));
    }

    const basePair = makeControlledPlayingState({
      mode: 'zhongguai',
      hands: [
        [reg('spades', 14), reg('hearts', 14)],
        [reg('hearts', 3), reg('clubs', 4), reg('diamonds', 5)],
        [reg('spades', 7), reg('hearts', 7), reg('clubs', 11)],
        [reg('diamonds', 3), reg('spades', 4), reg('hearts', 6)],
      ],
      currentTurnSeat: 2,
    });
    const p1 = expectOk(
      applyAction(basePair, {
        type: 'play',
        seat: 2,
        cardIds: [reg('spades', 7).id, reg('hearts', 7).id],
      }),
    );
    const p2 = expectOk(applyAction(p1, { type: 'pass', seat: 3 }));
    const respondPairView = toPlayerView(p2, 0);
    for (const difficulty of difficulties) {
      const action = decideBotAction(respondPairView, difficulty, 42);
      expect(action.type).toBe('play');
      if (action.type === 'play') {
        expect(new Set(action.cardIds)).toEqual(
          new Set([reg('spades', 14).id, reg('hearts', 14).id]),
        );
      }
      expectOk(applyAction(p2, action));
    }
  });

  it('T10: applies partner-aware 3v3/2v2 pass vs urgent opponent beat and jiefengMode tactics', () => {
    const seat0Hand: readonly Card[] = [
      joker('big', 0),
      reg('spades', 3),
      reg('hearts', 4),
      reg('clubs', 6),
      reg('diamonds', 8),
      reg('spades', 10),
    ];

    const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
    const tacticalDifficulties: readonly ('normal' | 'hard')[] = ['normal', 'hard'];
    for (const mode of modes) {
      const handsTeammateStrong: (readonly Card[])[] =
        mode === 'daguai'
          ? [
              seat0Hand,
              [reg('hearts', 3), reg('clubs', 5), reg('diamonds', 7), reg('spades', 9)],
              [reg('spades', 2), reg('hearts', 5), reg('clubs', 7), reg('diamonds', 9)],
              [reg('spades', 4), reg('hearts', 6), reg('clubs', 8), reg('diamonds', 11)],
              [reg('spades', 5), reg('hearts', 7), reg('clubs', 9), reg('diamonds', 12)],
              [reg('spades', 6), reg('hearts', 8), reg('clubs', 10), reg('diamonds', 13)],
            ]
          : [
              seat0Hand,
              [reg('hearts', 3), reg('clubs', 5), reg('diamonds', 7), reg('spades', 9)],
              [reg('spades', 2), reg('hearts', 5), reg('clubs', 7), reg('diamonds', 9)],
              [reg('spades', 4), reg('hearts', 6), reg('clubs', 8), reg('diamonds', 11)],
            ];

      let tmState: GameState = makeControlledPlayingState({
        mode,
        hands: handsTeammateStrong,
        currentTurnSeat: 2,
      });
      tmState = expectOk(
        applyAction(tmState, { type: 'play', seat: 2, cardIds: [reg('spades', 2).id] }),
      );
      while (tmState.phase === 'playing' && tmState.currentTurnSeat !== 0) {
        tmState = expectOk(applyAction(tmState, { type: 'pass', seat: tmState.currentTurnSeat }));
      }
      const tmView = toPlayerView(tmState, 0);
      for (const difficulty of tacticalDifficulties) {
        expect(decideBotAction(tmView, difficulty, 11)).toEqual({ type: 'pass', seat: 0 });
      }

      const handsUrgentOpp: (readonly Card[])[] =
        mode === 'daguai'
          ? [
              seat0Hand,
              [reg('hearts', 3), reg('clubs', 5), reg('diamonds', 7), reg('spades', 9)],
              [reg('hearts', 5), reg('clubs', 7), reg('diamonds', 9), reg('spades', 11)],
              [reg('spades', 4), reg('hearts', 6), reg('clubs', 8), reg('diamonds', 11)],
              [reg('spades', 5), reg('hearts', 7), reg('clubs', 9), reg('diamonds', 12)],
              [reg('spades', 2), reg('hearts', 13)],
            ]
          : [
              seat0Hand,
              [reg('hearts', 3), reg('clubs', 5), reg('diamonds', 7), reg('spades', 9)],
              [reg('hearts', 5), reg('clubs', 7), reg('diamonds', 9), reg('spades', 11)],
              [reg('spades', 2), reg('hearts', 13)],
            ];

      const oppLeader: SeatIndex = mode === 'daguai' ? 5 : 3;
      let oppState: GameState = makeControlledPlayingState({
        mode,
        hands: handsUrgentOpp,
        currentTurnSeat: oppLeader,
      });
      oppState = expectOk(
        applyAction(oppState, { type: 'play', seat: oppLeader, cardIds: [reg('spades', 2).id] }),
      );
      const oppView = toPlayerView(oppState, 0);
      for (const difficulty of tacticalDifficulties) {
        const action = decideBotAction(oppView, difficulty, 11);
        expect(action).toEqual({ type: 'play', seat: 0, cardIds: [joker('big', 0).id] });
        expectOk(applyAction(oppState, action));
      }
    }

    const finishedTeammateHands = (jiefengMode: 'next_seat' | 'teammate'): GameState => {
      const base = makeControlledPlayingState({
        mode: 'daguai',
        hands: [
          [
            reg('spades', 14),
            reg('hearts', 9),
            reg('clubs', 9),
            reg('diamonds', 5),
            reg('spades', 6),
            reg('hearts', 7),
          ],
          [reg('clubs', 3), reg('diamonds', 4), reg('spades', 8), reg('hearts', 10)],
          [reg('spades', 10), reg('hearts', 11), reg('clubs', 12), reg('diamonds', 13)],
          [reg('hearts', 3), reg('clubs', 4), reg('diamonds', 6), reg('spades', 7)],
          [reg('clubs', 7)],
          [reg('diamonds', 14)],
        ],
        currentTurnSeat: 4,
        options: { jiefengMode },
      });
      const afterTmFinish = expectOk(
        applyAction(base, { type: 'play', seat: 4, cardIds: [reg('clubs', 7).id] }),
      );
      return expectOk(applyAction(afterTmFinish, { type: 'pass', seat: 5 }));
    };

    const nextSeatJiefengState = finishedTeammateHands('next_seat');
    const overtakeAction = decideBotAction(toPlayerView(nextSeatJiefengState, 0), 'hard', 7);
    expect(overtakeAction.type).toBe('play');
    expectOk(applyAction(nextSeatJiefengState, overtakeAction));

    const teammateJiefengState = finishedTeammateHands('teammate');
    const passForTmJiefeng = decideBotAction(toPlayerView(teammateJiefengState, 0), 'hard', 7);
    expect(passForTmJiefeng).toEqual({ type: 'pass', seat: 0 });

    const oppFinishGiftBase = makeControlledPlayingState({
      mode: 'zhongguai',
      hands: [
        [
          reg('spades', 14),
          reg('hearts', 13),
          reg('clubs', 9),
          reg('diamonds', 8),
          reg('spades', 6),
          reg('hearts', 4),
        ],
        [reg('clubs', 3), reg('diamonds', 4), reg('spades', 5), reg('hearts', 7)],
        [reg('spades', 10), reg('hearts', 11), reg('clubs', 12), reg('diamonds', 13)],
        [reg('clubs', 7)],
      ],
      currentTurnSeat: 3,
      options: { jiefengMode: 'next_seat' },
    });
    const oppFinishedState = expectOk(
      applyAction(oppFinishGiftBase, { type: 'play', seat: 3, cardIds: [reg('clubs', 7).id] }),
    );
    const sAfterPass = expectOk(applyAction(oppFinishedState, { type: 'pass', seat: 0 }));
    const sAfterOppPass = expectOk(applyAction(sAfterPass, { type: 'pass', seat: 1 }));
    const freeJiefengAction = decideBotAction(toPlayerView(sAfterOppPass, 2), 'hard', 7);
    expect(freeJiefengAction).toEqual({ type: 'pass', seat: 2 });
  });

  it('T11: blocks 1-card opponents aggressively (顶牌) on both lead and respond', () => {
    const singlesOnlyState = makeControlledPlayingState({
      mode: 'zhongguai',
      hands: [
        [reg('spades', 3), reg('hearts', 4), reg('clubs', 14)],
        [reg('diamonds', 13)],
        [reg('spades', 7), reg('hearts', 8), reg('clubs', 9)],
        [reg('diamonds', 5), reg('spades', 6), reg('hearts', 10)],
      ],
      currentTurnSeat: 0,
    });
    const singlesLead = decideBotAction(toPlayerView(singlesOnlyState, 0), 'hard', 19);
    expect(singlesLead).toEqual({ type: 'play', seat: 0, cardIds: [reg('clubs', 14).id] });
    expectOk(applyAction(singlesOnlyState, singlesLead));

    const pairBlockState = makeControlledPlayingState({
      mode: 'zhongguai',
      hands: [
        [reg('spades', 3), reg('diamonds', 8), reg('clubs', 8)],
        [reg('diamonds', 13)],
        [reg('spades', 7), reg('hearts', 9), reg('clubs', 10)],
        [reg('diamonds', 5), reg('spades', 6), reg('hearts', 11)],
      ],
      currentTurnSeat: 0,
    });
    const pairLead = decideBotAction(toPlayerView(pairBlockState, 0), 'hard', 19);
    expect(pairLead.type).toBe('play');
    if (pairLead.type === 'play') {
      expect(new Set(pairLead.cardIds)).toEqual(
        new Set([reg('diamonds', 8).id, reg('clubs', 8).id]),
      );
    }
    expectOk(applyAction(pairBlockState, pairLead));

    const respondBlockBase = makeControlledPlayingState({
      mode: 'zhongguai',
      hands: [
        [reg('hearts', 6), reg('clubs', 14), reg('diamonds', 9), reg('clubs', 9)],
        [reg('diamonds', 13)],
        [reg('spades', 7), reg('hearts', 8), reg('clubs', 10)],
        [reg('spades', 5), reg('spades', 11), reg('hearts', 12)],
      ],
      currentTurnSeat: 3,
    });
    const respondBlockState = expectOk(
      applyAction(respondBlockBase, { type: 'play', seat: 3, cardIds: [reg('spades', 5).id] }),
    );
    const respondBlockAction = decideBotAction(toPlayerView(respondBlockState, 0), 'hard', 19);
    expect(respondBlockAction).toEqual({ type: 'play', seat: 0, cardIds: [reg('clubs', 14).id] });
    expectOk(applyAction(respondBlockState, respondBlockAction));
  });

  it('T12: feeds a 1-card teammate (放牌) on hard when intervening opponent is finished', () => {
    const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
    for (const mode of modes) {
      const hands: (readonly Card[])[] =
        mode === 'daguai'
          ? [
              [
                reg('spades', 3),
                reg('hearts', 9),
                reg('clubs', 9),
                reg('diamonds', 13),
                reg('spades', 14),
              ],
              [],
              [reg('hearts', 14)],
              [reg('clubs', 5), reg('diamonds', 6), reg('spades', 7), reg('hearts', 8)],
              [reg('clubs', 10), reg('diamonds', 11), reg('spades', 12), reg('hearts', 4)],
              [reg('clubs', 6), reg('diamonds', 7), reg('spades', 8), reg('hearts', 10)],
            ]
          : [
              [
                reg('spades', 3),
                reg('hearts', 9),
                reg('clubs', 9),
                reg('diamonds', 13),
                reg('spades', 14),
              ],
              [],
              [reg('hearts', 14)],
              [reg('clubs', 5), reg('diamonds', 6), reg('spades', 7), reg('hearts', 8)],
            ];

      const state = makeControlledPlayingState({
        mode,
        hands,
        currentTurnSeat: 0,
        finishOrder: [1],
      });
      const action = decideBotAction(toPlayerView(state, 0), 'hard', 23);
      expect(action).toEqual({ type: 'play', seat: 0, cardIds: [reg('spades', 3).id] });
      expectOk(applyAction(state, action));
    }
  });

  it('T13: conserves wildcards and bombs on early low-urgency leads and responses', () => {
    const deck = createDeck('zhongguai');
    const seat0RespondSingle: readonly Card[] = [
      reg('hearts', 6),
      joker('big', 0),
      reg('spades', 8),
      reg('hearts', 8),
      reg('clubs', 8),
      reg('diamonds', 8),
      reg('clubs', 3),
    ];
    const oppLeadCard = reg('spades', 4);
    const usedA = new Set([...seat0RespondSingle, oppLeadCard].map((card) => card.id));
    const remA = deck.filter((card) => !usedA.has(card.id));
    const singleBase = makeControlledPlayingState({
      mode: 'zhongguai',
      hands: [
        seat0RespondSingle,
        remA.slice(0, 15),
        remA.slice(15, 30),
        [oppLeadCard, ...remA.slice(30, 44)],
      ],
      currentTurnSeat: 3,
    });
    const singleAfterOpp = expectOk(
      applyAction(singleBase, { type: 'play', seat: 3, cardIds: [oppLeadCard.id] }),
    );
    const tacticalDifficulties: readonly ('normal' | 'hard')[] = ['normal', 'hard'];
    for (const difficulty of tacticalDifficulties) {
      const action = decideBotAction(toPlayerView(singleAfterOpp, 0), difficulty, 31);
      expect(action).toEqual({ type: 'play', seat: 0, cardIds: [reg('hearts', 6).id] });
      expectOk(applyAction(singleAfterOpp, action));
    }

    const oppStraight: readonly Card[] = [
      reg('spades', 3),
      reg('hearts', 4),
      reg('clubs', 5),
      reg('diamonds', 6),
      reg('spades', 7),
    ];
    const myNaturalStraight: readonly Card[] = [
      reg('hearts', 5),
      reg('clubs', 6),
      reg('diamonds', 7),
      reg('spades', 8),
      reg('hearts', 9),
    ];
    const myFiveKind: readonly Card[] = [
      reg('spades', 13, 0),
      reg('hearts', 13, 0),
      reg('clubs', 13, 0),
      reg('diamonds', 13, 0),
      reg('spades', 13, 1),
    ];
    const seat0FiveHand: readonly Card[] = [
      ...myNaturalStraight,
      ...myFiveKind,
      joker('small', 0),
      reg('clubs', 10),
    ];
    const usedB = new Set([...oppStraight, ...seat0FiveHand].map((card) => card.id));
    const remB = deck.filter((card) => !usedB.has(card.id));
    const fiveBase = makeControlledPlayingState({
      mode: 'zhongguai',
      hands: [
        seat0FiveHand,
        remB.slice(0, 15),
        remB.slice(15, 30),
        [...oppStraight, ...remB.slice(30, 42)],
      ],
      currentTurnSeat: 3,
    });
    const fiveAfterOpp = expectOk(
      applyAction(fiveBase, {
        type: 'play',
        seat: 3,
        cardIds: oppStraight.map((card) => card.id),
      }),
    );
    for (const difficulty of tacticalDifficulties) {
      const action = decideBotAction(toPlayerView(fiveAfterOpp, 0), difficulty, 31);
      expect(action.type).toBe('play');
      if (action.type === 'play') {
        expect(new Set(action.cardIds)).toEqual(
          new Set(myNaturalStraight.map((card) => card.id)),
        );
      }
      expectOk(applyAction(fiveAfterOpp, action));
    }

    const openingLeadHand: readonly Card[] = [
      ...myNaturalStraight,
      ...myFiveKind,
      joker('big', 0),
      reg('diamonds', 4),
      reg('clubs', 4),
    ];
    const usedC = new Set(openingLeadHand.map((card) => card.id));
    const remC = deck.filter((card) => !usedC.has(card.id));
    const openLeadState = makeControlledPlayingState({
      mode: 'zhongguai',
      hands: [
        openingLeadHand,
        remC.slice(0, 15),
        remC.slice(15, 30),
        remC.slice(30, 45),
      ],
      currentTurnSeat: 0,
    });
    for (const difficulty of tacticalDifficulties) {
      const action = decideBotAction(toPlayerView(openLeadState, 0), difficulty, 31);
      expect(action.type).toBe('play');
      if (action.type === 'play') {
        expect(action.cardIds).not.toContain(joker('big', 0).id);
        const fiveIds = new Set(myFiveKind.map((card) => card.id));
        const usedFive = action.cardIds.filter((id) => fiveIds.has(id));
        expect(usedFive).toHaveLength(0);
      }
      expectOk(applyAction(openLeadState, action));
    }

    const oppFourPlusOne: readonly Card[] = [
      reg('spades', 11, 0),
      reg('hearts', 11, 0),
      reg('clubs', 11, 0),
      reg('diamonds', 11, 0),
      reg('spades', 5, 0),
    ];
    const seat0EarlyFourHand: readonly Card[] = [
      joker('big', 0),
      reg('spades', 13, 0),
      reg('hearts', 13, 0),
      reg('clubs', 13, 0),
      reg('hearts', 9, 0),
      reg('clubs', 9, 0),
      reg('diamonds', 10, 0),
      reg('clubs', 10, 0),
      reg('spades', 10, 0),
      reg('hearts', 11, 1),
      reg('spades', 12, 0),
      reg('clubs', 3, 0),
      reg('diamonds', 3, 0),
      reg('hearts', 4, 0),
      reg('clubs', 4, 0),
      reg('diamonds', 6, 0),
      reg('hearts', 7, 0),
      reg('clubs', 8, 0),
    ];
    const usedD = new Set([...oppFourPlusOne, ...seat0EarlyFourHand].map((card) => card.id));
    const remD = deck.filter((card) => !usedD.has(card.id));
    const earlyFourBase = makeControlledPlayingState({
      mode: 'zhongguai',
      hands: [
        seat0EarlyFourHand,
        remD.slice(0, 18),
        remD.slice(18, 36),
        [...oppFourPlusOne, ...remD.slice(36, 49)],
      ],
      currentTurnSeat: 3,
      options: { cardCountVisibility: 'strict_10' },
    });
    const earlyFourAfterOpp = expectOk(
      applyAction(earlyFourBase, {
        type: 'play',
        seat: 3,
        cardIds: oppFourPlusOne.map((card) => card.id),
      }),
    );
    const earlyFourView = toPlayerView(earlyFourAfterOpp, 0);
    expect(earlyFourView.hand.length).toBeGreaterThanOrEqual(15);
    expect(earlyFourView.seats[1]?.visibleCardCount).toBeNull();
    expect(earlyFourView.seats[3]?.visibleCardCount).toBeNull();
    for (const difficulty of tacticalDifficulties) {
      const action = decideBotAction(earlyFourView, difficulty, 31);
      expect(action).toEqual({ type: 'pass', seat: 0 });
      expectOk(applyAction(earlyFourAfterOpp, action));
    }

    const oppFullHouse: readonly Card[] = [
      reg('clubs', 9, 1),
      reg('diamonds', 9, 0),
      reg('diamonds', 9, 1),
      reg('hearts', 6, 0),
      reg('hearts', 6, 1),
    ];
    const seat0EarlyFullHouseHand: readonly Card[] = [
      joker('big', 0),
      reg('spades', 2, 0),
      reg('hearts', 14, 0),
      reg('clubs', 14, 1),
      reg('spades', 13, 1),
      reg('clubs', 13, 0),
      reg('clubs', 13, 1),
      reg('diamonds', 13, 0),
      reg('spades', 12, 1),
      reg('diamonds', 12, 0),
      reg('spades', 11, 0),
      reg('spades', 11, 1),
      reg('clubs', 10, 1),
      reg('hearts', 9, 0),
      reg('spades', 8, 0),
      reg('hearts', 8, 1),
      reg('spades', 7, 0),
      reg('diamonds', 7, 1),
      reg('spades', 6, 0),
      reg('spades', 6, 1),
      reg('clubs', 6, 1),
      reg('clubs', 3, 0),
    ];
    const usedE = new Set([...oppFullHouse, ...seat0EarlyFullHouseHand].map((card) => card.id));
    const remE = deck.filter((card) => !usedE.has(card.id));
    const earlyFullHouseBase = makeControlledPlayingState({
      mode: 'zhongguai',
      hands: [
        seat0EarlyFullHouseHand,
        remE.slice(0, 18),
        remE.slice(18, 36),
        [...oppFullHouse, ...remE.slice(36, 49)],
      ],
      currentTurnSeat: 3,
      options: { cardCountVisibility: 'strict_10' },
    });
    const earlyFullHouseAfterOpp = expectOk(
      applyAction(earlyFullHouseBase, {
        type: 'play',
        seat: 3,
        cardIds: oppFullHouse.map((card) => card.id),
      }),
    );
    const earlyFullHouseView = toPlayerView(earlyFullHouseAfterOpp, 0);
    expect(earlyFullHouseView.hand.length).toBeGreaterThanOrEqual(15);
    expect(earlyFullHouseView.seats[1]?.visibleCardCount).toBeNull();
    expect(earlyFullHouseView.seats[3]?.visibleCardCount).toBeNull();
    for (const difficulty of tacticalDifficulties) {
      const action = decideBotAction(earlyFullHouseView, difficulty, 31);
      if (action.type === 'play') {
        expect(action.cardIds).not.toContain(joker('big', 0).id);
      }
      expectOk(applyAction(earlyFullHouseAfterOpp, action));
    }
  });
});

describe('smart tribute & return', () => {
  it('T14: returns isolated low single on 还贡 without gifting jokers, 将牌 2, A, or breaking combos', () => {
    const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
    const tacticalDifficulties: readonly ('normal' | 'hard')[] = ['normal', 'hard'];
    for (const mode of modes) {
      const recipientCards: readonly Card[] = [
        joker('big', 0),
        joker('small', 0),
        reg('spades', 2, 0),
        reg('hearts', 14, 0),
        reg('spades', 5, 0),
        reg('hearts', 6, 0),
        reg('clubs', 7, 0),
        reg('diamonds', 8, 0),
        reg('spades', 9, 0),
        reg('spades', 10, 0),
        reg('hearts', 10, 0),
        reg('clubs', 10, 0),
        reg('diamonds', 3, 0),
        reg('spades', 11, 0),
        reg('hearts', 11, 0),
        reg('clubs', 11, 0),
        reg('spades', 12, 0),
        reg('hearts', 12, 0),
        reg('clubs', 12, 0),
        reg('spades', 13, 0),
        reg('hearts', 13, 0),
        reg('clubs', 13, 0),
        reg('diamonds', 14, 0),
        reg('clubs', 14, 0),
        reg('hearts', 2, 0),
        reg('clubs', 2, 0),
        reg('diamonds', 13, 0),
      ];
      const returnState = buildControlledReturnState({
        mode,
        recipientPinnedCards: recipientCards,
        giverPinnedCards: [reg('diamonds', 2, 0)],
        trumpRank: 2,
      });
      const view = toPlayerView(returnState, 0);

      for (const difficulty of tacticalDifficulties) {
        const action = decideBotAction(view, difficulty, 55);
        expect(action).toEqual({
          type: 'submit_return_tribute',
          seat: 0,
          cardId: reg('diamonds', 3, 0).id,
        });
        expectOk(applyAction(returnState, action));
      }
    }

    const reproARecipientCards: readonly Card[] = [
      joker('small', 0),
      reg('spades', 14, 0),
      reg('hearts', 14, 0),
      reg('clubs', 14, 0),
      reg('spades', 2, 0),
      reg('hearts', 3, 0),
      reg('clubs', 4, 0),
      reg('diamonds', 5, 0),
      reg('spades', 6, 0),
      reg('clubs', 7, 0),
      reg('hearts', 7, 0),
      reg('diamonds', 8, 0),
      reg('spades', 10, 0),
      reg('hearts', 10, 0),
      reg('clubs', 10, 0),
      reg('diamonds', 10, 0),
      reg('spades', 10, 1),
      reg('spades', 12, 0),
      reg('hearts', 12, 0),
      reg('clubs', 12, 0),
      reg('diamonds', 12, 0),
      reg('hearts', 12, 1),
      reg('spades', 13, 0),
      reg('hearts', 13, 0),
      reg('clubs', 13, 0),
      reg('diamonds', 13, 0),
      reg('clubs', 13, 1),
    ];
    const reproAState = buildControlledReturnState({
      mode: 'daguai',
      recipientPinnedCards: reproARecipientCards,
      giverPinnedCards: [joker('big', 0)],
      trumpRank: 14,
    });
    const reproAView = toPlayerView(reproAState, 0);
    for (const difficulty of tacticalDifficulties) {
      const action = decideBotAction(reproAView, difficulty, 55);
      expect(action).toEqual({
        type: 'submit_return_tribute',
        seat: 0,
        cardId: reg('diamonds', 8, 0).id,
      });
      expectOk(applyAction(reproAState, action));
    }

    const reproBRecipientCards: readonly Card[] = [
      joker('big', 0),
      joker('big', 1),
      reg('spades', 7, 0),
      reg('hearts', 7, 0),
      reg('clubs', 7, 0),
      reg('diamonds', 7, 0),
      reg('spades', 2, 0),
      reg('hearts', 3, 0),
      reg('clubs', 4, 0),
      reg('diamonds', 5, 0),
      reg('spades', 6, 0),
      reg('diamonds', 8, 0),
      reg('hearts', 9, 0),
      reg('clubs', 9, 0),
      reg('hearts', 9, 1),
      reg('clubs', 10, 0),
      reg('diamonds', 10, 0),
      reg('clubs', 10, 1),
      reg('spades', 11, 0),
      reg('hearts', 11, 0),
      reg('spades', 11, 1),
      reg('spades', 12, 0),
      reg('clubs', 12, 0),
      reg('diamonds', 12, 0),
      reg('spades', 14, 0),
      reg('hearts', 14, 0),
      reg('clubs', 14, 0),
    ];
    const reproBState = buildControlledReturnState({
      mode: 'zhongguai',
      recipientPinnedCards: reproBRecipientCards,
      giverPinnedCards: [reg('spades', 7, 1)],
      trumpRank: 7,
    });
    const reproBView = toPlayerView(reproBState, 0);
    for (const difficulty of tacticalDifficulties) {
      const action = decideBotAction(reproBView, difficulty, 55);
      expect(action).toEqual({
        type: 'submit_return_tribute',
        seat: 0,
        cardId: reg('diamonds', 8, 0).id,
      });
      expectOk(applyAction(reproBState, action));
    }

    const realFlushRecipientCards: readonly Card[] = [
      joker('big', 0),
      joker('big', 1),
      reg('spades', 3, 0),
      reg('spades', 5, 0),
      reg('spades', 8, 0),
      reg('spades', 10, 0),
      reg('spades', 12, 0),
      reg('diamonds', 9, 0),
      reg('spades', 13, 0),
      reg('hearts', 13, 0),
      reg('clubs', 13, 0),
      reg('diamonds', 13, 0),
      reg('hearts', 13, 1),
      reg('hearts', 14, 0),
      reg('clubs', 14, 0),
      reg('diamonds', 14, 0),
      reg('hearts', 14, 1),
      reg('clubs', 14, 1),
      reg('spades', 2, 0),
      reg('hearts', 2, 0),
      reg('clubs', 2, 0),
      reg('diamonds', 2, 0),
      reg('hearts', 4, 0),
      reg('clubs', 4, 0),
      reg('diamonds', 4, 0),
      reg('hearts', 7, 0),
      reg('clubs', 7, 0),
    ];
    const realFlushState = buildControlledReturnState({
      mode: 'zhongguai',
      recipientPinnedCards: realFlushRecipientCards,
      giverPinnedCards: [reg('spades', 2, 1)],
      trumpRank: 2,
    });
    const realFlushView = toPlayerView(realFlushState, 0);
    for (const difficulty of tacticalDifficulties) {
      const action = decideBotAction(realFlushView, difficulty, 55);
      expect(action).toEqual({
        type: 'submit_return_tribute',
        seat: 0,
        cardId: reg('diamonds', 9, 0).id,
      });
      expectOk(applyAction(realFlushState, action));
    }
  });

  it('T15: breaks tied eligible tribute cards by preserving a 5-card flush suit', () => {
    const giverCards: readonly Card[] = [
      reg('spades', 2, 0),
      reg('spades', 6, 0),
      reg('spades', 8, 0),
      reg('spades', 10, 0),
      reg('spades', 12, 0),
      reg('diamonds', 2, 0),
      reg('hearts', 3, 0),
      reg('clubs', 3, 0),
      reg('hearts', 4, 0),
      reg('clubs', 4, 0),
      reg('hearts', 5, 0),
      reg('clubs', 5, 0),
      reg('hearts', 7, 0),
      reg('clubs', 7, 0),
      reg('hearts', 9, 0),
      reg('clubs', 9, 0),
      reg('hearts', 11, 0),
      reg('clubs', 11, 0),
      reg('hearts', 13, 0),
      reg('clubs', 13, 0),
      reg('hearts', 14, 0),
      reg('clubs', 14, 0),
      reg('hearts', 6, 0),
      reg('clubs', 6, 0),
      reg('hearts', 8, 0),
      reg('clubs', 8, 0),
      reg('hearts', 10, 0),
    ];

    const tributeState = buildControlledTributeState({
      mode: 'zhongguai',
      pinnedHands: [[], giverCards, [], []],
      trumpRank: 2,
    });
    const view = toPlayerView(tributeState, 1);

    const tacticalDifficulties: readonly ('normal' | 'hard')[] = ['normal', 'hard'];
    for (const difficulty of tacticalDifficulties) {
      const action = decideBotAction(view, difficulty, 66);
      expect(action).toEqual({
        type: 'submit_tribute',
        seat: 1,
        cardId: reg('diamonds', 2, 0).id,
      });
      expectOk(applyAction(tributeState, action));
    }
  });
});

describe('difficulty differentiation', () => {
  it(
    'T16: hard decisively outperforms easy across 60 paired mirrored matches with sub-millisecond average latency',
    () => {
      withForbiddenMathRandom(() => {
        let hardWins = 0;
        let easyWins = 0;
        let totalDecisions = 0;
        let totalDecisionMs = 0;

        const pairs: { readonly mode: GuailuziMode; readonly seed: number }[] = [];
        for (let i = 0; i < 20; i += 1) {
          pairs.push({ mode: 'zhongguai', seed: 50_000 + i * 97 });
        }
        for (let i = 0; i < 10; i += 1) {
          pairs.push({ mode: 'daguai', seed: 60_000 + i * 97 });
        }

        for (const pair of pairs) {
          const forward = runSingleRoundMatch({
            mode: pair.mode,
            seed: pair.seed,
            team0Difficulty: 'hard',
            team1Difficulty: 'easy',
          });
          if (forward.winnerTeam === 0) {
            hardWins += 1;
          } else {
            easyWins += 1;
          }
          totalDecisions += forward.decisions;
          totalDecisionMs += forward.decisionMs;

          const mirrored = runSingleRoundMatch({
            mode: pair.mode,
            seed: pair.seed,
            team0Difficulty: 'easy',
            team1Difficulty: 'hard',
          });
          if (mirrored.winnerTeam === 1) {
            hardWins += 1;
          } else {
            easyWins += 1;
          }
          totalDecisions += mirrored.decisions;
          totalDecisionMs += mirrored.decisionMs;
        }

        expect(hardWins + easyWins).toBe(60);
        expect(hardWins).toBeGreaterThan(easyWins);
        expect(hardWins).toBeGreaterThanOrEqual(Math.ceil(60 * 0.6));
        expect(totalDecisionMs / totalDecisions).toBeLessThan(1.0);

        let hardVsNormalWins = 0;
        let normalVsHardWins = 0;
        let hardNormalDecisions = 0;
        let hardNormalDecisionMs = 0;

        for (const pair of pairs) {
          const forward = runSingleRoundMatch({
            mode: pair.mode,
            seed: pair.seed,
            team0Difficulty: 'hard',
            team1Difficulty: 'normal',
          });
          if (forward.winnerTeam === 0) {
            hardVsNormalWins += 1;
          } else {
            normalVsHardWins += 1;
          }
          hardNormalDecisions += forward.decisions;
          hardNormalDecisionMs += forward.decisionMs;

          const mirrored = runSingleRoundMatch({
            mode: pair.mode,
            seed: pair.seed,
            team0Difficulty: 'normal',
            team1Difficulty: 'hard',
          });
          if (mirrored.winnerTeam === 1) {
            hardVsNormalWins += 1;
          } else {
            normalVsHardWins += 1;
          }
          hardNormalDecisions += mirrored.decisions;
          hardNormalDecisionMs += mirrored.decisionMs;
        }

        expect(hardVsNormalWins + normalVsHardWins).toBe(60);
        expect(hardVsNormalWins).toBeGreaterThan(normalVsHardWins);
        expect(hardNormalDecisionMs / hardNormalDecisions).toBeLessThan(1.0);
      });
    },
    30_000,
  );

  it('T17: produces distinct policy choices across easy, normal, and hard while staying 100% legal', () => {
    let state: GameState = createMatch({ mode: 'zhongguai', seed: 9123 });
    let easyNormalDisagreements = 0;
    let normalHardDisagreements = 0;
    let easyHardDisagreements = 0;
    let inspectedViews = 0;

    while (state.phase === 'playing' && inspectedViews < 30) {
      const seat = state.currentTurnSeat;
      const view = toPlayerView(state, seat);
      const easyAction = decideBotAction(view, 'easy', 808 + inspectedViews);
      const normalAction = decideBotAction(view, 'normal', 808 + inspectedViews);
      const hardAction = decideBotAction(view, 'hard', 808 + inspectedViews);

      expectOk(applyAction(state, easyAction));
      expectOk(applyAction(state, normalAction));
      const next = expectOk(applyAction(state, hardAction));

      const easyKey = JSON.stringify(easyAction);
      const normalKey = JSON.stringify(normalAction);
      const hardKey = JSON.stringify(hardAction);
      if (easyKey !== normalKey) {
        easyNormalDisagreements += 1;
      }
      if (normalKey !== hardKey) {
        normalHardDisagreements += 1;
      }
      if (easyKey !== hardKey) {
        easyHardDisagreements += 1;
      }

      inspectedViews += 1;
      state = next;
    }

    expect(inspectedViews).toBeGreaterThanOrEqual(20);
    expect(easyNormalDisagreements).toBeGreaterThanOrEqual(1);
    expect(normalHardDisagreements).toBeGreaterThanOrEqual(1);
    expect(easyHardDisagreements).toBeGreaterThanOrEqual(1);
  });
});
