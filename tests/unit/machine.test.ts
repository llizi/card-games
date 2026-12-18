import { describe, expect, it, vi } from 'vitest';
import * as engine from '../../src/engine';
import {
  applyAction,
  comparePlays,
  createDeck,
  createMatch,
  findBeatingPlays,
  getEligibleTributeCards,
  getHintPlays,
  toPlayerView,
  type ActionError,
  type ActionErrorCode,
  type Card,
  type GameAction,
  type GameState,
  type GuailuziMode,
  type PlayingPhaseState,
  type RegularRank,
  type Result,
  type RuleOptions,
  type SeatIndex,
  type Suit,
} from '../../src/engine';

interface RuntimeActionDispatcher {
  dispatch(state: GameState, action: unknown): Result<GameState, ActionError>;
}

const runtimeDispatcher: RuntimeActionDispatcher = {
  dispatch: applyAction,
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

function expectErr(result: Result<GameState, ActionError>, expectedCode: ActionErrorCode): void {
  expect(result.ok).toBe(false);
  if (result.ok) {
    throw new Error(`Expected error ${expectedCode}, got ok`);
  }
  expect(result.error.code).toBe(expectedCode);
  expect(result.error.message.length).toBeGreaterThan(0);
}

function assertFullConservation(state: GameState): void {
  const expectedIds = new Set(createDeck(state.config.mode).map((c) => c.id));
  const seen: string[] = [];
  for (const hand of state.hands) {
    for (const card of hand) {
      seen.push(card.id);
    }
  }
  if (state.phase === 'tribute') {
    for (const rec of state.tribute.submitted) {
      seen.push(rec.card.id);
    }
  }
  for (const card of state.playedCards) {
    seen.push(card.id);
  }
  expect(seen).toHaveLength(state.config.totalCards);
  expect(new Set(seen)).toEqual(expectedIds);
  expect(state.trumpRank).toBe(state.teamLevels[state.dealerTeam]);
}

function makeControlledPlayingState(params: {
  mode: GuailuziMode;
  hands: readonly (readonly Card[])[];
  currentTurnSeat?: SeatIndex;
  finishOrder?: readonly SeatIndex[];
  options?: Partial<RuleOptions>;
  trumpRank?: RegularRank;
  dealerTeam?: 0 | 1;
  teamLevels?: readonly [RegularRank, RegularRank];
}): PlayingPhaseState {
  const base = createMatch({
    mode: params.mode,
    seed: 101,
    dealerTeam: params.dealerTeam ?? 0,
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
  const playedCards = createDeck(params.mode).filter((c) => !usedIds.has(c.id));
  const dealerTeam = params.dealerTeam ?? 0;
  const teamLevels = params.teamLevels ?? [2, 2];
  const trumpRank = params.trumpRank ?? teamLevels[dealerTeam];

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

function assertZeroHiddenLeakage(state: GameState): void {
  const seats: readonly SeatIndex[] =
    state.config.playerCount === 6 ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 3];

  for (const viewer of seats) {
    const view = toPlayerView(state, viewer);
    expect('matchSeed' in view).toBe(false);
    expect('roundSeed' in view).toBe(false);
    expect('hands' in view).toBe(false);
    expect(view.hand).toEqual(state.hands[viewer]);

    const publiclyVisibleOtherCardIds = new Set<string>();
    for (const played of state.playedCards) {
      publiclyVisibleOtherCardIds.add(played.id);
    }
    if (state.phase === 'tribute') {
      for (const rec of state.tribute.submitted) {
        publiclyVisibleOtherCardIds.add(rec.card.id);
      }
    }
    if (state.phase === 'return_tribute') {
      for (const entry of state.tribute.pendingReturns) {
        publiclyVisibleOtherCardIds.add(entry.tributeCard.id);
      }
      for (const swap of state.tribute.completedSwaps) {
        publiclyVisibleOtherCardIds.add(swap.tributeCard.id);
        if (viewer === swap.giverSeat || viewer === swap.recipientSeat) {
          publiclyVisibleOtherCardIds.add(swap.returnCard.id);
        }
      }
    }
    for (const swap of state.roundTributeSwaps) {
      publiclyVisibleOtherCardIds.add(swap.tributeCard.id);
      if (viewer === swap.giverSeat || viewer === swap.recipientSeat) {
        publiclyVisibleOtherCardIds.add(swap.returnCard.id);
      }
    }

    const serialized = JSON.stringify(view);
    for (const otherSeat of seats) {
      if (otherSeat === viewer) continue;
      for (const card of state.hands[otherSeat] ?? []) {
        if (!publiclyVisibleOtherCardIds.has(card.id)) {
          expect(serialized).not.toContain(`"${card.id}"`);
        }
      }
    }
  }
}

describe('engine/machine', () => {
  describe('createMatch and validation (F13)', () => {
    it.each<GuailuziMode>(['daguai', 'zhongguai'])(
      'creates deterministic, sorted, card-conserved initial state for %s without Math.random',
      (mode) => {
        const randomSpy = vi.spyOn(Math, 'random');
        const stateA = createMatch({ mode, seed: 2026 });
        const stateB = createMatch({ mode, seed: 2026 });

        expect(stateA).toEqual(stateB);
        expect(stateA.phase).toBe('playing');
        expect(stateA.roundNumber).toBe(1);
        expect(stateA.dealerTeam).toBe(0);
        expect(stateA.teamLevels).toEqual([2, 2]);
        expect(stateA.trumpRank).toBe(2);
        expect(stateA.currentTurnSeat).toBe(0);
        expect(stateA.trick).toBeNull();
        expect(stateA.tribute).toBeNull();
        expect(stateA.lastRoundOutcome).toBeNull();
        expect(stateA.winnerTeam).toBeNull();
        expect(stateA.hands).toHaveLength(stateA.config.playerCount);
        for (const hand of stateA.hands) {
          expect(hand).toHaveLength(27);
        }
        assertFullConservation(stateA);

        const dealerTeam1 = createMatch({
          mode,
          seed: 2026,
          dealerTeam: 1,
          preset: 'shanghai_tv',
          options: { cardCountVisibility: 'always_visible' },
        });
        expect(dealerTeam1.dealerTeam).toBe(1);
        expect(dealerTeam1.currentTurnSeat).toBe(1);
        expect(dealerTeam1.options.upgradeMode).toBe('shanghai_tv');
        expect(dealerTeam1.options.targetLevel).toBe(5);
        expect(dealerTeam1.options.cardCountVisibility).toBe('always_visible');

        expect(randomSpy).not.toHaveBeenCalled();
        randomSpy.mockRestore();
      },
    );

    it('throws descriptive Chinese Error on invalid match configuration', () => {
      expect(() => createMatch({ mode: 'daguai', seed: Number.NaN })).toThrow(Error);
      expect(() => createMatch({ mode: 'zhongguai', seed: 1.5 })).toThrow(Error);
      expect(() =>
        createMatch({ mode: 'daguai', seed: Number.POSITIVE_INFINITY }),
      ).toThrow(Error);
    });
  });

  describe('trick loop, strict beating, pass & re-enter, and error codes (F13)', () => {
    it('supports all 4 legal roads (1/2/3/5 with wildcards), strict beating, pass & re-enter, and trick clearing', () => {
      const state = makeControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [
            reg('spades', 4, 0),
            reg('hearts', 4, 0),
            reg('clubs', 6, 0),
            reg('spades', 10, 0),
            reg('hearts', 11, 0),
            reg('clubs', 12, 0),
            reg('diamonds', 13, 0),
            joker('small', 0),
          ],
          [
            reg('hearts', 8, 0),
            reg('clubs', 8, 0),
            reg('spades', 14, 0),
            reg('hearts', 14, 0),
            reg('clubs', 3, 0),
            reg('diamonds', 3, 0),
          ],
          [
            reg('spades', 9, 0),
            reg('hearts', 9, 0),
            reg('clubs', 9, 0),
            reg('diamonds', 10, 0),
            reg('clubs', 10, 0),
          ],
          [reg('diamonds', 7, 0), reg('clubs', 7, 0), reg('spades', 5, 0)],
        ],
      });
      const beforeSnapshot = structuredClone(state);

      expectErr(applyAction(state, { type: 'play', seat: 4, cardIds: [] }), 'INVALID_SEAT');
      expectErr(applyAction(state, { type: 'pass', seat: 4 }), 'INVALID_SEAT');
      expectErr(applyAction(state, { type: 'pass', seat: 0 }), 'CANNOT_PASS_ON_LEAD');
      expectErr(
        applyAction(state, { type: 'play', seat: 1, cardIds: ['d0-hearts-8'] }),
        'NOT_YOUR_TURN',
      );
      expectErr(
        applyAction(state, { type: 'play', seat: 0, cardIds: ['d0-hearts-8'] }),
        'CARDS_NOT_IN_HAND',
      );
      expectErr(
        applyAction(state, {
          type: 'play',
          seat: 0,
          cardIds: ['d0-spades-4', 'd0-spades-4'],
        }),
        'CARDS_NOT_IN_HAND',
      );
      expectErr(applyAction(state, { type: 'play', seat: 0, cardIds: [] }), 'INVALID_CARD_COUNT');
      expectErr(
        applyAction(state, {
          type: 'play',
          seat: 0,
          cardIds: ['d0-spades-4', 'd0-hearts-4', 'd0-clubs-6', 'd0-spades-10'],
        }),
        'INVALID_CARD_COUNT',
      );
      expectErr(
        applyAction(state, {
          type: 'play',
          seat: 0,
          cardIds: ['d0-spades-4', 'd0-clubs-6'],
        }),
        'INVALID_PATTERN',
      );

      let cur: GameState = expectOk(
        applyAction(state, {
          type: 'play',
          seat: 0,
          cardIds: ['d0-spades-4', 'd0-hearts-4'],
        }),
      );
      expect(state).toEqual(beforeSnapshot);
      assertFullConservation(cur);
      expect(cur.currentTurnSeat).toBe(1);

      expectErr(
        applyAction(cur, { type: 'play', seat: 1, cardIds: ['d0-spades-14'] }),
        'ROAD_MISMATCH',
      );
      expectErr(
        applyAction(cur, {
          type: 'play',
          seat: 1,
          cardIds: ['d0-clubs-3', 'd0-diamonds-3'],
        }),
        'PLAY_TOO_WEAK',
      );

      cur = expectOk(applyAction(cur, { type: 'pass', seat: 1 }));
      expect(cur.currentTurnSeat).toBe(2);

      cur = expectOk(
        applyAction(cur, {
          type: 'play',
          seat: 2,
          cardIds: ['d0-spades-9', 'd0-hearts-9'],
        }),
      );
      expect(cur.phase).toBe('playing');
      if (cur.phase === 'playing') {
        expect(cur.trick?.passedSeats).toEqual([]);
        expect(cur.trick?.currentWinningSeat).toBe(2);
      }

      expectErr(
        applyAction(cur, {
          type: 'play',
          seat: 3,
          cardIds: ['d0-diamonds-7', 'd0-clubs-7'],
        }),
        'PLAY_TOO_WEAK',
      );
      cur = expectOk(applyAction(cur, { type: 'pass', seat: 3 }));
      cur = expectOk(applyAction(cur, { type: 'pass', seat: 0 }));

      expect(cur.currentTurnSeat).toBe(1);
      cur = expectOk(
        applyAction(cur, {
          type: 'play',
          seat: 1,
          cardIds: ['d0-spades-14', 'd0-hearts-14'],
        }),
      );
      expect(cur.currentTurnSeat).toBe(2);

      cur = expectOk(applyAction(cur, { type: 'pass', seat: 2 }));
      cur = expectOk(applyAction(cur, { type: 'pass', seat: 3 }));
      cur = expectOk(applyAction(cur, { type: 'pass', seat: 0 }));

      expect(cur.phase).toBe('playing');
      if (cur.phase === 'playing') {
        expect(cur.trick).toBeNull();
        expect(cur.completedTrickCount).toBe(1);
        expect(cur.currentTurnSeat).toBe(1);
      }
      assertFullConservation(cur);

      cur = expectOk(applyAction(cur, { type: 'play', seat: 1, cardIds: ['d0-clubs-3'] }));
      cur = expectOk(applyAction(cur, { type: 'pass', seat: 2 }));
      cur = expectOk(applyAction(cur, { type: 'play', seat: 3, cardIds: ['d0-spades-5'] }));
      cur = expectOk(applyAction(cur, { type: 'play', seat: 0, cardIds: ['d0-clubs-6'] }));
      cur = expectOk(applyAction(cur, { type: 'pass', seat: 1 }));
      cur = expectOk(applyAction(cur, { type: 'pass', seat: 2 }));
      cur = expectOk(applyAction(cur, { type: 'pass', seat: 3 }));
      expect(cur.currentTurnSeat).toBe(0);

      cur = expectOk(
        applyAction(cur, {
          type: 'play',
          seat: 0,
          cardIds: [
            'd0-spades-10',
            'd0-hearts-11',
            'd0-clubs-12',
            'd0-diamonds-13',
            'd0-joker-small',
          ],
        }),
      );
      expect(cur.phase).toBe('playing');
      if (cur.phase === 'playing') {
        expect(cur.trick?.road).toBe(5);
        expect(cur.hands[0]).toHaveLength(0);
        expect(cur.finishOrder).toEqual([0]);
      }

      const tripleState = makeControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [reg('spades', 6, 0), reg('hearts', 6, 0), reg('clubs', 6, 0), reg('diamonds', 3, 0)],
          [reg('spades', 9, 0), reg('hearts', 9, 0), joker('small', 0), reg('clubs', 4, 0)],
          [reg('spades', 5, 0), reg('hearts', 5, 0)],
          [reg('clubs', 7, 0), reg('diamonds', 7, 0)],
        ],
      });
      let tripleCur = expectOk(
        applyAction(tripleState, {
          type: 'play',
          seat: 0,
          cardIds: ['d0-spades-6', 'd0-hearts-6', 'd0-clubs-6'],
        }),
      );
      expect(tripleCur.phase).toBe('playing');
      if (tripleCur.phase === 'playing') {
        expect(tripleCur.trick?.road).toBe(3);
      }
      tripleCur = expectOk(
        applyAction(tripleCur, {
          type: 'play',
          seat: 1,
          cardIds: ['d0-spades-9', 'd0-hearts-9', 'd0-joker-small'],
        }),
      );
      expect(tripleCur.phase).toBe('playing');
      if (tripleCur.phase === 'playing') {
        expect(tripleCur.trick?.currentWinningSeat).toBe(1);
        expect(tripleCur.trick?.road).toBe(3);
      }
    });

    it('rejects equal-power plays with PLAY_TOO_WEAK and skips finished seats', () => {
      const state = makeControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [],
          [reg('spades', 8, 0), reg('clubs', 9, 0)],
          [reg('hearts', 8, 0), reg('diamonds', 10, 0)],
          [reg('clubs', 5, 0), reg('spades', 6, 0)],
        ],
        currentTurnSeat: 1,
        finishOrder: [0],
      });

      const afterPlay1 = expectOk(
        applyAction(state, { type: 'play', seat: 1, cardIds: ['d0-spades-8'] }),
      );
      expect(afterPlay1.currentTurnSeat).toBe(2);
      expectErr(
        applyAction(afterPlay1, { type: 'play', seat: 2, cardIds: ['d0-hearts-8'] }),
        'PLAY_TOO_WEAK',
      );

      const afterPass2 = expectOk(applyAction(afterPlay1, { type: 'pass', seat: 2 }));
      expect(afterPass2.currentTurnSeat).toBe(3);

      const afterPass3 = expectOk(applyAction(afterPass2, { type: 'pass', seat: 3 }));
      expect(afterPass3.phase).toBe('playing');
      if (afterPass3.phase === 'playing') {
        expect(afterPass3.trick).toBeNull();
        expect(afterPass3.currentTurnSeat).toBe(1);
      }
    });
  });

  describe('jiefeng (接风) and immediate round termination (F14)', () => {
    it('transfers lead to next unfinished seat in next_seat mode and next unfinished teammate in teammate mode', () => {
      const modes: readonly ('next_seat' | 'teammate')[] = ['next_seat', 'teammate'];
      const passingSeats: readonly SeatIndex[] = [1, 2, 3, 4, 5];
      for (const jiefengMode of modes) {
        const state = makeControlledPlayingState({
          mode: 'daguai',
          options: { jiefengMode },
          hands: [
            [joker('big', 0)],
            [reg('spades', 3, 0), reg('hearts', 4, 0)],
            [reg('clubs', 5, 0), reg('diamonds', 6, 0)],
            [reg('spades', 7, 0), reg('hearts', 8, 0)],
            [reg('clubs', 9, 0), reg('diamonds', 10, 0)],
            [reg('spades', 11, 0), reg('hearts', 12, 0)],
          ],
        });

        let cur = expectOk(
          applyAction(state, { type: 'play', seat: 0, cardIds: ['d0-joker-big'] }),
        );
        expect(cur.phase).toBe('playing');
        expect(cur.finishOrder).toEqual([0]);
        expect(cur.currentTurnSeat).toBe(1);

        for (const seat of passingSeats) {
          cur = expectOk(applyAction(cur, { type: 'pass', seat }));
        }

        expect(cur.phase).toBe('playing');
        if (cur.phase === 'playing') {
          expect(cur.trick).toBeNull();
          expect(cur.completedTrickCount).toBe(1);
          expect(cur.currentTurnSeat).toBe(jiefengMode === 'next_seat' ? 1 : 2);
        }
      }
    });

    it('cancels jiefeng if a non-finishing seat beats the emptying play, and anchors jiefeng on the last emptying raiser for chained empty-hand raises', () => {
      const beatenSetup = makeControlledPlayingState({
        mode: 'zhongguai',
        options: { jiefengMode: 'teammate' },
        hands: [
          [reg('spades', 9, 0)],
          [reg('hearts', 10, 0), reg('clubs', 3, 0)],
          [reg('diamonds', 5, 0), reg('clubs', 6, 0)],
          [reg('spades', 4, 0), reg('hearts', 7, 0)],
        ],
      });

      let beaten = expectOk(
        applyAction(beatenSetup, { type: 'play', seat: 0, cardIds: ['d0-spades-9'] }),
      );
      beaten = expectOk(
        applyAction(beaten, { type: 'play', seat: 1, cardIds: ['d0-hearts-10'] }),
      );
      beaten = expectOk(applyAction(beaten, { type: 'pass', seat: 2 }));
      beaten = expectOk(applyAction(beaten, { type: 'pass', seat: 3 }));
      expect(beaten.phase).toBe('playing');
      expect(beaten.currentTurnSeat).toBe(1);

      const modes: readonly ('next_seat' | 'teammate')[] = ['next_seat', 'teammate'];
      const chainedPassers: readonly SeatIndex[] = [2, 3, 4, 5];
      for (const jiefengMode of modes) {
        const chainedSetup = makeControlledPlayingState({
          mode: 'daguai',
          options: { jiefengMode },
          hands: [
            [reg('spades', 9, 0)],
            [reg('hearts', 14, 0)],
            [reg('clubs', 5, 0), reg('diamonds', 6, 0)],
            [reg('spades', 7, 0), reg('hearts', 8, 0)],
            [reg('clubs', 4, 0), reg('diamonds', 10, 0)],
            [reg('spades', 3, 0), reg('hearts', 11, 0)],
          ],
        });

        let chained = expectOk(
          applyAction(chainedSetup, { type: 'play', seat: 0, cardIds: ['d0-spades-9'] }),
        );
        chained = expectOk(
          applyAction(chained, { type: 'play', seat: 1, cardIds: ['d0-hearts-14'] }),
        );
        expect(chained.finishOrder).toEqual([0, 1]);
        expect(chained.currentTurnSeat).toBe(2);

        for (const seat of chainedPassers) {
          chained = expectOk(applyAction(chained, { type: 'pass', seat }));
        }

        expect(chained.phase).toBe('playing');
        expect(chained.currentTurnSeat).toBe(jiefengMode === 'next_seat' ? 2 : 3);
      }
    });

    it('terminates the round immediately when the last unfinished member of a team empties their hand', () => {
      const decisiveSetup = makeControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [],
          [reg('spades', 5, 0), reg('hearts', 6, 0)],
          [reg('clubs', 10, 0)],
          [reg('diamonds', 7, 0), reg('clubs', 8, 0)],
        ],
        currentTurnSeat: 2,
        finishOrder: [0],
        dealerTeam: 0,
        teamLevels: [2, 2],
      });

      const ended = expectOk(
        applyAction(decisiveSetup, { type: 'play', seat: 2, cardIds: ['d0-clubs-10'] }),
      );
      expect(ended.phase).toBe('round_over');
      expect(ended.currentTurnSeat).toBeNull();
      expect(ended.trick).toBeNull();
      expect(ended.finishOrder).toEqual([0, 2]);
      expect(ended.hands[1]).toHaveLength(2);
      expect(ended.hands[3]).toHaveLength(2);
      expect(ended.teamLevels).toEqual([4, 2]);
      expect(ended.dealerTeam).toBe(0);
      expect(ended.trumpRank).toBe(4);
      expect(ended.completedTrickCount).toBe(1);
      assertFullConservation(ended);

      expectErr(
        applyAction(ended, { type: 'play', seat: 1, cardIds: ['d0-spades-5'] }),
        'INVALID_PHASE',
      );
      expectErr(applyAction(ended, { type: 'pass', seat: 1 }), 'INVALID_PHASE');
    });
  });

  describe('multi-round lifecycle: decisive -> tribute, draw -> playing, and match_over (F13, F15, F16)', () => {
    it('transitions decisive round_over -> tribute -> return_tribute -> playing with new trumpRank and derived seed', () => {
      const setup = makeControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [],
          [reg('spades', 5, 0)],
          [reg('clubs', 10, 0)],
          [reg('diamonds', 7, 0)],
        ],
        currentTurnSeat: 2,
        finishOrder: [0],
      });

      expectErr(applyAction(setup, { type: 'start_next_round' }), 'INVALID_PHASE');

      const roundOver = expectOk(
        applyAction(setup, { type: 'play', seat: 2, cardIds: ['d0-clubs-10'] }),
      );
      expect(roundOver.phase).toBe('round_over');

      const nextRoundA = expectOk(applyAction(roundOver, { type: 'start_next_round' }));
      const nextRoundB = expectOk(applyAction(roundOver, { type: 'start_next_round' }));
      expect(nextRoundA).toEqual(nextRoundB);
      expect(nextRoundA.phase).toBe('tribute');
      expect(nextRoundA.roundNumber).toBe(2);
      expect(nextRoundA.teamLevels).toEqual([4, 2]);
      expect(nextRoundA.dealerTeam).toBe(0);
      expect(nextRoundA.trumpRank).toBe(4);
      expect(nextRoundA.roundSeed).not.toBe(roundOver.roundSeed);
      assertFullConservation(nextRoundA);
      assertZeroHiddenLeakage(nextRoundA);

      const withExplicitSeed = expectOk(
        applyAction(roundOver, { type: 'start_next_round', seed: 9999 }),
      );
      expect(withExplicitSeed.roundSeed).toBe(9999);

      expectErr(applyAction(roundOver, { type: 'ask_card_count', seat: 0 }), 'INVALID_PHASE');
      expectErr(applyAction(nextRoundA, { type: 'start_next_round' }), 'INVALID_PHASE');
      expectErr(applyAction(nextRoundA, { type: 'ask_card_count', seat: 0 }), 'INVALID_PHASE');
      expectErr(applyAction(nextRoundA, { type: 'play', seat: 0, cardIds: [] }), 'INVALID_PHASE');
      expectErr(applyAction(nextRoundA, { type: 'pass', seat: 0 }), 'INVALID_PHASE');

      let cur: GameState = nextRoundA;
      while (cur.phase === 'tribute') {
        const seat = cur.currentTurnSeat;
        const eligible = getEligibleTributeCards(
          cur.hands[seat] ?? [],
          cur.trumpRank,
          cur.config.tributeExcludesJokers,
        );
        const card = eligible[0];
        if (card === undefined) throw new Error('Expected eligible tribute card');
        cur = expectOk(applyAction(cur, { type: 'submit_tribute', seat, cardId: card.id }));
        assertFullConservation(cur);
        assertZeroHiddenLeakage(cur);
      }

      expect(cur.phase).toBe('return_tribute');
      expectErr(applyAction(cur, { type: 'start_next_round' }), 'INVALID_PHASE');
      expectErr(applyAction(cur, { type: 'ask_card_count', seat: 0 }), 'INVALID_PHASE');
      expectErr(applyAction(cur, { type: 'play', seat: 0, cardIds: [] }), 'INVALID_PHASE');
      expectErr(applyAction(cur, { type: 'pass', seat: 0 }), 'INVALID_PHASE');

      while (cur.phase === 'return_tribute') {
        const seat = cur.currentTurnSeat;
        const card = cur.hands[seat]?.[cur.hands[seat].length - 1];
        if (card === undefined) throw new Error('Expected card for return tribute');
        cur = expectOk(
          applyAction(cur, { type: 'submit_return_tribute', seat, cardId: card.id }),
        );
        assertFullConservation(cur);
        assertZeroHiddenLeakage(cur);
      }

      expect(cur.phase).toBe('playing');
      expect(cur.currentTurnSeat).toBe(0);
      expect(cur.roundTributeSwaps).toHaveLength(2);
      assertFullConservation(cur);
      assertZeroHiddenLeakage(cur);
    });

    it('skips tribute completely after a draw (平局) round and hands dealer + lead to 头家', () => {
      const drawSetup = makeControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [reg('spades', 5, 0)],
          [],
          [reg('clubs', 6, 0)],
          [reg('diamonds', 10, 0)],
        ],
        currentTurnSeat: 3,
        finishOrder: [0, 1],
        dealerTeam: 0,
        teamLevels: [3, 4],
      });
      const drawRealSetup: PlayingPhaseState = {
        ...drawSetup,
        hands: [
          [],
          [],
          [reg('clubs', 6, 0), reg('spades', 5, 0)],
          [reg('diamonds', 10, 0)],
        ],
      };

      const roundOver = expectOk(
        applyAction(drawRealSetup, { type: 'play', seat: 3, cardIds: ['d0-diamonds-10'] }),
      );
      expect(roundOver.phase).toBe('round_over');
      if (roundOver.phase === 'round_over') {
        expect(roundOver.lastRoundOutcome.isDraw).toBe(true);
        expect(roundOver.teamLevels).toEqual([3, 4]);
        expect(roundOver.dealerTeam).toBe(0);
        expect(roundOver.trumpRank).toBe(3);
      }

      const nextRound = expectOk(applyAction(roundOver, { type: 'start_next_round', seed: 777 }));
      expect(nextRound.phase).toBe('playing');
      expect(nextRound.tribute).toBeNull();
      expect(nextRound.roundTributeSwaps).toEqual([]);
      expect(nextRound.currentTurnSeat).toBe(0);
      expect(nextRound.dealerTeam).toBe(0);
      expect(nextRound.teamLevels).toEqual([3, 4]);
      expect(nextRound.trumpRank).toBe(3);
      assertFullConservation(nextRound);
    });

    it('transitions directly to match_over on victory and rejects start_next_round', () => {
      const singleRoundSetup = makeControlledPlayingState({
        mode: 'zhongguai',
        options: { targetLevel: 'single_round' },
        hands: [
          [],
          [reg('spades', 5, 0)],
          [reg('clubs', 10, 0)],
          [reg('diamonds', 7, 0)],
        ],
        currentTurnSeat: 2,
        finishOrder: [0],
      });

      const matchOver = expectOk(
        applyAction(singleRoundSetup, { type: 'play', seat: 2, cardIds: ['d0-clubs-10'] }),
      );
      expect(matchOver.phase).toBe('match_over');
      expect(matchOver.winnerTeam).toBe(0);
      expect(matchOver.currentTurnSeat).toBeNull();
      assertFullConservation(matchOver);
      assertZeroHiddenLeakage(matchOver);

      expectErr(applyAction(matchOver, { type: 'start_next_round' }), 'INVALID_PHASE');
      expectErr(applyAction(matchOver, { type: 'ask_card_count', seat: 0 }), 'INVALID_PHASE');
    });

    it.each<GuailuziMode>(['daguai', 'zhongguai'])(
      'plays a complete deterministic multi-round %s match to match_over with zero Math.random calls',
      (mode) => {
        const randomSpy = vi.spyOn(Math, 'random');
        let state: GameState = createMatch({
          mode,
          seed: mode === 'daguai' ? 303 : 404,
          options: {
            upgradeMode: 'traditional',
            targetLevel: 5,
            mustPlayTargetLevel: true,
          },
        });

        let steps = 0;
        let sawTribute = false;
        let sawReturnTribute = false;
        let sawRoundOver = false;

        while (state.phase !== 'match_over' && steps < 4000) {
          steps += 1;
          let action: GameAction;

          if (state.phase === 'round_over') {
            sawRoundOver = true;
            action = { type: 'start_next_round' };
          } else if (state.phase === 'tribute') {
            sawTribute = true;
            const seat = state.currentTurnSeat;
            const eligible = getEligibleTributeCards(
              state.hands[seat] ?? [],
              state.trumpRank,
              state.config.tributeExcludesJokers,
            );
            const card = eligible[0];
            if (card === undefined) throw new Error('Expected eligible tribute card');
            action = { type: 'submit_tribute', seat, cardId: card.id };
          } else if (state.phase === 'return_tribute') {
            sawReturnTribute = true;
            const seat = state.currentTurnSeat;
            const hand = state.hands[seat] ?? [];
            const card = hand[hand.length - 1];
            if (card === undefined) throw new Error('Expected return card');
            action = { type: 'submit_return_tribute', seat, cardId: card.id };
          } else {
            const seat = state.currentTurnSeat;
            const hand = state.hands[seat] ?? [];
            const hints = getHintPlays(
              hand,
              state.trick?.currentWinningPlay ?? null,
              state.trumpRank,
              state.options,
            );
            const chosen = hints[0];
            action =
              chosen !== undefined
                ? { type: 'play', seat, cardIds: chosen.cards.map((c) => c.id) }
                : { type: 'pass', seat };
          }

          state = expectOk(applyAction(state, action));
          assertFullConservation(state);
        }

        expect(state.phase).toBe('match_over');
        expect(state.winnerTeam === 0 || state.winnerTeam === 1).toBe(true);
        expect(sawRoundOver).toBe(true);
        expect(sawTribute).toBe(true);
        expect(sawReturnTribute).toBe(true);
        assertZeroHiddenLeakage(state);
        expect(randomSpy).not.toHaveBeenCalled();
        randomSpy.mockRestore();
      },
    );
  });

  describe('hand-count reporting (问牌/报牌, F17) and masked PlayerView (F13)', () => {
    it('enforces strict_10 boundary (11 masked vs 10 visible) in both toPlayerView and ask_card_count, preserving turn and trick', () => {
      const deck = createDeck('zhongguai');
      const state = makeControlledPlayingState({
        mode: 'zhongguai',
        options: { cardCountVisibility: 'strict_10' },
        hands: [
          deck.slice(0, 12),
          deck.slice(12, 23),
          deck.slice(23, 33),
          [],
        ],
        currentTurnSeat: 0,
        finishOrder: [3],
      });

      const viewSeat0 = toPlayerView(state, 0);
      expect(viewSeat0.seats.map((s) => s.visibleCardCount)).toEqual([12, null, 10, 0]);
      expect(viewSeat0.seats[3]?.isFinished).toBe(true);
      expect(viewSeat0.seats[3]?.finishRank).toBe(1);

      const askAllOffTurn = expectOk(
        applyAction(state, { type: 'ask_card_count', seat: 2 }),
      );
      expect(askAllOffTurn.currentTurnSeat).toBe(0);
      expect(askAllOffTurn.lastCardCountReports).toEqual([
        { askerSeat: 2, targetSeat: 0, reportedCount: null, isTenOrLess: false },
        { askerSeat: 2, targetSeat: 1, reportedCount: null, isTenOrLess: false },
        { askerSeat: 2, targetSeat: 3, reportedCount: 0, isTenOrLess: true },
      ]);

      const askSeat1 = expectOk(
        applyAction(state, { type: 'ask_card_count', seat: 0, targetSeat: 1 }),
      );
      expect(askSeat1.lastCardCountReports).toEqual([
        { askerSeat: 0, targetSeat: 1, reportedCount: null, isTenOrLess: false },
      ]);

      const askSeat2 = expectOk(
        applyAction(state, { type: 'ask_card_count', seat: 0, targetSeat: 2 }),
      );
      expect(askSeat2.lastCardCountReports).toEqual([
        { askerSeat: 0, targetSeat: 2, reportedCount: 10, isTenOrLess: true },
      ]);

      const askSelfOver10 = expectOk(
        applyAction(state, { type: 'ask_card_count', seat: 0, targetSeat: 0 }),
      );
      expect(askSelfOver10.lastCardCountReports).toEqual([
        { askerSeat: 0, targetSeat: 0, reportedCount: null, isTenOrLess: false },
      ]);

      expectErr(applyAction(state, { type: 'ask_card_count', seat: 4 }), 'INVALID_SEAT');
      expectErr(
        applyAction(state, { type: 'ask_card_count', seat: 0, targetSeat: 5 }),
        'INVALID_SEAT',
      );
    });

    it('exposes exact counts in always_visible mode while accurately computing isTenOrLess', () => {
      const deck = createDeck('zhongguai');
      const state = makeControlledPlayingState({
        mode: 'zhongguai',
        options: { cardCountVisibility: 'always_visible' },
        hands: [
          deck.slice(0, 11),
          deck.slice(11, 21),
          deck.slice(21, 26),
          deck.slice(26, 30),
        ],
      });

      const view = toPlayerView(state, 3);
      expect(view.seats.map((s) => s.visibleCardCount)).toEqual([11, 10, 5, 4]);

      const asked = expectOk(applyAction(state, { type: 'ask_card_count', seat: 3 }));
      expect(asked.lastCardCountReports).toEqual([
        { askerSeat: 3, targetSeat: 0, reportedCount: 11, isTenOrLess: false },
        { askerSeat: 3, targetSeat: 1, reportedCount: 10, isTenOrLess: true },
        { askerSeat: 3, targetSeat: 2, reportedCount: 5, isTenOrLess: true },
      ]);
    });

    it('rejects invalid viewerSeat with RangeError and defensively clones arrays in toPlayerView', () => {
      const state = createMatch({ mode: 'zhongguai', seed: 12 });
      expect(() => toPlayerView(state, 4)).toThrow(RangeError);
      expect(() => toPlayerView(state, 5)).toThrow(RangeError);

      assertZeroHiddenLeakage(state);

      const view = toPlayerView(state, 0);
      expect(view.hand).not.toBe(state.hands[0]);
      expect(view.finishOrder).not.toBe(state.finishOrder);
      expect(view.playedCards).not.toBe(state.playedCards);
      expect(view.teamLevels).not.toBe(state.teamLevels);
    });

    it('isolates GameState from deep mutations on PlayerView across options, config, cards, 1-card/2-card/3-card/5-card plays, lastActionInTrick, and reports', () => {
      const deck = createDeck('daguai');
      const card10Spades = reg('spades', 10, 0);
      const card3Spades = reg('spades', 3, 0);
      const reservedIds = new Set<string>([
        card10Spades.id,
        card3Spades.id,
        'd0-spades-4',
        'd0-spades-5',
        'd0-spades-7',
        'd0-spades-9',
        'd0-joker-small',
        'd0-hearts-3',
        'd0-clubs-4',
        'd0-diamonds-5',
        'd0-spades-6',
        'd0-hearts-7',
        'd1-hearts-8',
        'd1-clubs-8',
        'd1-diamonds-8',
        'd1-hearts-10',
        'd1-clubs-10',
      ]);
      const filler = deck.filter((c) => !reservedIds.has(c.id));

      const baseState = makeControlledPlayingState({
        mode: 'daguai',
        options: {
          cardCountVisibility: 'strict_10',
          jiefengMode: 'next_seat',
        },
        hands: [
          [
            card10Spades,
            reg('spades', 4, 0),
            reg('spades', 5, 0),
            reg('spades', 7, 0),
            reg('spades', 9, 0),
            joker('small', 0),
            ...filler.slice(0, 6),
          ],
          [
            card3Spades,
            reg('hearts', 3, 0),
            reg('clubs', 4, 0),
            reg('diamonds', 5, 0),
            reg('spades', 6, 0),
            reg('hearts', 7, 0),
            reg('hearts', 8, 1),
            reg('clubs', 8, 1),
            reg('diamonds', 8, 1),
            reg('hearts', 10, 1),
            reg('clubs', 10, 1),
            ...filler.slice(6, 7),
          ],
          filler.slice(7, 19),
          filler.slice(19, 31),
          filler.slice(31, 43),
          filler.slice(43, 55),
        ],
      });

      const withReports = expectOk(applyAction(baseState, { type: 'ask_card_count', seat: 0 }));
      const afterSingle = expectOk(
        applyAction(withReports, { type: 'play', seat: 0, cardIds: [card10Spades.id] }),
      );
      expect(afterSingle.phase).toBe('playing');
      if (afterSingle.phase !== 'playing' || afterSingle.trick === null) {
        throw new Error('Expected playing state with active 1-card trick');
      }
      const singleSnapshot = structuredClone(afterSingle);

      const singleView = toPlayerView(afterSingle, 1);
      expect(singleView.phase).toBe('playing');
      if (singleView.phase !== 'playing' || singleView.trick === null) {
        throw new Error('Expected playing view with active trick');
      }

      expect(Reflect.set(singleView.options, 'cardCountVisibility', 'always_visible')).toBe(true);
      expect(Reflect.set(singleView.options, 'jiefengMode', 'teammate')).toBe(true);
      expect(Reflect.set(singleView.config.seatTeams, 0, 1)).toBe(true);

      const firstHandCard = singleView.hand[0];
      const firstPlayedCard = singleView.playedCards[0];
      const firstTrickRecord = singleView.trick.plays[0];
      const seat0LastAction = singleView.seats[0]?.lastActionInTrick;
      const firstReport = singleView.lastCardCountReports[0];
      if (
        firstHandCard === undefined ||
        firstPlayedCard === undefined ||
        firstTrickRecord === undefined ||
        seat0LastAction === null ||
        seat0LastAction === undefined ||
        firstReport === undefined
      ) {
        throw new Error('Expected populated view elements for mutation test');
      }

      expect(seat0LastAction).not.toBe(firstTrickRecord);
      expect(Reflect.set(firstHandCard, 'id', 'CORRUPTED_HAND')).toBe(true);
      expect(Reflect.set(firstHandCard, 'rank', 14)).toBe(true);
      expect(Reflect.set(firstPlayedCard, 'id', 'CORRUPTED_PLAYED')).toBe(true);
      expect(Reflect.set(singleView.trick.currentWinningPlay, 'power', -999)).toBe(true);
      expect(
        Reflect.set(singleView.trick.currentWinningPlay.cards[0], 'id', 'CORRUPTED_WIN_CARD'),
      ).toBe(true);
      expect(Reflect.set(firstTrickRecord, 'kind', 'pass')).toBe(true);
      expect(Reflect.set(seat0LastAction, 'kind', 'pass')).toBe(true);
      expect(Reflect.set(firstReport, 'reportedCount', 99)).toBe(true);

      expect(afterSingle).toEqual(singleSnapshot);
      expect(toPlayerView(afterSingle, 2).seats[3]?.visibleCardCount).toBeNull();
      expectErr(
        applyAction(afterSingle, { type: 'play', seat: 1, cardIds: [card3Spades.id] }),
        'PLAY_TOO_WEAK',
      );

      const afterFiveCard = expectOk(
        applyAction(withReports, {
          type: 'play',
          seat: 0,
          cardIds: ['d0-spades-4', 'd0-spades-5', 'd0-spades-7', 'd0-spades-9', 'd0-joker-small'],
        }),
      );
      expect(afterFiveCard.phase).toBe('playing');
      if (
        afterFiveCard.phase !== 'playing' ||
        afterFiveCard.trick === null ||
        afterFiveCard.trick.currentWinningPlay.road !== 5
      ) {
        throw new Error('Expected active 5-card trick');
      }
      const fiveSnapshot = structuredClone(afterFiveCard);
      const seat1Hand = afterFiveCard.hands[1] ?? [];
      const beatersBefore = findBeatingPlays(
        seat1Hand,
        afterFiveCard.trick.currentWinningPlay,
        afterFiveCard.trumpRank,
        afterFiveCard.options,
      );
      expect(beatersBefore.length).toBeGreaterThan(0);

      const fiveView = toPlayerView(afterFiveCard, 1);
      expect(fiveView.phase).toBe('playing');
      if (
        fiveView.phase !== 'playing' ||
        fiveView.trick === null ||
        fiveView.trick.currentWinningPlay.road !== 5
      ) {
        throw new Error('Expected 5-card winning play in view');
      }
      const viewWinFive = fiveView.trick.currentWinningPlay;
      const origSub = afterFiveCard.trick.currentWinningPlay.substitutions[0];
      const viewSub = viewWinFive.substitutions[0];
      const viewFirstCard = viewWinFive.cards[0];
      const seat0FiveAction = fiveView.seats[0]?.lastActionInTrick;
      if (
        origSub === undefined ||
        viewSub === undefined ||
        viewFirstCard === undefined ||
        seat0FiveAction === null ||
        seat0FiveAction === undefined ||
        seat0FiveAction.kind !== 'play' ||
        seat0FiveAction.play.road !== 5
      ) {
        throw new Error('Expected 5-card wildcard substitution and lastActionInTrick');
      }

      expect('asSuit' in viewSub).toBe('asSuit' in origSub);
      expect(Reflect.set(viewWinFive.compareKey, 0, 99999)).toBe(true);
      expect(Reflect.set(viewFirstCard, 'id', 'CORRUPTED_5CARD')).toBe(true);
      expect(Reflect.set(viewWinFive.cards, 'length', 0)).toBe(true);
      expect(Reflect.set(viewSub, 'cardId', 'CORRUPTED_SUB')).toBe(true);
      expect(Reflect.set(viewWinFive.substitutions, 'length', 0)).toBe(true);
      expect(Reflect.set(seat0FiveAction.play.compareKey, 0, -777)).toBe(true);

      expect(afterFiveCard).toEqual(fiveSnapshot);
      const beatersAfter = findBeatingPlays(
        seat1Hand,
        afterFiveCard.trick.currentWinningPlay,
        afterFiveCard.trumpRank,
        afterFiveCard.options,
      );
      expect(beatersAfter).toEqual(beatersBefore);
      expectErr(
        applyAction(afterFiveCard, {
          type: 'play',
          seat: 1,
          cardIds: ['d0-hearts-3', 'd0-clubs-4', 'd0-diamonds-5', 'd0-spades-6', 'd0-hearts-7'],
        }),
        'PLAY_TOO_WEAK',
      );
      const strongerFlush = beatersAfter[0];
      if (strongerFlush !== undefined) {
        expect(
          comparePlays(strongerFlush, afterFiveCard.trick.currentWinningPlay, afterFiveCard.options),
        ).toBe(1);
      }

      const wildPairTripleState = makeControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [joker('big', 0), joker('small', 0), reg('spades', 9, 0), reg('hearts', 9, 0)],
          [reg('clubs', 9, 0), reg('diamonds', 9, 0), joker('small', 1), reg('spades', 3, 0)],
          [reg('hearts', 4, 0), reg('clubs', 5, 0)],
          [reg('diamonds', 6, 0), reg('spades', 7, 0)],
        ],
      });
      const afterWildPair = expectOk(
        applyAction(wildPairTripleState, {
          type: 'play',
          seat: 0,
          cardIds: ['d0-joker-big', 'd0-joker-small'],
        }),
      );
      if (
        afterWildPair.phase !== 'playing' ||
        afterWildPair.trick === null ||
        afterWildPair.trick.currentWinningPlay.road !== 2
      ) {
        throw new Error('Expected active 2-card wildcard trick');
      }
      const pairSnap = structuredClone(afterWildPair);
      const pairView = toPlayerView(afterWildPair, 1);
      if (
        pairView.phase !== 'playing' ||
        pairView.trick === null ||
        pairView.trick.currentWinningPlay.road !== 2
      ) {
        throw new Error('Expected 2-card wildcard trick in view');
      }
      const origPairSub = afterWildPair.trick.currentWinningPlay.substitutions[0];
      const viewPairSub = pairView.trick.currentWinningPlay.substitutions[0];
      if (origPairSub === undefined || viewPairSub === undefined) {
        throw new Error('Expected wildcard substitution for pair');
      }
      expect(origPairSub.asKind).toBe('small_joker');
      expect('asSuit' in viewPairSub).toBe(false);
      expect('asSuit' in viewPairSub).toBe('asSuit' in origPairSub);
      expect(Reflect.set(viewPairSub, 'cardId', 'CORRUPTED_PAIR_SUB')).toBe(true);
      expect(afterWildPair).toEqual(pairSnap);

      const wildTripleState = makeControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [reg('spades', 9, 0), reg('hearts', 9, 0), joker('small', 0), reg('clubs', 3, 0)],
          [reg('diamonds', 10, 0), reg('spades', 10, 0), reg('hearts', 10, 0), reg('clubs', 4, 0)],
          [reg('hearts', 5, 0), reg('clubs', 6, 0)],
          [reg('diamonds', 7, 0), reg('spades', 8, 0)],
        ],
      });
      const afterWildTriple = expectOk(
        applyAction(wildTripleState, {
          type: 'play',
          seat: 0,
          cardIds: ['d0-spades-9', 'd0-hearts-9', 'd0-joker-small'],
        }),
      );
      if (
        afterWildTriple.phase !== 'playing' ||
        afterWildTriple.trick === null ||
        afterWildTriple.trick.currentWinningPlay.road !== 3
      ) {
        throw new Error('Expected active 3-card wildcard trick');
      }
      const tripleSnap = structuredClone(afterWildTriple);
      const tripleView = toPlayerView(afterWildTriple, 1);
      if (
        tripleView.phase !== 'playing' ||
        tripleView.trick === null ||
        tripleView.trick.currentWinningPlay.road !== 3
      ) {
        throw new Error('Expected 3-card wildcard trick in view');
      }
      const origTripleSub = afterWildTriple.trick.currentWinningPlay.substitutions[0];
      const viewTripleSub = tripleView.trick.currentWinningPlay.substitutions[0];
      const viewTripleCard = tripleView.trick.currentWinningPlay.cards[0];
      if (
        origTripleSub === undefined ||
        viewTripleSub === undefined ||
        viewTripleCard === undefined
      ) {
        throw new Error('Expected wildcard substitution and card for triple');
      }
      expect(origTripleSub.asKind).toBe('regular');
      expect('asSuit' in viewTripleSub).toBe(false);
      expect('asSuit' in viewTripleSub).toBe('asSuit' in origTripleSub);
      expect(Reflect.set(viewTripleSub, 'cardId', 'CORRUPTED_TRIPLE_SUB')).toBe(true);
      expect(Reflect.set(viewTripleCard, 'id', 'CORRUPTED_TRIPLE_CARD')).toBe(true);
      expect(afterWildTriple).toEqual(tripleSnap);
    });

    it('enforces roundTributeSwaps privacy masking and deep-clone isolation in both round_over and match_over views', () => {
      const round1Setup = makeControlledPlayingState({
        mode: 'zhongguai',
        options: {
          upgradeMode: 'traditional',
          targetLevel: 5,
          mustPlayTargetLevel: true,
        },
        hands: [
          [],
          [reg('spades', 5, 0)],
          [reg('clubs', 10, 0)],
          [reg('diamonds', 7, 0)],
        ],
        currentTurnSeat: 2,
        finishOrder: [0],
        dealerTeam: 0,
        teamLevels: [3, 2],
      });

      const round1Over = expectOk(
        applyAction(round1Setup, { type: 'play', seat: 2, cardIds: ['d0-clubs-10'] }),
      );
      expect(round1Over.phase).toBe('round_over');

      let postTribute: GameState = expectOk(
        applyAction(round1Over, { type: 'start_next_round', seed: 505 }),
      );
      while (postTribute.phase === 'tribute') {
        const seat = postTribute.currentTurnSeat;
        const eligible = getEligibleTributeCards(
          postTribute.hands[seat] ?? [],
          postTribute.trumpRank,
          postTribute.config.tributeExcludesJokers,
        );
        const card = eligible[0];
        if (card === undefined) throw new Error('Expected eligible tribute card');
        postTribute = expectOk(
          applyAction(postTribute, { type: 'submit_tribute', seat, cardId: card.id }),
        );
      }
      while (postTribute.phase === 'return_tribute') {
        const seat = postTribute.currentTurnSeat;
        const hand = postTribute.hands[seat] ?? [];
        const card = hand[hand.length - 1];
        if (card === undefined) throw new Error('Expected return tribute card');
        postTribute = expectOk(
          applyAction(postTribute, { type: 'submit_return_tribute', seat, cardId: card.id }),
        );
      }

      expect(postTribute.phase).toBe('playing');
      expect(postTribute.roundTributeSwaps).toHaveLength(2);
      if (postTribute.phase !== 'playing') {
        throw new Error('Expected playing phase after tribute');
      }

      const swap0 = postTribute.roundTributeSwaps[0];
      const swap1 = postTribute.roundTributeSwaps[1];
      if (swap0 === undefined || swap1 === undefined) {
        throw new Error('Expected 2 tribute swaps');
      }
      const privateReturnIds = new Set<string>([swap0.returnCard.id, swap1.returnCard.id]);
      const seat2NonReturn = postTribute.hands[2]?.find((c) => !privateReturnIds.has(c.id));
      const seat3NonReturn = postTribute.hands[3]?.find((c) => !privateReturnIds.has(c.id));
      if (seat2NonReturn === undefined || seat3NonReturn === undefined) {
        throw new Error('Expected non-return cards in seats 2 and 3');
      }

      const returnForSeat0 = swap0.recipientSeat === 0 ? swap0.returnCard : swap1.returnCard;
      const returnForSeat2 = swap0.recipientSeat === 2 ? swap0.returnCard : swap1.returnCard;
      const returnForSeat1 = swap0.giverSeat === 1 ? swap0.returnCard : swap1.returnCard;
      const returnForSeat3 = swap0.giverSeat === 3 ? swap0.returnCard : swap1.returnCard;

      const usedForRoundOver = new Set<string>([
        seat3NonReturn.id,
        returnForSeat0.id,
        returnForSeat2.id,
      ]);
      const roundOverSetup: PlayingPhaseState = {
        ...postTribute,
        hands: [[returnForSeat0], [], [returnForSeat2], [seat3NonReturn]],
        finishOrder: [1],
        currentTurnSeat: 3,
        playedCards: createDeck('zhongguai').filter((c) => !usedForRoundOver.has(c.id)),
      };
      const roundOverWithSwaps = expectOk(
        applyAction(roundOverSetup, { type: 'play', seat: 3, cardIds: [seat3NonReturn.id] }),
      );
      expect(roundOverWithSwaps.phase).toBe('round_over');

      const usedForMatchOver = new Set<string>([
        seat2NonReturn.id,
        returnForSeat1.id,
        returnForSeat3.id,
      ]);
      const matchOverSetup: PlayingPhaseState = {
        ...postTribute,
        hands: [[], [returnForSeat1], [seat2NonReturn], [returnForSeat3]],
        finishOrder: [0],
        currentTurnSeat: 2,
        playedCards: createDeck('zhongguai').filter((c) => !usedForMatchOver.has(c.id)),
      };
      const matchOverWithSwaps = expectOk(
        applyAction(matchOverSetup, { type: 'play', seat: 2, cardIds: [seat2NonReturn.id] }),
      );
      expect(matchOverWithSwaps.phase).toBe('match_over');

      const allFourSeats: readonly SeatIndex[] = [0, 1, 2, 3];
      for (const terminalState of [roundOverWithSwaps, matchOverWithSwaps]) {
        const snap = structuredClone(terminalState);
        for (const viewer of allFourSeats) {
          const view = toPlayerView(terminalState, viewer);
          expect(view.roundTributeSwaps).toHaveLength(2);
          const serialized = JSON.stringify(view);

          for (let i = 0; i < view.roundTributeSwaps.length; i += 1) {
            const publicSwap = view.roundTributeSwaps[i];
            const rawSwap = terminalState.roundTributeSwaps[i];
            if (publicSwap === undefined || rawSwap === undefined) {
              throw new Error('Expected matching swap entries');
            }
            const isParticipant =
              viewer === rawSwap.giverSeat || viewer === rawSwap.recipientSeat;
            if (isParticipant) {
              expect(publicSwap.returnCard?.id).toBe(rawSwap.returnCard.id);
              expect(Reflect.set(publicSwap.tributeCard, 'id', 'CORRUPTED_TERM_TRIB')).toBe(true);
              if (publicSwap.returnCard !== null) {
                expect(Reflect.set(publicSwap.returnCard, 'id', 'CORRUPTED_TERM_RET')).toBe(true);
              }
            } else {
              expect(publicSwap.returnCard).toBeNull();
              expect(serialized).not.toContain(`"${rawSwap.returnCard.id}"`);
            }
          }
        }
        expect(terminalState).toEqual(snap);
      }
    });

    it('guards applyAction against malformed runtime payloads and normalizes -0 seats to +0', () => {
      const state = makeControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [reg('spades', 4, 0), reg('hearts', 8, 0)],
          [reg('clubs', 5, 0), reg('diamonds', 9, 0)],
          [reg('spades', 6, 0), reg('hearts', 10, 0)],
          [reg('clubs', 7, 0), reg('diamonds', 11, 0)],
        ],
      });
      const snapshot = structuredClone(state);

      for (const invalidAction of [
        null,
        undefined,
        'play',
        42,
        [],
        {},
        { type: 'hack_win', seat: 0 },
      ]) {
        const res = runtimeDispatcher.dispatch(state, invalidAction);
        expectErr(res, 'INVALID_PHASE');
      }

      const sparseCardIds = new Array<unknown>(2);
      for (const badCardIds of [null, undefined, 'd0-spades-4', 123, {}, [123], [null], sparseCardIds]) {
        const res = runtimeDispatcher.dispatch(state, {
          type: 'play',
          seat: 0,
          cardIds: badCardIds,
        });
        expectErr(res, 'INVALID_CARD_COUNT');
      }

      expect(state).toEqual(snapshot);

      const negZeroSeat: SeatIndex = -0;
      const viewNegZero = toPlayerView(state, negZeroSeat);
      expect(Object.is(viewNegZero.viewerSeat, 0)).toBe(true);

      const afterAsk = expectOk(
        applyAction(state, {
          type: 'ask_card_count',
          seat: negZeroSeat,
          targetSeat: negZeroSeat,
        }),
      );
      const report0 = afterAsk.lastCardCountReports[0];
      expect(report0).toBeDefined();
      if (report0 !== undefined) {
        expect(Object.is(report0.askerSeat, 0)).toBe(true);
        expect(Object.is(report0.targetSeat, 0)).toBe(true);
      }

      const afterPlay0 = expectOk(
        applyAction(state, { type: 'play', seat: negZeroSeat, cardIds: ['d0-spades-4'] }),
      );
      expect(afterPlay0.phase).toBe('playing');
      if (afterPlay0.phase === 'playing' && afterPlay0.trick !== null) {
        expect(Object.is(afterPlay0.trick.leadSeat, 0)).toBe(true);
        expect(Object.is(afterPlay0.trick.currentWinningSeat, 0)).toBe(true);
        expect(Object.is(afterPlay0.trick.plays[0]?.seat, 0)).toBe(true);
      }

      let midTrick = expectOk(
        applyAction(afterPlay0, { type: 'play', seat: 1, cardIds: ['d0-clubs-5'] }),
      );
      midTrick = expectOk(applyAction(midTrick, { type: 'pass', seat: 2 }));
      midTrick = expectOk(applyAction(midTrick, { type: 'pass', seat: 3 }));
      expect(midTrick.phase).toBe('playing');
      const afterLead1 = expectOk(
        applyAction(
          makeControlledPlayingState({
            mode: 'zhongguai',
            hands: [
              [reg('spades', 4, 0), reg('hearts', 8, 0)],
              [reg('clubs', 5, 0), reg('diamonds', 9, 0)],
              [reg('spades', 6, 0), reg('hearts', 10, 0)],
              [reg('clubs', 7, 0), reg('diamonds', 11, 0)],
            ],
            currentTurnSeat: 1,
          }),
          { type: 'play', seat: 1, cardIds: ['d0-clubs-5'] },
        ),
      );
      let beforePass0 = expectOk(applyAction(afterLead1, { type: 'pass', seat: 2 }));
      beforePass0 = expectOk(applyAction(beforePass0, { type: 'play', seat: 3, cardIds: ['d0-clubs-7'] }));
      const afterPass0 = expectOk(applyAction(beforePass0, { type: 'pass', seat: negZeroSeat }));
      if (afterPass0.phase === 'playing' && afterPass0.trick !== null) {
        const passed0 = afterPass0.trick.passedSeats.find((s) => s === 0);
        const passRec0 = afterPass0.trick.plays[afterPass0.trick.plays.length - 1];
        expect(Object.is(passed0, 0)).toBe(true);
        expect(Object.is(passRec0?.seat, 0)).toBe(true);
      }
    });
  });

  describe('public engine barrel smoke test (src/engine/index.ts)', () => {
    it('exports all PROJECT.md section 3 public symbols and hides internal tribute helpers', () => {
      expect(engine.MODE_CONFIGS.daguai.playerCount).toBe(6);
      expect(engine.MODE_CONFIGS.zhongguai.playerCount).toBe(4);
      expect(engine.DAGUAI_CONFIG).toBe(engine.MODE_CONFIGS.daguai);
      expect(engine.ZHONGGUAI_CONFIG).toBe(engine.MODE_CONFIGS.zhongguai);
      expect(engine.RULE_PRESETS.traditional).toEqual(engine.DEFAULT_RULE_OPTIONS);
      expect(engine.RULE_PRESETS.shanghai_tv.upgradeMode).toBe('shanghai_tv');

      expect(typeof engine.createDeck).toBe('function');
      expect(typeof engine.dealHands).toBe('function');
      expect(typeof engine.effectiveRankPower).toBe('function');
      expect(typeof engine.sortHand).toBe('function');
      expect(typeof engine.evaluatePlay).toBe('function');
      expect(typeof engine.evaluateAllInterpretations).toBe('function');
      expect(typeof engine.comparePlays).toBe('function');
      expect(typeof engine.canBeat).toBe('function');
      expect(typeof engine.findBeatingPlays).toBe('function');
      expect(typeof engine.enumerateLeadPlays).toBe('function');
      expect(typeof engine.getHintPlays).toBe('function');
      expect(typeof engine.createMatch).toBe('function');
      expect(typeof engine.applyAction).toBe('function');
      expect(typeof engine.toPlayerView).toBe('function');

      expect(typeof engine.computeRoundOutcome).toBe('function');
      expect(typeof engine.advanceTeamLevels).toBe('function');
      expect(typeof engine.checkMatchVictory).toBe('function');
      expect(typeof engine.findCompletedTeam).toBe('function');
      expect(typeof engine.getEligibleTributeCards).toBe('function');
      expect(typeof engine.computeTributePlan).toBe('function');
      expect(typeof engine.applyTribute).toBe('function');
      expect(typeof engine.applyReturnTribute).toBe('function');
      expect(typeof engine.validateMatchConfig).toBe('function');
      expect(typeof engine.resolveRuleOptions).toBe('function');
      expect(typeof engine.formatRankLabel).toBe('function');

      const exportedKeys = new Set(Object.keys(engine));
      expect(exportedKeys.has('createCollectingTributeState')).toBe(false);
      expect(exportedKeys.has('selectTributeRecipients')).toBe(false);
      expect(exportedKeys.has('maskTributeSwap')).toBe(false);
      expect(exportedKeys.has('toPublicTributeView')).toBe(false);
    });
  });
});
