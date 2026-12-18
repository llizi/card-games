import { describe, expect, it } from 'vitest';
import {
  DAGUAI_CONFIG,
  MODE_CONFIGS,
  ZHONGGUAI_CONFIG,
  advanceTeamLevels,
  applyAction,
  applyReturnTribute,
  applyTribute,
  checkMatchVictory,
  computeRoundOutcome,
  computeTributePlan,
  createMatch,
  dealHands,
  findCompletedTeam,
  getEligibleTributeCards,
  resolveRuleOptions,
  toPlayerView,
  type ActionError,
  type Card,
  type ComputeRoundOutcomeParams,
  type GameState,
  type GuailuziMode,
  type PendingReturnTribute,
  type PlayerView,
  type PlayingPhaseState,
  type RegularRank,
  type Result,
  type ReturnTributePhaseState,
  type SeatIndex,
  type TargetLevel,
  type TeamId,
  type TeamLevels,
  type TributePhaseState,
  type TributeRecord,
  type TributeRequirement,
  type UpgradeMode,
} from '../../../src/engine';
import {
  ALL_SEATS,
  assertCardConservation,
  assertNoHiddenInfoLeakage,
  assertRoundStartHands,
  buildControlledPlayingState,
  buildControlledTributeState,
  deepFreeze,
  expectErr,
  expectOk,
  getSeatsForMode,
  makeJokerCard,
  makeRegularCard,
  requireDefined,
  runSingleRound,
  stepBotOnce,
  withForbiddenMathRandom,
} from './helpers';

interface RuntimeMatchCreator {
  create(params: unknown): GameState;
}

interface RuntimeActionDispatcher {
  dispatch(state: GameState, action: unknown): Result<GameState, ActionError>;
}

interface RuntimeViewBuilder {
  view(state: GameState, seat: unknown): PlayerView;
}

interface RuntimeTributeBoundary {
  submitTribute(
    state: GameState,
    seat: unknown,
    cardId: unknown,
  ): Result<TributePhaseState | ReturnTributePhaseState, ActionError>;
  submitReturn(
    state: GameState,
    seat: unknown,
    cardId: unknown,
  ): Result<ReturnTributePhaseState | PlayingPhaseState, ActionError>;
}

const runtimeMatchCreator: RuntimeMatchCreator = { create: createMatch };
const runtimeDispatcher: RuntimeActionDispatcher = { dispatch: applyAction };
const runtimeViewBuilder: RuntimeViewBuilder = { view: toPlayerView };
const runtimeTributeBoundary: RuntimeTributeBoundary = {
  submitTribute: applyTribute,
  submitReturn: applyReturnTribute,
};

function advanceControlledRoundToRoundOver(mode: GuailuziMode): GameState {
  const isDaguai = mode === 'daguai';
  const hands: readonly (readonly Card[])[] = isDaguai
    ? [
        [],
        [makeRegularCard('spades', 8, 0)],
        [],
        [makeRegularCard('hearts', 9, 0)],
        [makeRegularCard('clubs', 10, 0)],
        [makeRegularCard('diamonds', 11, 0)],
      ]
    : [
        [],
        [makeRegularCard('spades', 8, 0)],
        [makeRegularCard('clubs', 10, 0)],
        [makeRegularCard('hearts', 9, 0)],
      ];
  const finishOrder: readonly SeatIndex[] = isDaguai ? [0, 2] : [0];
  const lastSeat: SeatIndex = isDaguai ? 4 : 2;
  const playing = buildControlledPlayingState({
    mode,
    hands,
    finishOrder,
    currentTurnSeat: lastSeat,
    options: { targetLevel: 5 },
  });
  return expectOk(
    applyAction(playing, { type: 'play', seat: lastSeat, cardIds: ['d0-clubs-10'] }),
    'finish round',
  );
}

function advanceControlledRoundToMatchOver(mode: GuailuziMode): GameState {
  const isDaguai = mode === 'daguai';
  const hands: readonly (readonly Card[])[] = isDaguai
    ? [
        [],
        [makeRegularCard('spades', 8, 0)],
        [],
        [makeRegularCard('hearts', 9, 0)],
        [makeRegularCard('clubs', 10, 0)],
        [makeRegularCard('diamonds', 11, 0)],
      ]
    : [
        [],
        [makeRegularCard('spades', 8, 0)],
        [makeRegularCard('clubs', 10, 0)],
        [makeRegularCard('hearts', 9, 0)],
      ];
  const finishOrder: readonly SeatIndex[] = isDaguai ? [0, 2] : [0];
  const lastSeat: SeatIndex = isDaguai ? 4 : 2;
  const playing = buildControlledPlayingState({
    mode,
    hands,
    finishOrder,
    currentTurnSeat: lastSeat,
    options: { targetLevel: 'single_round' },
  });
  return expectOk(
    applyAction(playing, { type: 'play', seat: lastSeat, cardIds: ['d0-clubs-10'] }),
    'finish single_round match',
  );
}

describe('E2E Engine — F13..F17: State Machine, Jiefeng, Scoring, Tribute & Hand-Count Reporting', () => {
  describe('F13: Match/Round State Machine, Trick Loop & Masked PlayerView', () => {
    it('[T1][F13] createMatch initializes deterministic 27-card Round 1 playing state for daguai and zhongguai with dealerTeam 0 and 1', () => {
      withForbiddenMathRandom(() => {
        const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
        const dealers: readonly TeamId[] = [0, 1];

        for (const mode of modes) {
          for (const dealerTeam of dealers) {
            const first = createMatch({ mode, seed: 1301, dealerTeam });
            const second = createMatch({ mode, seed: 1301, dealerTeam });

            expect(first).toEqual(second);
            expect(first.phase).toBe('playing');
            expect(first.roundNumber).toBe(1);
            expect(first.dealerTeam).toBe(dealerTeam);
            expect(first.currentTurnSeat).toBe(dealerTeam === 0 ? 0 : 1);
            expect(first.teamLevels).toEqual([2, 2]);
            expect(first.trumpRank).toBe(2);
            expect(first.trick).toBeNull();
            expect(first.finishOrder).toEqual([]);
            assertRoundStartHands(first, `F13 init ${mode} d=${dealerTeam}`);
          }
        }
      });
    });

    it('[T1][F13] trick loop handles all 4 legal roads (1/2/3/5 with wildcards), strict beating, clockwise turns, and trick clearing', () => {
      const initial = buildControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [
            makeRegularCard('spades', 5, 0),
            makeRegularCard('spades', 11, 0),
            makeRegularCard('hearts', 11, 0),
            makeRegularCard('clubs', 11, 0),
            makeRegularCard('spades', 4, 0),
            makeRegularCard('hearts', 5, 0),
            makeRegularCard('clubs', 7, 0),
            makeRegularCard('diamonds', 8, 0),
            makeJokerCard('small', 0),
            makeRegularCard('spades', 3, 0),
          ],
          [
            makeRegularCard('hearts', 13, 0),
            makeRegularCard('spades', 8, 0),
            makeRegularCard('hearts', 8, 0),
            makeRegularCard('spades', 9, 0),
            makeRegularCard('hearts', 9, 1),
            makeRegularCard('clubs', 9, 0),
            makeRegularCard('diamonds', 9, 0),
            makeRegularCard('spades', 12, 0),
            makeRegularCard('hearts', 3, 0),
          ],
          [
            makeRegularCard('clubs', 10, 0),
            makeRegularCard('diamonds', 10, 0),
            makeRegularCard('spades', 6, 0),
            makeRegularCard('hearts', 6, 0),
            makeRegularCard('clubs', 6, 0),
            makeRegularCard('clubs', 3, 0),
            makeRegularCard('clubs', 4, 0),
          ],
          [makeRegularCard('diamonds', 3, 0), makeRegularCard('diamonds', 4, 0)],
        ],
        currentTurnSeat: 0,
      });

      let state: GameState = expectOk(
        applyAction(initial, { type: 'play', seat: 0, cardIds: ['d0-spades-5'] }),
      );
      expect(state.phase === 'playing' && state.trick?.road).toBe(1);
      expect(state.currentTurnSeat).toBe(1);

      state = expectOk(applyAction(state, { type: 'play', seat: 1, cardIds: ['d0-hearts-13'] }));
      expect(state.phase === 'playing' && state.trick?.currentWinningSeat).toBe(1);
      state = expectOk(applyAction(state, { type: 'pass', seat: 2 }));
      state = expectOk(applyAction(state, { type: 'pass', seat: 3 }));
      state = expectOk(applyAction(state, { type: 'pass', seat: 0 }));

      expect(state.phase).toBe('playing');
      expect(state.trick).toBeNull();
      expect(state.completedTrickCount).toBe(1);
      expect(state.currentTurnSeat).toBe(1);

      state = expectOk(
        applyAction(state, {
          type: 'play',
          seat: 1,
          cardIds: ['d0-spades-8', 'd0-hearts-8'],
        }),
      );
      expect(state.phase === 'playing' && state.trick?.road).toBe(2);
      expect(state.currentTurnSeat).toBe(2);

      state = expectOk(
        applyAction(state, {
          type: 'play',
          seat: 2,
          cardIds: ['d0-clubs-10', 'd0-diamonds-10'],
        }),
      );
      expect(state.phase === 'playing' && state.trick?.road).toBe(2);
      expect(state.phase === 'playing' && state.trick?.currentWinningSeat).toBe(2);
      state = expectOk(applyAction(state, { type: 'pass', seat: 3 }));
      state = expectOk(applyAction(state, { type: 'pass', seat: 0 }));
      state = expectOk(applyAction(state, { type: 'pass', seat: 1 }));
      expect(state.trick).toBeNull();
      expect(state.completedTrickCount).toBe(2);
      expect(state.currentTurnSeat).toBe(2);

      state = expectOk(
        applyAction(state, {
          type: 'play',
          seat: 2,
          cardIds: ['d0-spades-6', 'd0-hearts-6', 'd0-clubs-6'],
        }),
      );
      expect(state.phase === 'playing' && state.trick?.road).toBe(3);
      state = expectOk(applyAction(state, { type: 'pass', seat: 3 }));
      state = expectOk(
        applyAction(state, {
          type: 'play',
          seat: 0,
          cardIds: ['d0-spades-11', 'd0-hearts-11', 'd0-clubs-11'],
        }),
      );
      expect(state.phase === 'playing' && state.trick?.road).toBe(3);
      expect(state.phase === 'playing' && state.trick?.currentWinningSeat).toBe(0);
      state = expectOk(applyAction(state, { type: 'pass', seat: 1 }));
      state = expectOk(applyAction(state, { type: 'pass', seat: 2 }));
      state = expectOk(applyAction(state, { type: 'pass', seat: 3 }));
      expect(state.trick).toBeNull();
      expect(state.completedTrickCount).toBe(3);
      expect(state.currentTurnSeat).toBe(0);

      state = expectOk(
        applyAction(state, {
          type: 'play',
          seat: 0,
          cardIds: [
            'd0-spades-4',
            'd0-hearts-5',
            'd0-clubs-7',
            'd0-diamonds-8',
            'd0-joker-small',
          ],
        }),
      );
      if (state.phase !== 'playing' || state.trick === null) {
        throw new Error('Expected active road-5 wildcard trick');
      }
      expect(state.trick.road).toBe(5);
      expect(state.trick.currentWinningSeat).toBe(0);
      expect(state.trick.currentWinningPlay.road).toBe(5);
      if (state.trick.currentWinningPlay.road !== 5) {
        throw new Error('Expected road-5 currentWinningPlay');
      }
      expect(state.trick.currentWinningPlay.category).toBe('straight');
      expect(state.trick.currentWinningPlay.substitutions.length).toBe(1);
      expect(state.currentTurnSeat).toBe(1);

      state = expectOk(
        applyAction(state, {
          type: 'play',
          seat: 1,
          cardIds: [
            'd0-spades-9',
            'd1-hearts-9',
            'd0-clubs-9',
            'd0-diamonds-9',
            'd0-spades-12',
          ],
        }),
      );
      if (state.phase !== 'playing' || state.trick === null) {
        throw new Error('Expected active road-5 bomb response');
      }
      expect(state.trick.road).toBe(5);
      expect(state.trick.currentWinningSeat).toBe(1);
      expect(state.trick.currentWinningPlay.road).toBe(5);
      if (state.trick.currentWinningPlay.road !== 5) {
        throw new Error('Expected road-5 bomb currentWinningPlay');
      }
      expect(state.trick.currentWinningPlay.category).toBe('four_plus_one');

      state = expectOk(applyAction(state, { type: 'pass', seat: 2 }));
      state = expectOk(applyAction(state, { type: 'pass', seat: 3 }));
      state = expectOk(applyAction(state, { type: 'pass', seat: 0 }));
      expect(state.trick).toBeNull();
      expect(state.completedTrickCount).toBe(4);
      expect(state.currentTurnSeat).toBe(1);
      assertCardConservation(state, 'F13 4-road trick loop');
    });

    it('[T1][F13] pass and re-entry resets passedSeats on every raise so prior passers can re-enter and win the same trick', () => {
      const initial = buildControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [makeRegularCard('spades', 5, 0), makeRegularCard('spades', 3, 0)],
          [makeRegularCard('hearts', 14, 0), makeRegularCard('hearts', 3, 0)],
          [makeRegularCard('clubs', 10, 0), makeRegularCard('clubs', 3, 0)],
          [makeRegularCard('diamonds', 4, 0), makeRegularCard('diamonds', 3, 0)],
        ],
        currentTurnSeat: 0,
      });

      let state: GameState = expectOk(
        applyAction(initial, { type: 'play', seat: 0, cardIds: ['d0-spades-5'] }),
      );
      state = expectOk(applyAction(state, { type: 'pass', seat: 1 }));
      expect(state.phase === 'playing' && state.trick?.passedSeats).toEqual([1]);

      state = expectOk(applyAction(state, { type: 'play', seat: 2, cardIds: ['d0-clubs-10'] }));
      expect(state.phase === 'playing' && state.trick?.passedSeats).toEqual([]);

      state = expectOk(applyAction(state, { type: 'pass', seat: 3 }));
      state = expectOk(applyAction(state, { type: 'pass', seat: 0 }));
      expect(state.currentTurnSeat).toBe(1);

      state = expectOk(applyAction(state, { type: 'play', seat: 1, cardIds: ['d0-hearts-14'] }));
      expect(state.phase === 'playing' && state.trick?.currentWinningSeat).toBe(1);
      expect(state.phase === 'playing' && state.trick?.passedSeats).toEqual([]);

      state = expectOk(applyAction(state, { type: 'pass', seat: 2 }));
      state = expectOk(applyAction(state, { type: 'pass', seat: 3 }));
      state = expectOk(applyAction(state, { type: 'pass', seat: 0 }));

      expect(state.trick).toBeNull();
      expect(state.completedTrickCount).toBe(1);
      expect(state.currentTurnSeat).toBe(1);
    });

    it('[T1][F13] turn progression skips finished seats cleanly across both daguai and zhongguai', () => {
      const daguai = buildControlledPlayingState({
        mode: 'daguai',
        hands: [
          [makeRegularCard('spades', 6, 0), makeRegularCard('spades', 3, 0)],
          [],
          [makeRegularCard('clubs', 9, 0), makeRegularCard('clubs', 3, 0)],
          [],
          [makeRegularCard('hearts', 4, 0), makeRegularCard('hearts', 3, 0)],
          [makeRegularCard('diamonds', 4, 0), makeRegularCard('diamonds', 3, 0)],
        ],
        finishOrder: [1, 3],
        currentTurnSeat: 0,
      });

      let s6: GameState = expectOk(
        applyAction(daguai, { type: 'play', seat: 0, cardIds: ['d0-spades-6'] }),
      );
      expect(s6.currentTurnSeat).toBe(2);
      s6 = expectOk(applyAction(s6, { type: 'play', seat: 2, cardIds: ['d0-clubs-9'] }));
      expect(s6.currentTurnSeat).toBe(4);
      s6 = expectOk(applyAction(s6, { type: 'pass', seat: 4 }));
      expect(s6.currentTurnSeat).toBe(5);
      s6 = expectOk(applyAction(s6, { type: 'pass', seat: 5 }));
      expect(s6.currentTurnSeat).toBe(0);
      s6 = expectOk(applyAction(s6, { type: 'pass', seat: 0 }));
      expect(s6.trick).toBeNull();
      expect(s6.currentTurnSeat).toBe(2);

      const zhongguai = buildControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [makeRegularCard('spades', 6, 0), makeRegularCard('spades', 3, 0)],
          [],
          [makeRegularCard('clubs', 4, 0), makeRegularCard('clubs', 3, 0)],
          [makeRegularCard('diamonds', 5, 0), makeRegularCard('diamonds', 3, 0)],
        ],
        finishOrder: [1],
        currentTurnSeat: 0,
      });
      let s4: GameState = expectOk(
        applyAction(zhongguai, { type: 'play', seat: 0, cardIds: ['d0-spades-6'] }),
      );
      expect(s4.currentTurnSeat).toBe(2);
      s4 = expectOk(applyAction(s4, { type: 'pass', seat: 2 }));
      expect(s4.currentTurnSeat).toBe(3);
      s4 = expectOk(applyAction(s4, { type: 'pass', seat: 3 }));
      expect(s4.trick).toBeNull();
      expect(s4.currentTurnSeat).toBe(0);
    });

    it('[T1][F13] applyAction is strictly immutable on both accepted and rejected actions', () => {
      const initial = deepFreeze(
        buildControlledPlayingState({
          mode: 'zhongguai',
          hands: [
            [makeRegularCard('spades', 7, 0), makeRegularCard('spades', 3, 0)],
            [makeRegularCard('hearts', 8, 0), makeRegularCard('hearts', 3, 0)],
            [makeRegularCard('clubs', 9, 0), makeRegularCard('clubs', 3, 0)],
            [makeRegularCard('diamonds', 10, 0), makeRegularCard('diamonds', 3, 0)],
          ],
          currentTurnSeat: 0,
        }),
      );

      const rejectedPass = expectErr(applyAction(initial, { type: 'pass', seat: 0 }));
      expect(rejectedPass.code).toBe('CANNOT_PASS_ON_LEAD');
      expect(initial.hands[0]?.length).toBe(2);

      const afterPlay = deepFreeze(
        expectOk(applyAction(initial, { type: 'play', seat: 0, cardIds: ['d0-spades-7'] })),
      );
      expect(afterPlay).not.toBe(initial);
      expect(initial.hands[0]?.length).toBe(2);
      expect(afterPlay.hands[0]?.length).toBe(1);

      const afterPass = deepFreeze(expectOk(applyAction(afterPlay, { type: 'pass', seat: 1 })));
      expect(afterPass).not.toBe(afterPlay);
      expect(afterPlay.currentTurnSeat).toBe(1);
      expect(afterPass.currentTurnSeat).toBe(2);

      const afterAsk = expectOk(applyAction(afterPass, { type: 'ask_card_count', seat: 0 }));
      expect(afterAsk).not.toBe(afterPass);
      expect(afterPass.lastCardCountReports.length).toBe(0);
      expect(afterAsk.lastCardCountReports.length).toBe(3);
    });

    it('[T1][F13] toPlayerView masks hidden hands, strips seed and hands fields, and isolates viewerSeat across all 5 GamePhases', () => {
      const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
      for (const mode of modes) {
        const playing = createMatch({ mode, seed: 1306 });
        assertNoHiddenInfoLeakage(playing, `${mode} playing`);

        const roundOver = advanceControlledRoundToRoundOver(mode);
        expect(roundOver.phase).toBe('round_over');
        assertNoHiddenInfoLeakage(roundOver, `${mode} round_over`);

        const tribute = buildControlledTributeState({
          mode,
          pinnedHands: {
            1: [makeRegularCard('spades', 14, 0)],
          },
          finishOrder: mode === 'daguai' ? [0, 2, 4] : [0, 2],
        });
        assertNoHiddenInfoLeakage(tribute, `${mode} tribute`);

        let returning: GameState = tribute;
        while (returning.phase === 'tribute') {
          const req: TributeRequirement = requireDefined(
            returning.tribute.pendingRequirements[0],
            'req',
          );
          const cardId = requireDefined(req.eligibleCardIds[0], 'eligible');
          returning = expectOk(
            applyAction(returning, { type: 'submit_tribute', seat: req.giverSeat, cardId }),
          );
        }
        expect(returning.phase).toBe('return_tribute');
        assertNoHiddenInfoLeakage(returning, `${mode} return_tribute`);

        const matchOver = advanceControlledRoundToMatchOver(mode);
        expect(matchOver.phase).toBe('match_over');
        assertNoHiddenInfoLeakage(matchOver, `${mode} match_over`);
        for (const seat of getSeatsForMode(mode)) {
          const view = toPlayerView(matchOver, seat);
          expect(view.viewerSeat).toBe(seat);
          expect(view.seats[seat]?.isSelf).toBe(true);
        }
      }
    });

    it('[T2][F13] rejects pass-on-lead, out-of-turn, and invalid seats plus throws RangeError on invalid toPlayerView seat', () => {
      const zhong = createMatch({ mode: 'zhongguai', seed: 1307 });
      const daguai = createMatch({ mode: 'daguai', seed: 1307 });

      expect(expectErr(applyAction(zhong, { type: 'pass', seat: 0 })).code).toBe(
        'CANNOT_PASS_ON_LEAD',
      );
      expect(expectErr(applyAction(zhong, { type: 'pass', seat: 1 })).code).toBe('NOT_YOUR_TURN');
      expect(
        expectErr(
          applyAction(zhong, {
            type: 'play',
            seat: 1,
            cardIds: [requireDefined(zhong.hands[1]?.[0], 's1c0').id],
          }),
        ).code,
      ).toBe('NOT_YOUR_TURN');

      const badSeatsZhong: readonly unknown[] = [-1, 4, 5, 1.5, Number.NaN, '0'];
      for (const seat of badSeatsZhong) {
        expect(
          expectErr(runtimeDispatcher.dispatch(zhong, { type: 'pass', seat })).code,
        ).toBe('INVALID_SEAT');
        expect(() => runtimeViewBuilder.view(zhong, seat)).toThrow(RangeError);
      }

      expect(expectErr(runtimeDispatcher.dispatch(daguai, { type: 'pass', seat: 6 })).code).toBe(
        'INVALID_SEAT',
      );
      expect(() => runtimeViewBuilder.view(daguai, 6)).toThrow(RangeError);

      const negZeroView = runtimeViewBuilder.view(zhong, -0);
      expect(Object.is(negZeroView.viewerSeat, 0)).toBe(true);
    });

    it('[T2][F13] enforces exact play validation error codes and precedence with non-empty Chinese messages', () => {
      const state = buildControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [
            makeRegularCard('spades', 8, 0),
            makeRegularCard('hearts', 8, 0),
            makeRegularCard('clubs', 9, 0),
            makeRegularCard('diamonds', 10, 0),
            makeRegularCard('spades', 11, 0),
            makeRegularCard('hearts', 12, 0),
          ],
          [
            makeRegularCard('spades', 7, 0),
            makeRegularCard('hearts', 7, 0),
            makeRegularCard('clubs', 8, 0),
            makeRegularCard('diamonds', 9, 0),
          ],
          [makeRegularCard('clubs', 3, 0)],
          [makeRegularCard('diamonds', 3, 0)],
        ],
        currentTurnSeat: 0,
      });

      const missing = expectErr(
        applyAction(state, { type: 'play', seat: 0, cardIds: ['d0-spades-7'] }),
      );
      expect(missing.code).toBe('CARDS_NOT_IN_HAND');
      expect(missing.message.length).toBeGreaterThan(0);

      const dup = expectErr(
        applyAction(state, { type: 'play', seat: 0, cardIds: ['d0-spades-8', 'd0-spades-8'] }),
      );
      expect(dup.code).toBe('CARDS_NOT_IN_HAND');

      const emptyCount = expectErr(applyAction(state, { type: 'play', seat: 0, cardIds: [] }));
      expect(emptyCount.code).toBe('INVALID_CARD_COUNT');

      const fourCount = expectErr(
        applyAction(state, {
          type: 'play',
          seat: 0,
          cardIds: ['d0-spades-8', 'd0-hearts-8', 'd0-clubs-9', 'd0-diamonds-10'],
        }),
      );
      expect(fourCount.code).toBe('INVALID_CARD_COUNT');

      const sixCount = expectErr(
        applyAction(state, {
          type: 'play',
          seat: 0,
          cardIds: [
            'd0-spades-8',
            'd0-hearts-8',
            'd0-clubs-9',
            'd0-diamonds-10',
            'd0-spades-11',
            'd0-hearts-12',
          ],
        }),
      );
      expect(sixCount.code).toBe('INVALID_CARD_COUNT');

      const badPattern = expectErr(
        applyAction(state, { type: 'play', seat: 0, cardIds: ['d0-spades-8', 'd0-clubs-9'] }),
      );
      expect(badPattern.code).toBe('INVALID_PATTERN');

      const afterLead = expectOk(
        applyAction(state, { type: 'play', seat: 0, cardIds: ['d0-spades-8'] }),
      );

      const roadMismatch = expectErr(
        applyAction(afterLead, { type: 'play', seat: 1, cardIds: ['d0-spades-7', 'd0-hearts-7'] }),
      );
      expect(roadMismatch.code).toBe('ROAD_MISMATCH');

      const tieWeak = expectErr(
        applyAction(afterLead, { type: 'play', seat: 1, cardIds: ['d0-clubs-8'] }),
      );
      expect(tieWeak.code).toBe('PLAY_TOO_WEAK');

      const weaker = expectErr(
        applyAction(afterLead, { type: 'play', seat: 1, cardIds: ['d0-spades-7'] }),
      );
      expect(weaker.code).toBe('PLAY_TOO_WEAK');
      expect(weaker.message.length).toBeGreaterThan(0);
    });

    it('[T2][F13] enforces INVALID_PHASE guards across all 5 GamePhases for all 6 action types', () => {
      const playing = createMatch({ mode: 'zhongguai', seed: 1309 });
      const roundOver = advanceControlledRoundToRoundOver('zhongguai');
      const matchOver = advanceControlledRoundToMatchOver('zhongguai');
      const tribute = buildControlledTributeState({
        mode: 'zhongguai',
        pinnedHands: {},
        finishOrder: [0, 2],
      });
      let returning: GameState = tribute;
      while (returning.phase === 'tribute') {
        const req: TributeRequirement = requireDefined(
          returning.tribute.pendingRequirements[0],
          'req',
        );
        returning = expectOk(
          applyAction(returning, {
            type: 'submit_tribute',
            seat: req.giverSeat,
            cardId: requireDefined(req.eligibleCardIds[0], 'cid'),
          }),
        );
      }

      expect(expectErr(applyAction(playing, { type: 'start_next_round' })).code).toBe('INVALID_PHASE');
      expect(
        expectErr(applyAction(playing, { type: 'submit_tribute', seat: 0, cardId: 'x' })).code,
      ).toBe('INVALID_PHASE');
      expect(
        expectErr(applyAction(playing, { type: 'submit_return_tribute', seat: 0, cardId: 'x' })).code,
      ).toBe('INVALID_PHASE');

      for (const nonPlaying of [tribute, returning, roundOver, matchOver]) {
        expect(expectErr(applyAction(nonPlaying, { type: 'play', seat: 0, cardIds: [] })).code).toBe(
          'INVALID_PHASE',
        );
        expect(expectErr(applyAction(nonPlaying, { type: 'pass', seat: 0 })).code).toBe(
          'INVALID_PHASE',
        );
        expect(expectErr(applyAction(nonPlaying, { type: 'ask_card_count', seat: 0 })).code).toBe(
          'INVALID_PHASE',
        );
      }

      for (const nonTribute of [playing, returning, roundOver, matchOver]) {
        expect(
          expectErr(applyAction(nonTribute, { type: 'submit_tribute', seat: 1, cardId: 'x' })).code,
        ).toBe('INVALID_PHASE');
      }

      for (const nonReturn of [playing, tribute, roundOver, matchOver]) {
        expect(
          expectErr(
            applyAction(nonReturn, { type: 'submit_return_tribute', seat: 0, cardId: 'x' }),
          ).code,
        ).toBe('INVALID_PHASE');
      }

      for (const nonRoundOver of [playing, tribute, returning, matchOver]) {
        expect(expectErr(applyAction(nonRoundOver, { type: 'start_next_round' })).code).toBe(
          'INVALID_PHASE',
        );
      }
    });

    it('[T2][F13] rejects hostile runtime inputs cleanly: createMatch throws Error and applyAction returns typed ActionError', () => {
      const badMatchParams: readonly unknown[] = [
        null,
        { mode: 'invalid', seed: 1 },
        { mode: 'daguai', seed: Number.NaN },
        { mode: 'daguai', seed: 1.5 },
        { mode: 'daguai', seed: Number.POSITIVE_INFINITY },
        { mode: 'daguai', seed: 1, dealerTeam: 2 },
        { mode: 'daguai', seed: 1, options: { targetLevel: 99 } },
      ];
      for (const params of badMatchParams) {
        expect(() => runtimeMatchCreator.create(params)).toThrow(Error);
      }

      const state = createMatch({ mode: 'zhongguai', seed: 1310 });
      expect(expectErr(runtimeDispatcher.dispatch(state, null)).code).toBe('INVALID_PHASE');
      expect(expectErr(runtimeDispatcher.dispatch(state, 'play')).code).toBe('INVALID_PHASE');
      expect(expectErr(runtimeDispatcher.dispatch(state, { type: 'bogus' })).code).toBe(
        'INVALID_PHASE',
      );
      expect(
        expectErr(runtimeDispatcher.dispatch(state, { type: 'play', seat: 0, cardIds: 'bad' })).code,
      ).toBe('INVALID_CARD_COUNT');
      expect(
        expectErr(runtimeDispatcher.dispatch(state, { type: 'play', seat: 0, cardIds: [123] })).code,
      ).toBe('INVALID_CARD_COUNT');

      const firstCardId = requireDefined(state.hands[0]?.[0], 'c0').id;
      const negZeroPlay = expectOk(
        runtimeDispatcher.dispatch(state, { type: 'play', seat: -0, cardIds: [firstCardId] }),
      );
      expect(negZeroPlay.hands[0]?.length).toBe(26);
    });

    it('[T2][F13] toPlayerView deeply clones the entire object graph so mutating view properties never corrupts GameState', () => {
      const tribute = buildControlledTributeState({
        mode: 'zhongguai',
        pinnedHands: {
          0: [makeRegularCard('spades', 9, 0), makeJokerCard('small', 0)],
          1: [makeRegularCard('spades', 14, 0)],
          3: [makeRegularCard('hearts', 14, 0)],
        },
        finishOrder: [0, 2],
      });
      let state: GameState = tribute;
      while (state.phase === 'tribute') {
        const req: TributeRequirement = requireDefined(
          state.tribute.pendingRequirements[0],
          'req',
        );
        state = expectOk(
          applyAction(state, {
            type: 'submit_tribute',
            seat: req.giverSeat,
            cardId: requireDefined(req.eligibleCardIds[0], 'cid'),
          }),
        );
      }
      while (state.phase === 'return_tribute') {
        const ret: PendingReturnTribute = requireDefined(
          state.tribute.pendingReturns[0],
          'ret',
        );
        const hand: readonly Card[] = requireDefined(state.hands[ret.recipientSeat], 'retHand');
        state = expectOk(
          applyAction(state, {
            type: 'submit_return_tribute',
            seat: ret.recipientSeat,
            cardId: requireDefined(hand[hand.length - 1], 'lastCard').id,
          }),
        );
      }
      expect(state.phase).toBe('playing');
      const leader = requireDefined(state.currentTurnSeat, 'leader');
      const leaderHand = requireDefined(state.hands[leader], 'leaderHand');
      const leadRegular = requireDefined(
        leaderHand.find((c) => c.kind === 'regular'),
        'leadRegular',
      );
      const leadJoker = leaderHand.find((c) => c.kind === 'joker');
      const playIds = leadJoker !== undefined ? [leadRegular.id, leadJoker.id] : [leadRegular.id];
      state = expectOk(applyAction(state, { type: 'play', seat: leader, cardIds: playIds }));
      state = expectOk(applyAction(state, { type: 'ask_card_count', seat: 0 }));

      const view = toPlayerView(state, 0);
      const origHandFirstId = requireDefined(state.hands[0]?.[0], 'origCard').id;
      const origTeamLevel0 = state.teamLevels[0];
      const origPlayedCount = state.playedCards.length;
      const origSwapCount = state.roundTributeSwaps.length;

      expect(view.hand).not.toBe(state.hands[0]);
      expect(view.teamLevels).not.toBe(state.teamLevels);
      expect(view.playedCards).not.toBe(state.playedCards);

      Reflect.set(requireDefined(view.hand[0], 'vCard0'), 'id', 'CORRUPTED-CARD');
      Reflect.set(view.hand, 0, makeJokerCard('big', 2));
      Reflect.set(view.teamLevels, 0, 14);
      Reflect.set(view.seats, 0, null);
      Reflect.set(view.playedCards, 0, null);
      Reflect.set(view.roundTributeSwaps, 0, null);
      Reflect.set(view.lastCardCountReports, 0, null);
      if (view.phase === 'playing' && view.trick !== null) {
        Reflect.set(view.trick, 'currentWinningSeat', 5);
        Reflect.set(view.trick.passedSeats, 0, 5);
        Reflect.set(view.trick.plays, 0, null);
        if (view.trick.currentWinningPlay.substitutions.length > 0) {
          Reflect.set(view.trick.currentWinningPlay.substitutions, 0, null);
        }
      }
      if (view.lastRoundOutcome !== null) {
        Reflect.set(view.lastRoundOutcome, 'levelDelta', 99);
      }

      const freshView = toPlayerView(state, 0);
      expect(state.hands[0]?.[0]?.id).toBe(origHandFirstId);
      expect(freshView.hand[0]?.id).toBe(origHandFirstId);
      expect(state.teamLevels[0]).toBe(origTeamLevel0);
      expect(freshView.teamLevels[0]).toBe(origTeamLevel0);
      expect(state.playedCards.length).toBe(origPlayedCount);
      expect(freshView.roundTributeSwaps.length).toBe(origSwapCount);
      expect(freshView.lastCardCountReports.length).toBe(3);
      expect(freshView.phase === 'playing' && freshView.trick?.currentWinningSeat).toBe(leader);
    });

    it('[T2][F13] start_next_round derives deterministic roundSeed, honors safe-integer override including -0, and falls back on non-integer seed', () => {
      const roundOver = advanceControlledRoundToRoundOver('zhongguai');

      const derivedA = expectOk(applyAction(roundOver, { type: 'start_next_round' }));
      const derivedB = expectOk(applyAction(roundOver, { type: 'start_next_round' }));
      expect(derivedA).toEqual(derivedB);
      expect(derivedA.roundSeed).not.toBe(roundOver.roundSeed);

      const explicit = expectOk(applyAction(roundOver, { type: 'start_next_round', seed: 9999 }));
      expect(explicit.roundSeed).toBe(9999);

      const negZero = expectOk(applyAction(roundOver, { type: 'start_next_round', seed: -0 }));
      expect(Object.is(negZero.roundSeed, 0)).toBe(true);

      const badSeeds: readonly number[] = [Number.NaN, 1.5, Number.POSITIVE_INFINITY];
      for (const badSeed of badSeeds) {
        const fallback = expectOk(
          applyAction(roundOver, { type: 'start_next_round', seed: badSeed }),
        );
        expect(fallback.roundSeed).toBe(derivedA.roundSeed);
      }
    });

    it('[T3][F13] full multi-phase lifecycle maintains 162/108 card conservation and zero hidden-info leakage across both modes', () => {
      const configs: readonly (readonly [GuailuziMode, number])[] = [
        ['daguai', 4003],
        ['zhongguai', 4102],
      ];

      for (const [mode, seed] of configs) {
        const r1 = runSingleRound({
          mode,
          seed,
          options: { targetLevel: 5, mustPlayTargetLevel: true },
          auditLeakage: false,
        });
        expect(r1.finalState.phase).toBe('round_over');
        assertNoHiddenInfoLeakage(r1.finalState, `${mode} R1 round_over`);

        let state: GameState = expectOk(applyAction(r1.finalState, { type: 'start_next_round' }));
        expect(state.phase).toBe('tribute');
        assertCardConservation(state, `${mode} tribute start`);
        assertNoHiddenInfoLeakage(state, `${mode} tribute start`);

        let step = 0;
        while (state.phase === 'tribute' || state.phase === 'return_tribute') {
          const stepped = stepBotOnce(state, seed + 500, step, 'normal', 'normal');
          state = stepped.nextState;
          step += 1;
          assertCardConservation(state, `${mode} tribute step ${step}`);
          assertNoHiddenInfoLeakage(state, `${mode} tribute step ${step}`);
        }

        expect(state.phase).toBe('playing');
        expect(state.roundNumber).toBe(2);
        assertRoundStartHands(state, `${mode} R2 playing start`);
        assertNoHiddenInfoLeakage(state, `${mode} R2 playing start`);
      }
    });
  });

  describe('F14: Empty-Hand Lead Transfer (接风) & Immediate Round Termination', () => {
    it('[T1][F14] jiefengMode next_seat transfers unbeaten empty-hand lead to next clockwise unfinished seat in daguai and zhongguai', () => {
      const daguai = buildControlledPlayingState({
        mode: 'daguai',
        options: { jiefengMode: 'next_seat' },
        hands: [
          [makeRegularCard('spades', 14, 0)],
          [makeRegularCard('hearts', 4, 0), makeRegularCard('hearts', 5, 0)],
          [makeRegularCard('clubs', 4, 0), makeRegularCard('clubs', 5, 0)],
          [makeRegularCard('diamonds', 4, 0), makeRegularCard('diamonds', 5, 0)],
          [makeRegularCard('spades', 4, 0), makeRegularCard('spades', 5, 0)],
          [makeRegularCard('hearts', 6, 0), makeRegularCard('hearts', 7, 0)],
        ],
        currentTurnSeat: 0,
      });
      let s6: GameState = expectOk(
        applyAction(daguai, { type: 'play', seat: 0, cardIds: ['d0-spades-14'] }),
      );
      const passSeats6: readonly SeatIndex[] = [1, 2, 3, 4, 5];
      for (const seat of passSeats6) {
        s6 = expectOk(applyAction(s6, { type: 'pass', seat }));
      }
      expect(s6.trick).toBeNull();
      expect(s6.completedTrickCount).toBe(1);
      expect(s6.currentTurnSeat).toBe(1);

      const zhong = buildControlledPlayingState({
        mode: 'zhongguai',
        options: { jiefengMode: 'next_seat' },
        hands: [
          [makeRegularCard('spades', 14, 0)],
          [makeRegularCard('hearts', 4, 0), makeRegularCard('hearts', 5, 0)],
          [makeRegularCard('clubs', 4, 0), makeRegularCard('clubs', 5, 0)],
          [makeRegularCard('diamonds', 4, 0), makeRegularCard('diamonds', 5, 0)],
        ],
        currentTurnSeat: 0,
      });
      let s4: GameState = expectOk(
        applyAction(zhong, { type: 'play', seat: 0, cardIds: ['d0-spades-14'] }),
      );
      const passSeats4: readonly SeatIndex[] = [1, 2, 3];
      for (const seat of passSeats4) {
        s4 = expectOk(applyAction(s4, { type: 'pass', seat }));
      }
      expect(s4.trick).toBeNull();
      expect(s4.completedTrickCount).toBe(1);
      expect(s4.currentTurnSeat).toBe(1);
    });

    it('[T1][F14] jiefengMode teammate transfers unbeaten empty-hand lead to next clockwise unfinished teammate in daguai and zhongguai', () => {
      const daguai = buildControlledPlayingState({
        mode: 'daguai',
        options: { jiefengMode: 'teammate' },
        hands: [
          [makeRegularCard('spades', 14, 0)],
          [makeRegularCard('hearts', 4, 0), makeRegularCard('hearts', 5, 0)],
          [makeRegularCard('clubs', 4, 0), makeRegularCard('clubs', 5, 0)],
          [makeRegularCard('diamonds', 4, 0), makeRegularCard('diamonds', 5, 0)],
          [makeRegularCard('spades', 4, 0), makeRegularCard('spades', 5, 0)],
          [makeRegularCard('hearts', 6, 0), makeRegularCard('hearts', 7, 0)],
        ],
        currentTurnSeat: 0,
      });
      let s6: GameState = expectOk(
        applyAction(daguai, { type: 'play', seat: 0, cardIds: ['d0-spades-14'] }),
      );
      const passOrder6: readonly SeatIndex[] = [1, 2, 3, 4, 5];
      for (const seat of passOrder6) {
        s6 = expectOk(applyAction(s6, { type: 'pass', seat }));
      }
      expect(s6.trick).toBeNull();
      expect(s6.currentTurnSeat).toBe(2);

      const zhong = buildControlledPlayingState({
        mode: 'zhongguai',
        options: { jiefengMode: 'teammate' },
        hands: [
          [makeRegularCard('spades', 14, 0)],
          [makeRegularCard('hearts', 4, 0), makeRegularCard('hearts', 5, 0)],
          [makeRegularCard('clubs', 4, 0), makeRegularCard('clubs', 5, 0)],
          [makeRegularCard('diamonds', 4, 0), makeRegularCard('diamonds', 5, 0)],
        ],
        currentTurnSeat: 0,
      });
      let s4: GameState = expectOk(
        applyAction(zhong, { type: 'play', seat: 0, cardIds: ['d0-spades-14'] }),
      );
      const passOrder4: readonly SeatIndex[] = [1, 2, 3];
      for (const seat of passOrder4) {
        s4 = expectOk(applyAction(s4, { type: 'pass', seat }));
      }
      expect(s4.trick).toBeNull();
      expect(s4.currentTurnSeat).toBe(2);
    });

    it('[T1][F14] both jiefengModes skip already-finished seats clockwise when selecting the next leader', () => {
      const nextSeatSkip = buildControlledPlayingState({
        mode: 'daguai',
        options: { jiefengMode: 'next_seat' },
        hands: [
          [makeRegularCard('spades', 14, 0)],
          [],
          [makeRegularCard('clubs', 4, 0)],
          [makeRegularCard('diamonds', 4, 0)],
          [makeRegularCard('spades', 4, 0)],
          [makeRegularCard('hearts', 4, 0)],
        ],
        finishOrder: [1],
        currentTurnSeat: 0,
      });
      let sNext: GameState = expectOk(
        applyAction(nextSeatSkip, { type: 'play', seat: 0, cardIds: ['d0-spades-14'] }),
      );
      const passesNext: readonly SeatIndex[] = [2, 3, 4, 5];
      for (const seat of passesNext) {
        sNext = expectOk(applyAction(sNext, { type: 'pass', seat }));
      }
      expect(sNext.currentTurnSeat).toBe(2);

      const teammateSkip = buildControlledPlayingState({
        mode: 'daguai',
        options: { jiefengMode: 'teammate' },
        hands: [
          [makeRegularCard('spades', 14, 0)],
          [],
          [],
          [makeRegularCard('diamonds', 4, 0)],
          [makeRegularCard('spades', 4, 0)],
          [makeRegularCard('hearts', 4, 0)],
        ],
        finishOrder: [1, 2],
        currentTurnSeat: 0,
      });
      let sTeam: GameState = expectOk(
        applyAction(teammateSkip, { type: 'play', seat: 0, cardIds: ['d0-spades-14'] }),
      );
      const passesTeam: readonly SeatIndex[] = [3, 4, 5];
      for (const seat of passesTeam) {
        sTeam = expectOk(applyAction(sTeam, { type: 'pass', seat }));
      }
      expect(sTeam.currentTurnSeat).toBe(4);
    });

    it('[T1][F14] round terminates immediately when a team finishes its last active member while opponents still hold cards', () => {
      const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
      for (const mode of modes) {
        const roundOver = advanceControlledRoundToRoundOver(mode);
        expect(roundOver.phase).toBe('round_over');
        expect(roundOver.currentTurnSeat).toBeNull();
        expect(roundOver.trick).toBeNull();
        expect(roundOver.completedTrickCount).toBe(1);
        expect(roundOver.hands[1]?.length).toBe(1);
        expect(roundOver.hands[3]?.length).toBe(1);
        expect(roundOver.teamLevels[0]).toBeGreaterThan(2);
        expect(roundOver.trumpRank).toBe(roundOver.teamLevels[roundOver.dealerTeam]);
        assertCardConservation(roundOver, `F14 immediate end ${mode}`);
      }
    });

    it('[T1][F14] empty-hand play beaten by an unfinished player awards normal lead to the beater under both jiefengModes', () => {
      const modes: readonly ('next_seat' | 'teammate')[] = ['next_seat', 'teammate'];
      for (const jiefengMode of modes) {
        const state0 = buildControlledPlayingState({
          mode: 'zhongguai',
          options: { jiefengMode },
          hands: [
            [makeRegularCard('spades', 7, 0)],
            [makeRegularCard('hearts', 10, 0), makeRegularCard('hearts', 3, 0)],
            [makeRegularCard('clubs', 4, 0), makeRegularCard('clubs', 5, 0)],
            [makeRegularCard('diamonds', 4, 0), makeRegularCard('diamonds', 5, 0)],
          ],
          currentTurnSeat: 0,
        });
        let s: GameState = expectOk(
          applyAction(state0, { type: 'play', seat: 0, cardIds: ['d0-spades-7'] }),
        );
        s = expectOk(applyAction(s, { type: 'play', seat: 1, cardIds: ['d0-hearts-10'] }));
        s = expectOk(applyAction(s, { type: 'pass', seat: 2 }));
        s = expectOk(applyAction(s, { type: 'pass', seat: 3 }));
        expect(s.trick).toBeNull();
        expect(s.currentTurnSeat).toBe(1);
      }
    });

    it('[T2][F14] chained empty-hand raises anchor jiefeng on the latest empty-hand currentWinningSeat under both modes', () => {
      const cases: readonly (readonly ['next_seat' | 'teammate', SeatIndex])[] = [
        ['next_seat', 2],
        ['teammate', 3],
      ];
      for (const [jiefengMode, expectedLead] of cases) {
        const init = buildControlledPlayingState({
          mode: 'zhongguai',
          options: { jiefengMode },
          hands: [
            [makeRegularCard('spades', 9, 0)],
            [makeRegularCard('hearts', 14, 0)],
            [makeRegularCard('clubs', 4, 0), makeRegularCard('clubs', 5, 0)],
            [makeRegularCard('diamonds', 4, 0), makeRegularCard('diamonds', 5, 0)],
          ],
          currentTurnSeat: 0,
        });
        let s: GameState = expectOk(
          applyAction(init, { type: 'play', seat: 0, cardIds: ['d0-spades-9'] }),
        );
        s = expectOk(applyAction(s, { type: 'play', seat: 1, cardIds: ['d0-hearts-14'] }));
        s = expectOk(applyAction(s, { type: 'pass', seat: 2 }));
        s = expectOk(applyAction(s, { type: 'pass', seat: 3 }));
        expect(s.finishOrder).toEqual([0, 1]);
        expect(s.trick).toBeNull();
        expect(s.currentTurnSeat).toBe(expectedLead);
      }
    });

    it('[T2][F14] empty-hand jiefeng wraps around cleanly from highest seat index in daguai and zhongguai', () => {
      const daguaiCases: readonly (readonly ['next_seat' | 'teammate', SeatIndex])[] = [
        ['next_seat', 0],
        ['teammate', 1],
      ];
      for (const [jiefengMode, expectedLead] of daguaiCases) {
        const init = buildControlledPlayingState({
          mode: 'daguai',
          options: { jiefengMode },
          hands: [
            [makeRegularCard('spades', 4, 0)],
            [makeRegularCard('hearts', 4, 0)],
            [makeRegularCard('clubs', 4, 0)],
            [makeRegularCard('diamonds', 4, 0)],
            [makeRegularCard('spades', 5, 0)],
            [makeRegularCard('hearts', 14, 0)],
          ],
          currentTurnSeat: 5,
        });
        let s: GameState = expectOk(
          applyAction(init, { type: 'play', seat: 5, cardIds: ['d0-hearts-14'] }),
        );
        const passes: readonly SeatIndex[] = [0, 1, 2, 3, 4];
        for (const seat of passes) {
          s = expectOk(applyAction(s, { type: 'pass', seat }));
        }
        expect(s.currentTurnSeat).toBe(expectedLead);
      }

      const zhongCases: readonly (readonly ['next_seat' | 'teammate', SeatIndex])[] = [
        ['next_seat', 0],
        ['teammate', 1],
      ];
      for (const [jiefengMode, expectedLead] of zhongCases) {
        const init = buildControlledPlayingState({
          mode: 'zhongguai',
          options: { jiefengMode },
          hands: [
            [makeRegularCard('spades', 4, 0)],
            [makeRegularCard('hearts', 4, 0)],
            [makeRegularCard('clubs', 4, 0)],
            [makeRegularCard('diamonds', 14, 0)],
          ],
          currentTurnSeat: 3,
        });
        let s: GameState = expectOk(
          applyAction(init, { type: 'play', seat: 3, cardIds: ['d0-diamonds-14'] }),
        );
        const passes: readonly SeatIndex[] = [0, 1, 2];
        for (const seat of passes) {
          s = expectOk(applyAction(s, { type: 'pass', seat }));
        }
        expect(s.currentTurnSeat).toBe(expectedLead);
      }
    });

    it('[T2][F14] multi-card 5-card final play terminates immediately, appends all 5 played cards, and sets exact 1-based finishRank', () => {
      const fiveCards: readonly Card[] = [
        makeRegularCard('spades', 5, 0),
        makeRegularCard('hearts', 6, 0),
        makeRegularCard('clubs', 7, 0),
        makeRegularCard('diamonds', 8, 0),
        makeRegularCard('spades', 9, 0),
      ];
      const init = buildControlledPlayingState({
        mode: 'zhongguai',
        hands: [
          [],
          [makeRegularCard('hearts', 10, 0)],
          fiveCards,
          [makeRegularCard('clubs', 10, 0)],
        ],
        finishOrder: [0],
        currentTurnSeat: 2,
        options: { targetLevel: 5 },
      });
      const prevPlayedLen = init.playedCards.length;
      const done = expectOk(
        applyAction(init, {
          type: 'play',
          seat: 2,
          cardIds: fiveCards.map((c) => c.id),
        }),
      );
      expect(done.phase).toBe('round_over');
      expect(done.hands[2]?.length).toBe(0);
      expect(done.playedCards.length).toBe(prevPlayedLen + 5);
      expect(done.finishOrder).toEqual([0, 2]);
      assertCardConservation(done, 'F14 5-card final play');

      const view = toPlayerView(done, 0);
      expect(view.seats[0]?.isFinished).toBe(true);
      expect(view.seats[0]?.finishRank).toBe(1);
      expect(view.seats[2]?.isFinished).toBe(true);
      expect(view.seats[2]?.finishRank).toBe(2);
      expect(view.seats[1]?.isFinished).toBe(false);
      expect(view.seats[1]?.finishRank).toBeNull();
    });

    it('[T2][F14] immediate team-completion termination preempts jiefeng even when winning mid-trick over an opponent lead', () => {
      const init = buildControlledPlayingState({
        mode: 'zhongguai',
        options: { targetLevel: 5, jiefengMode: 'next_seat' },
        hands: [
          [],
          [makeRegularCard('spades', 7, 0), makeRegularCard('spades', 4, 0)],
          [makeRegularCard('hearts', 14, 0)],
          [makeRegularCard('clubs', 9, 0), makeRegularCard('clubs', 5, 0)],
        ],
        finishOrder: [0],
        currentTurnSeat: 1,
      });
      const afterLead = expectOk(
        applyAction(init, { type: 'play', seat: 1, cardIds: ['d0-spades-7'] }),
      );
      const afterBeatAndEmpty = expectOk(
        applyAction(afterLead, { type: 'play', seat: 2, cardIds: ['d0-hearts-14'] }),
      );
      expect(afterBeatAndEmpty.phase).toBe('round_over');
      expect(afterBeatAndEmpty.currentTurnSeat).toBeNull();
      expect(afterBeatAndEmpty.trick).toBeNull();
      expect(afterBeatAndEmpty.finishOrder).toEqual([0, 2]);
    });

    it('[T2][F14] post-termination state rejects play, pass, and ask_card_count from card-holding opponents with INVALID_PHASE', () => {
      const done = advanceControlledRoundToRoundOver('zhongguai');
      expect(done.hands[1]?.length).toBe(1);
      expect(
        expectErr(applyAction(done, { type: 'play', seat: 1, cardIds: ['d0-spades-8'] })).code,
      ).toBe('INVALID_PHASE');
      expect(expectErr(applyAction(done, { type: 'pass', seat: 1 })).code).toBe('INVALID_PHASE');
      expect(expectErr(applyAction(done, { type: 'ask_card_count', seat: 1 })).code).toBe(
        'INVALID_PHASE',
      );
    });

    it('[T3][F14] side-by-side jiefengMode next_seat vs teammate produces distinct trick leaders and round outcomes from identical 6P state', () => {
      const makeScenario = (jiefengMode: 'next_seat' | 'teammate') =>
        buildControlledPlayingState({
          mode: 'daguai',
          options: { jiefengMode, targetLevel: 5 },
          hands: [
            [makeRegularCard('spades', 14, 0)],
            [makeRegularCard('hearts', 3, 0)],
            [makeRegularCard('clubs', 4, 0)],
            [],
            [],
            [],
          ],
          finishOrder: [3, 4, 5],
          currentTurnSeat: 0,
        });

      const runBranch = (jiefengMode: 'next_seat' | 'teammate') => {
        let s: GameState = expectOk(
          applyAction(makeScenario(jiefengMode), {
            type: 'play',
            seat: 0,
            cardIds: ['d0-spades-14'],
          }),
        );
        s = expectOk(applyAction(s, { type: 'pass', seat: 1 }));
        s = expectOk(applyAction(s, { type: 'pass', seat: 2 }));
        const leadSeat = requireDefined(s.currentTurnSeat, 'leadSeat');
        const leadCard = requireDefined(s.hands[leadSeat]?.[0], 'leadCard');
        const final = expectOk(
          applyAction(s, { type: 'play', seat: leadSeat, cardIds: [leadCard.id] }),
        );
        assertCardConservation(final, `T3-F14 ${jiefengMode}`);
        return { leadSeat, final };
      };

      const nextBranch = runBranch('next_seat');
      const teamBranch = runBranch('teammate');

      expect(nextBranch.leadSeat).toBe(1);
      expect(teamBranch.leadSeat).toBe(2);
      expect(nextBranch.final.phase).toBe('round_over');
      expect(teamBranch.final.phase).toBe('round_over');
      if (nextBranch.final.phase === 'round_over' && teamBranch.final.phase === 'round_over') {
        expect(nextBranch.final.lastRoundOutcome.isDraw).toBe(false);
        expect(nextBranch.final.lastRoundOutcome.winningTeam).toBe(1);
        expect(teamBranch.final.lastRoundOutcome.isDraw).toBe(true);
      }
    });
  });

  describe('F15: Finish Order, Draw Detection, Level Upgrades & Victory', () => {
    it('[T1][F15] findCompletedTeam detects Team 0, Team 1, or null for incomplete finish orders in daguai and zhongguai', () => {
      expect(findCompletedTeam([], DAGUAI_CONFIG)).toBeNull();
      expect(findCompletedTeam([0, 2], DAGUAI_CONFIG)).toBeNull();
      expect(findCompletedTeam([0, 1, 2, 3], DAGUAI_CONFIG)).toBeNull();
      expect(findCompletedTeam([0, 2, 4], DAGUAI_CONFIG)).toBe(0);
      expect(findCompletedTeam([0, 1, 3, 2, 5], DAGUAI_CONFIG)).toBe(1);

      expect(findCompletedTeam([], ZHONGGUAI_CONFIG)).toBeNull();
      expect(findCompletedTeam([0, 1], ZHONGGUAI_CONFIG)).toBeNull();
      expect(findCompletedTeam([0, 2], ZHONGGUAI_CONFIG)).toBe(0);
      expect(findCompletedTeam([0, 1, 3], ZHONGGUAI_CONFIG)).toBe(1);
    });

    it('[T1][F15] computeRoundOutcome orders loserSeats clockwise from firstFinisherSeat and filters interleaved opponents out of tributeRecipientSeats', () => {
      const opts = resolveRuleOptions({}, 'traditional');

      const daguaiInterleaved = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options: opts,
        roundNumber: 1,
        finishOrder: [2, 3, 4, 0],
        dealerTeam: 0,
        teamLevels: [2, 2],
      });
      expect(daguaiInterleaved.isDraw).toBe(false);
      expect(daguaiInterleaved.loserSeats).toEqual([5, 1]);
      expect(daguaiInterleaved.loserCount).toBe(2);
      expect(daguaiInterleaved.tributeRecipientSeats).toEqual([2, 4]);

      const daguaiOneLoser = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options: opts,
        roundNumber: 1,
        finishOrder: [0, 1, 3, 2, 4],
        dealerTeam: 0,
        teamLevels: [2, 2],
      });
      expect(daguaiOneLoser.loserSeats).toEqual([5]);
      expect(daguaiOneLoser.tributeRecipientSeats).toEqual([0]);

      const zhongInterleaved = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: opts,
        roundNumber: 1,
        finishOrder: [1, 0, 3],
        dealerTeam: 1,
        teamLevels: [2, 2],
      });
      expect(zhongInterleaved.loserSeats).toEqual([2]);
      expect(zhongInterleaved.tributeRecipientSeats).toEqual([1]);
    });

    it('[T1][F15] Draw detection fires whenever firstFinisher team does not empty first, enforcing +0 levels, 0 tributes, and nextDealerTeam', () => {
      const opts = resolveRuleOptions({}, 'traditional');
      const drawCases: readonly (readonly [GuailuziMode, readonly SeatIndex[], TeamId, TeamId])[] = [
        ['daguai', [0, 1, 3, 5], 1, 0],
        ['daguai', [1, 0, 2, 4], 0, 1],
        ['zhongguai', [0, 1, 3], 1, 0],
        ['zhongguai', [1, 0, 2], 0, 1],
      ];

      for (const [mode, finishOrder, dealerTeam, expectedNextDealer] of drawCases) {
        const outcome = computeRoundOutcome({
          config: MODE_CONFIGS[mode],
          options: opts,
          roundNumber: 3,
          finishOrder,
          dealerTeam,
          teamLevels: [6, 8],
        });
        expect(outcome.isDraw).toBe(true);
        expect(outcome.winningTeam).toBeNull();
        expect(outcome.levelDelta).toBe(0);
        expect(outcome.tributeCount).toBe(0);
        expect(outcome.tributeRecipientSeats).toEqual([]);
        expect(outcome.teamLevelsAfter).toEqual([6, 8]);
        expect(outcome.nextDealerTeam).toBe(expectedNextDealer);
        expect(outcome.mustPlayTargetLevelTriggered).toBe(false);
        expect(outcome.matchWinner).toBeNull();
      }
    });

    it('[T1][F15] traditional upgradeMode applies defending +L and non-dealer +(L-1) across all loser counts in both modes', () => {
      const opts = resolveRuleOptions({ upgradeMode: 'traditional', targetLevel: 14 });
      const daguaiOrders: readonly (readonly [readonly SeatIndex[], number])[] = [
        [[0, 1, 3, 2, 4], 1],
        [[0, 1, 2, 4], 2],
        [[0, 2, 4], 3],
      ];
      for (const [finishOrder, losers] of daguaiOrders) {
        const asDealer = computeRoundOutcome({
          config: DAGUAI_CONFIG,
          options: opts,
          roundNumber: 1,
          finishOrder,
          dealerTeam: 0,
          teamLevels: [2, 2],
        });
        expect(asDealer.levelDelta).toBe(losers);
        expect(asDealer.teamLevelsAfter[0]).toBe(2 + losers);
        expect(asDealer.nextDealerTeam).toBe(0);

        const asChallenger = computeRoundOutcome({
          config: DAGUAI_CONFIG,
          options: opts,
          roundNumber: 1,
          finishOrder,
          dealerTeam: 1,
          teamLevels: [2, 2],
        });
        expect(asChallenger.levelDelta).toBe(losers - 1);
        expect(asChallenger.teamLevelsAfter[0]).toBe(2 + (losers - 1));
        expect(asChallenger.nextDealerTeam).toBe(0);
      }

      const zhongOrders: readonly (readonly [readonly SeatIndex[], number])[] = [
        [[0, 1, 2], 1],
        [[0, 2], 2],
      ];
      for (const [finishOrder, losers] of zhongOrders) {
        const asDealer = computeRoundOutcome({
          config: ZHONGGUAI_CONFIG,
          options: opts,
          roundNumber: 1,
          finishOrder,
          dealerTeam: 0,
          teamLevels: [2, 2],
        });
        expect(asDealer.levelDelta).toBe(losers);
        const asChallenger = computeRoundOutcome({
          config: ZHONGGUAI_CONFIG,
          options: opts,
          roundNumber: 1,
          finishOrder,
          dealerTeam: 1,
          teamLevels: [2, 2],
        });
        expect(asChallenger.levelDelta).toBe(losers - 1);
      }
    });

    it('[T1][F15] shanghai_tv upgradeMode applies defending +1 and non-dealer +0 regardless of loserCount in both modes', () => {
      const opts = resolveRuleOptions({ upgradeMode: 'shanghai_tv', targetLevel: 14 });
      const cases: readonly (readonly [GuailuziMode, readonly SeatIndex[]])[] = [
        ['daguai', [0, 1, 3, 2, 4]],
        ['daguai', [0, 1, 2, 4]],
        ['daguai', [0, 2, 4]],
        ['zhongguai', [0, 1, 2]],
        ['zhongguai', [0, 2]],
      ];

      for (const [mode, finishOrder] of cases) {
        const defending = computeRoundOutcome({
          config: MODE_CONFIGS[mode],
          options: opts,
          roundNumber: 1,
          finishOrder,
          dealerTeam: 0,
          teamLevels: [2, 2],
        });
        expect(defending.levelDelta).toBe(1);
        expect(defending.teamLevelsAfter).toEqual([3, 2]);

        const switching = computeRoundOutcome({
          config: MODE_CONFIGS[mode],
          options: opts,
          roundNumber: 1,
          finishOrder,
          dealerTeam: 1,
          teamLevels: [2, 2],
        });
        expect(switching.levelDelta).toBe(0);
        expect(switching.teamLevelsAfter).toEqual([2, 2]);
        expect(switching.nextDealerTeam).toBe(0);
      }
    });

    it('[T1][F15] targetLevel single_round wins immediately on decisive outcome while keeping Draw rounds non-terminal', () => {
      const singleOpts = resolveRuleOptions({ targetLevel: 'single_round' });
      const decisive = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: singleOpts,
        roundNumber: 1,
        finishOrder: [0, 2],
        dealerTeam: 1,
        teamLevels: [2, 2],
      });
      expect(decisive.isDraw).toBe(false);
      expect(decisive.matchWinner).toBe(0);

      const draw = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: singleOpts,
        roundNumber: 1,
        finishOrder: [0, 1, 3],
        dealerTeam: 0,
        teamLevels: [2, 2],
      });
      expect(draw.isDraw).toBe(true);
      expect(draw.matchWinner).toBeNull();

      const matchOver = advanceControlledRoundToMatchOver('zhongguai');
      expect(matchOver.phase).toBe('match_over');
      if (matchOver.phase === 'match_over') {
        expect(matchOver.winnerTeam).toBe(0);
      }
    });

    it('[T2][F15] mustPlayTargetLevel true clamps overshoot from below targetLevel and sets mustPlayTargetLevelTriggered without victory', () => {
      const overshootCases: readonly (readonly [RegularRank, number, 14 | 5])[] = [
        [13, 2, 14],
        [13, 3, 14],
        [12, 3, 14],
        [4, 2, 5],
        [4, 3, 5],
        [3, 3, 5],
      ];
      for (const [current, delta, targetLevel] of overshootCases) {
        const res = advanceTeamLevels([current, 2], 0, delta, { targetLevel, mustPlayTargetLevel: true }, true);
        expect(res.teamLevelsAfter[0]).toBe(targetLevel);
        expect(res.mustPlayTargetLevelTriggered).toBe(true);
        expect(
          checkMatchVictory({
            winningTeam: 0,
            currentLevel: current,
            levelDelta: delta,
            wasDealer: true,
            targetLevel,
            mustPlayTargetLevel: true,
          }),
        ).toBeNull();
      }

      const exactLandingA = advanceTeamLevels([12, 2], 0, 2, { targetLevel: 14, mustPlayTargetLevel: true }, true);
      expect(exactLandingA.teamLevelsAfter[0]).toBe(14);
      expect(exactLandingA.mustPlayTargetLevelTriggered).toBe(false);

      const exactLanding5 = advanceTeamLevels([3, 2], 0, 2, { targetLevel: 5, mustPlayTargetLevel: true }, true);
      expect(exactLanding5.teamLevelsAfter[0]).toBe(5);
      expect(exactLanding5.mustPlayTargetLevelTriggered).toBe(false);
    });

    it('[T2][F15] mustPlayTargetLevel true requires winning decisively as Dealer at targetLevel with delta > 0', () => {
      const targets: readonly (14 | 5)[] = [14, 5];
      for (const targetLevel of targets) {
        const nonDealerPositive = advanceTeamLevels(
          [targetLevel, 2],
          0,
          1,
          { targetLevel, mustPlayTargetLevel: true },
          false,
        );
        expect(nonDealerPositive.mustPlayTargetLevelTriggered).toBe(true);
        expect(
          checkMatchVictory({
            winningTeam: 0,
            currentLevel: targetLevel,
            levelDelta: 1,
            wasDealer: false,
            targetLevel,
            mustPlayTargetLevel: true,
          }),
        ).toBeNull();

        const nonDealerZero = advanceTeamLevels(
          [targetLevel, 2],
          0,
          0,
          { targetLevel, mustPlayTargetLevel: true },
          false,
        );
        expect(nonDealerZero.mustPlayTargetLevelTriggered).toBe(false);
        expect(
          checkMatchVictory({
            winningTeam: 0,
            currentLevel: targetLevel,
            levelDelta: 0,
            wasDealer: false,
            targetLevel,
            mustPlayTargetLevel: true,
          }),
        ).toBeNull();

        const dealerPositive = advanceTeamLevels(
          [targetLevel, 2],
          0,
          1,
          { targetLevel, mustPlayTargetLevel: true },
          true,
        );
        expect(dealerPositive.mustPlayTargetLevelTriggered).toBe(false);
        expect(dealerPositive.teamLevelsAfter[0]).toBe(targetLevel);
        expect(
          checkMatchVictory({
            winningTeam: 0,
            currentLevel: targetLevel,
            levelDelta: 1,
            wasDealer: true,
            targetLevel,
            mustPlayTargetLevel: true,
          }),
        ).toBe(0);
      }
    });

    it('[T2][F15] mustPlayTargetLevel false awards victory immediately upon crossing targetLevel even from below or as non-dealer', () => {
      expect(
        checkMatchVictory({
          winningTeam: 0,
          currentLevel: 13,
          levelDelta: 2,
          wasDealer: true,
          targetLevel: 14,
          mustPlayTargetLevel: false,
        }),
      ).toBe(0);
      expect(
        checkMatchVictory({
          winningTeam: 1,
          currentLevel: 4,
          levelDelta: 2,
          wasDealer: false,
          targetLevel: 5,
          mustPlayTargetLevel: false,
        }),
      ).toBe(1);
      expect(
        checkMatchVictory({
          winningTeam: 0,
          currentLevel: 14,
          levelDelta: 1,
          wasDealer: false,
          targetLevel: 14,
          mustPlayTargetLevel: false,
        }),
      ).toBe(0);
      expect(
        checkMatchVictory({
          winningTeam: 0,
          currentLevel: 12,
          levelDelta: 2,
          wasDealer: true,
          targetLevel: 14,
          mustPlayTargetLevel: false,
        }),
      ).toBeNull();

      const stored = advanceTeamLevels(
        [4, 2],
        0,
        2,
        { targetLevel: 5, mustPlayTargetLevel: false },
        true,
      );
      expect(stored.teamLevelsAfter[0]).toBe(5);
      expect(stored.mustPlayTargetLevelTriggered).toBe(false);
    });

    it('[T2][F15] checkMatchVictory and advanceTeamLevels guard zero, negative, fractional, NaN, and Infinity levelDelta safely', () => {
      const badDeltas: readonly number[] = [
        0,
        -1,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ];
      for (const delta of badDeltas) {
        expect(
          checkMatchVictory({
            winningTeam: 0,
            currentLevel: 14,
            levelDelta: delta,
            wasDealer: true,
            targetLevel: 14,
            mustPlayTargetLevel: true,
          }),
        ).toBeNull();
        const adv = advanceTeamLevels(
          [7, 3],
          0,
          delta,
          { targetLevel: 14, mustPlayTargetLevel: true },
          true,
        );
        expect(adv.teamLevelsAfter).toEqual([7, 3]);
        expect(adv.mustPlayTargetLevelTriggered).toBe(false);
      }

      const frac = advanceTeamLevels(
        [7, 3],
        0,
        2.9,
        { targetLevel: 14, mustPlayTargetLevel: true },
        true,
      );
      expect(frac.teamLevelsAfter).toEqual([9, 3]);
    });

    it('[T2][F15] computeRoundOutcome throws RangeError on invalid inputs and findCompletedTeam rejects duplicate or double-completed orders', () => {
      const baseOpts = resolveRuleOptions({}, 'traditional');
      const invalidParams: readonly ComputeRoundOutcomeParams[] = [
        { config: ZHONGGUAI_CONFIG, options: baseOpts, roundNumber: 0, finishOrder: [0, 2], dealerTeam: 0, teamLevels: [2, 2] },
        { config: ZHONGGUAI_CONFIG, options: baseOpts, roundNumber: -1, finishOrder: [0, 2], dealerTeam: 0, teamLevels: [2, 2] },
        { config: ZHONGGUAI_CONFIG, options: baseOpts, roundNumber: 1.5, finishOrder: [0, 2], dealerTeam: 0, teamLevels: [2, 2] },
        { config: ZHONGGUAI_CONFIG, options: baseOpts, roundNumber: 1, finishOrder: [0, 5], dealerTeam: 0, teamLevels: [2, 2] },
        { config: ZHONGGUAI_CONFIG, options: baseOpts, roundNumber: 1, finishOrder: [0, 0, 2], dealerTeam: 0, teamLevels: [2, 2] },
        { config: ZHONGGUAI_CONFIG, options: baseOpts, roundNumber: 1, finishOrder: [], dealerTeam: 0, teamLevels: [2, 2] },
        { config: ZHONGGUAI_CONFIG, options: baseOpts, roundNumber: 1, finishOrder: [0, 1], dealerTeam: 0, teamLevels: [2, 2] },
        { config: ZHONGGUAI_CONFIG, options: baseOpts, roundNumber: 1, finishOrder: [0, 1, 2, 3], dealerTeam: 0, teamLevels: [2, 2] },
        { config: ZHONGGUAI_CONFIG, options: baseOpts, roundNumber: 1, finishOrder: [0, 2, 1], dealerTeam: 0, teamLevels: [2, 2] },
      ];
      for (const params of invalidParams) {
        expect(() => computeRoundOutcome(params)).toThrow(RangeError);
      }

      expect(findCompletedTeam([0, 1, 2, 3], ZHONGGUAI_CONFIG)).toBeNull();
      expect(findCompletedTeam([0, 0], ZHONGGUAI_CONFIG)).toBeNull();
      expect(findCompletedTeam([0, 5], ZHONGGUAI_CONFIG)).toBeNull();
    });

    it('[T2][F15] live Draw round via applyAction switches dealerTeam to firstFinisher team without upgrade and skips tribute directly to playing', () => {
      const init = buildControlledPlayingState({
        mode: 'zhongguai',
        dealerTeam: 1,
        teamLevels: [4, 7],
        options: { targetLevel: 14 },
        hands: [
          [],
          [],
          [makeRegularCard('spades', 8, 0)],
          [makeRegularCard('hearts', 10, 0)],
        ],
        finishOrder: [0, 1],
        currentTurnSeat: 3,
      });

      const drawOver = expectOk(
        applyAction(init, { type: 'play', seat: 3, cardIds: ['d0-hearts-10'] }),
      );
      expect(drawOver.phase).toBe('round_over');
      expect(drawOver.dealerTeam).toBe(0);
      expect(drawOver.teamLevels).toEqual([4, 7]);
      expect(drawOver.trumpRank).toBe(4);
      if (drawOver.phase === 'round_over') {
        expect(drawOver.lastRoundOutcome.isDraw).toBe(true);
      }

      const round2 = expectOk(applyAction(drawOver, { type: 'start_next_round', seed: 1515 }));
      expect(round2.phase).toBe('playing');
      expect(round2.roundNumber).toBe(2);
      expect(round2.currentTurnSeat).toBe(0);
      expect(round2.tribute).toBeNull();
      expect(round2.roundTributeSwaps).toEqual([]);
      assertRoundStartHands(round2, 'F15 live draw round 2');
    });

    it('[T3][F15] multi-round 必打A and 必打5 ladder progression reaches match_over via live applyAction across traditional and shanghai_tv', () => {
      const runLadder = (
        preset: 'traditional' | 'shanghai_tv',
        startLevel: RegularRank,
        targetLevel: 14 | 5,
      ) => {
        const r1 = buildControlledPlayingState({
          mode: 'zhongguai',
          preset,
          dealerTeam: 0,
          teamLevels: [startLevel, 2],
          options: { targetLevel, mustPlayTargetLevel: true },
          hands: [
            [],
            [makeRegularCard('spades', 8, 0)],
            [makeRegularCard('clubs', 10, 0)],
            [makeRegularCard('hearts', 9, 0)],
          ],
          finishOrder: [0],
          currentTurnSeat: 2,
        });
        const r1Over = expectOk(
          applyAction(r1, { type: 'play', seat: 2, cardIds: ['d0-clubs-10'] }),
        );
        expect(r1Over.phase).toBe('round_over');
        expect(r1Over.teamLevels[0]).toBe(targetLevel);
        expect(r1Over.trumpRank).toBe(targetLevel);

        let r2: GameState = expectOk(applyAction(r1Over, { type: 'start_next_round', seed: 1555 }));
        expect(r2.phase).toBe('tribute');
        let step = 0;
        while (r2.phase === 'tribute' || r2.phase === 'return_tribute') {
          r2 = stepBotOnce(r2, 1555, step, 'normal', 'normal').nextState;
          step += 1;
        }
        expect(r2.phase).toBe('playing');
        expect(r2.trumpRank).toBe(targetLevel);

        const r2NearEnd = buildControlledPlayingState({
          mode: 'zhongguai',
          preset,
          dealerTeam: 0,
          teamLevels: r2.teamLevels,
          roundNumber: 2,
          options: { targetLevel, mustPlayTargetLevel: true },
          hands: [
            [],
            [makeRegularCard('spades', 8, 0)],
            [makeRegularCard('clubs', 10, 0)],
            [makeRegularCard('hearts', 9, 0)],
          ],
          finishOrder: [0],
          currentTurnSeat: 2,
        });
        const victory = expectOk(
          applyAction(r2NearEnd, { type: 'play', seat: 2, cardIds: ['d0-clubs-10'] }),
        );
        expect(victory.phase).toBe('match_over');
        if (victory.phase === 'match_over') {
          expect(victory.winnerTeam).toBe(0);
          expect(victory.lastRoundOutcome.mustPlayTargetLevelTriggered).toBe(false);
        }
      };

      runLadder('traditional', 13, 14);
      runLadder('shanghai_tv', 4, 5);
    });

    it('[T3][F15] combinatorial scoring sweep satisfies seat partition, level bounds, and mutual-exclusion invariants', () => {
      const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
      const upgradeModes: readonly UpgradeMode[] = ['traditional', 'shanghai_tv'];
      const targetLevels: readonly TargetLevel[] = [14, 5, 'single_round'];
      const mustPlays: readonly boolean[] = [true, false];
      const dealers: readonly TeamId[] = [0, 1];
      const levelPairs: readonly TeamLevels[] = [
        [2, 2],
        [4, 4],
        [5, 5],
        [13, 12],
        [14, 14],
      ];

      for (const mode of modes) {
        const config = MODE_CONFIGS[mode];
        const orders: readonly (readonly SeatIndex[])[] =
          mode === 'daguai'
            ? [
                [0, 2, 4],
                [0, 1, 2, 4],
                [0, 1, 3, 2, 4],
                [0, 1, 3, 5],
              ]
            : [
                [0, 2],
                [0, 1, 2],
                [0, 1, 3],
              ];
        for (const upgradeMode of upgradeModes) {
          for (const targetLevel of targetLevels) {
            for (const mustPlayTargetLevel of mustPlays) {
              for (const dealerTeam of dealers) {
                for (const teamLevels of levelPairs) {
                  for (const finishOrder of orders) {
                    const outcome = computeRoundOutcome({
                      config,
                      options: { upgradeMode, targetLevel, mustPlayTargetLevel },
                      roundNumber: 1,
                      finishOrder,
                      dealerTeam,
                      teamLevels,
                    });
                    const allSeats = new Set<SeatIndex>([
                      ...outcome.finishOrder,
                      ...outcome.loserSeats,
                    ]);
                    expect(allSeats.size).toBe(config.playerCount);
                    expect(outcome.teamLevelsAfter[0]).toBeGreaterThanOrEqual(2);
                    expect(outcome.teamLevelsAfter[0]).toBeLessThanOrEqual(14);
                    expect(outcome.teamLevelsAfter[1]).toBeGreaterThanOrEqual(2);
                    expect(outcome.teamLevelsAfter[1]).toBeLessThanOrEqual(14);
                    if (outcome.matchWinner !== null) {
                      expect(outcome.mustPlayTargetLevelTriggered).toBe(false);
                    }
                  }
                }
              }
            }
          }
        }
      }
    });
  });

  describe('F16: Tribute & Return-Tribute (进贡/还贡)', () => {
    it('[T1][F16] daguai getEligibleTributeCards ranks big_joker > small_joker > trump > A > ... > 2 and returns all tied-max cards', () => {
      const handBig: readonly Card[] = [
        makeJokerCard('big', 0),
        makeJokerCard('big', 1),
        makeJokerCard('small', 0),
        makeRegularCard('spades', 5, 0),
        makeRegularCard('hearts', 14, 0),
      ];
      expect(getEligibleTributeCards(handBig, 5, false).map((c) => c.id)).toEqual([
        'd0-joker-big',
        'd1-joker-big',
      ]);

      const handSmall: readonly Card[] = [
        makeJokerCard('small', 0),
        makeRegularCard('spades', 5, 0),
        makeRegularCard('hearts', 14, 0),
      ];
      expect(getEligibleTributeCards(handSmall, 5, false).map((c) => c.id)).toEqual([
        'd0-joker-small',
      ]);

      const handTrumps: readonly Card[] = [
        makeRegularCard('spades', 5, 0),
        makeRegularCard('hearts', 5, 0),
        makeRegularCard('clubs', 5, 0),
        makeRegularCard('spades', 14, 0),
      ];
      expect(getEligibleTributeCards(handTrumps, 5, false).map((c) => c.id)).toEqual([
        'd0-spades-5',
        'd0-hearts-5',
        'd0-clubs-5',
      ]);
    });

    it('[T1][F16] zhongguai enforces 贡将不贡怪: skips jokers and rejects joker tribute with INVALID_TRIBUTE_CARD', () => {
      const hand: readonly Card[] = [
        makeJokerCard('big', 0),
        makeJokerCard('small', 0),
        makeRegularCard('spades', 4, 0),
        makeRegularCard('hearts', 14, 0),
        makeRegularCard('clubs', 3, 0),
      ];

      expect(getEligibleTributeCards(hand, 4, true).map((c) => c.id)).toEqual(['d0-spades-4']);
      expect(getEligibleTributeCards(hand, 4, false).map((c) => c.id)).toEqual(['d0-joker-big']);

      const noTrumpHand: readonly Card[] = [
        makeJokerCard('big', 0),
        makeRegularCard('hearts', 14, 0),
        makeRegularCard('clubs', 3, 0),
      ];
      expect(getEligibleTributeCards(noTrumpHand, 4, true).map((c) => c.id)).toEqual([
        'd0-hearts-14',
      ]);

      const state = buildControlledTributeState({
        mode: 'zhongguai',
        pinnedHands: {
          1: [makeJokerCard('big', 0), makeJokerCard('small', 0), makeRegularCard('spades', 4, 0)],
          3: [makeRegularCard('hearts', 4, 0)],
        },
        finishOrder: [0, 2],
      });
      expect(state.trumpRank).toBe(4);
      expect(expectErr(applyTribute(state, 1, 'd0-joker-big')).code).toBe('INVALID_TRIBUTE_CARD');
      expect(expectErr(applyTribute(state, 1, 'd0-joker-small')).code).toBe('INVALID_TRIBUTE_CARD');
      const okSub = expectOk(applyTribute(state, 1, 'd0-spades-4'));
      expect(okSub.tribute.stage).toBe('collecting');
    });

    it('[T1][F16] computeTributePlan pairs descending by effective rank with deterministic clockwise tie-breaking from firstFinisherSeat', () => {
      const subsA: readonly TributeRecord[] = [
        { giverSeat: 5, card: makeRegularCard('diamonds', 14, 0) },
        { giverSeat: 1, card: makeRegularCard('spades', 14, 0) },
        { giverSeat: 3, card: makeJokerCard('small', 0) },
      ];
      const subsB: readonly TributeRecord[] = [
        requireDefined(subsA[2], 's2'),
        requireDefined(subsA[0], 's0'),
        requireDefined(subsA[1], 's1'),
      ];

      const planA = computeTributePlan(subsA, [0, 2, 4], 0, 2, 6);
      const planB = computeTributePlan(subsB, [0, 2, 4], 0, 2, 6);

      expect(planA).toEqual(planB);
      expect(planA.map((p) => [p.giverSeat, p.recipientSeat])).toEqual([
        [3, 0],
        [1, 2],
        [5, 4],
      ]);
    });

    it('[T1][F16] standard Shanghai rules enforce NO 抗贡 even when a loser holds multiple big_jokers in both modes', () => {
      const daguaiSeed = 61;
      const daguaiDealtSeat1 = requireDefined(dealHands('daguai', daguaiSeed)[1], 'daguai dealt[1]');
      const daguaiBigJokers = daguaiDealtSeat1.filter(
        (card) => card.kind === 'joker' && card.joker === 'big',
      );
      expect(daguaiBigJokers.length).toBe(3);

      const daguaiRoundOver = advanceControlledRoundToRoundOver('daguai');
      expect(daguaiRoundOver.phase).toBe('round_over');
      if (daguaiRoundOver.phase !== 'round_over') {
        throw new Error('Expected daguai round_over');
      }
      expect(daguaiRoundOver.lastRoundOutcome.isDraw).toBe(false);
      expect(daguaiRoundOver.lastRoundOutcome.loserSeats).toContain(1);
      expect(daguaiRoundOver.trumpRank).toBe(5);

      const daguaiNext = expectOk(
        applyAction(daguaiRoundOver, { type: 'start_next_round', seed: daguaiSeed }),
        'daguai start_next_round NO 抗贡',
      );
      expect(daguaiNext.phase).toBe('tribute');
      if (daguaiNext.phase !== 'tribute') {
        throw new Error('Expected daguai tribute phase (NO 抗贡)');
      }
      expect(daguaiNext.roundSeed).toBe(daguaiSeed);
      expect(daguaiNext.tribute.pendingRequirements.length).toBe(3);
      const d1Req = requireDefined(
        daguaiNext.tribute.pendingRequirements.find((r) => r.giverSeat === 1),
        'd1Req',
      );
      const daguaiExpectedBigIds = daguaiBigJokers.map((card) => card.id).sort();
      expect([...d1Req.eligibleCardIds].sort()).toEqual(daguaiExpectedBigIds);
      const daguaiBigId = requireDefined(d1Req.eligibleCardIds[0], 'daguaiBigId');
      const daguaiAfterSubmit = expectOk(
        applyAction(daguaiNext, { type: 'submit_tribute', seat: 1, cardId: daguaiBigId }),
        'daguai submit big_joker tribute',
      );
      expect(daguaiAfterSubmit.phase).toBe('tribute');
      if (daguaiAfterSubmit.phase === 'tribute') {
        expect(
          daguaiAfterSubmit.tribute.submitted.some(
            (record) => record.giverSeat === 1 && record.card.id === daguaiBigId,
          ),
        ).toBe(true);
      }

      const zhongSeed = 26;
      const zhongDealtSeat1 = requireDefined(
        dealHands('zhongguai', zhongSeed)[1],
        'zhongguai dealt[1]',
      );
      const zhongBigJokers = zhongDealtSeat1.filter(
        (card) => card.kind === 'joker' && card.joker === 'big',
      );
      expect(zhongBigJokers.length).toBe(2);

      const zhongRoundOver = advanceControlledRoundToRoundOver('zhongguai');
      expect(zhongRoundOver.phase).toBe('round_over');
      if (zhongRoundOver.phase !== 'round_over') {
        throw new Error('Expected zhongguai round_over');
      }
      expect(zhongRoundOver.lastRoundOutcome.isDraw).toBe(false);
      expect(zhongRoundOver.lastRoundOutcome.loserSeats).toContain(1);
      expect(zhongRoundOver.trumpRank).toBe(4);

      const zhongNext = expectOk(
        applyAction(zhongRoundOver, { type: 'start_next_round', seed: zhongSeed }),
        'zhongguai start_next_round NO 抗贡',
      );
      expect(zhongNext.phase).toBe('tribute');
      if (zhongNext.phase !== 'tribute') {
        throw new Error('Expected zhongguai tribute phase (NO 抗贡)');
      }
      expect(zhongNext.roundSeed).toBe(zhongSeed);
      expect(zhongNext.tribute.pendingRequirements.length).toBe(2);
      const z1Req = requireDefined(
        zhongNext.tribute.pendingRequirements.find((r) => r.giverSeat === 1),
        'z1Req',
      );
      const z1Hand = requireDefined(zhongNext.hands[1], 'z1Hand');
      const zhongExpectedRegularIds = getEligibleTributeCards(
        z1Hand,
        zhongNext.trumpRank,
        true,
      )
        .map((card) => card.id)
        .sort();
      expect(zhongExpectedRegularIds.length).toBeGreaterThanOrEqual(1);
      expect([...z1Req.eligibleCardIds].sort()).toEqual(zhongExpectedRegularIds);
      for (const bigJoker of zhongBigJokers) {
        expect(z1Req.eligibleCardIds).not.toContain(bigJoker.id);
      }

      const zhongBigId = requireDefined(zhongBigJokers[0], 'zhongBig0').id;
      expect(
        expectErr(
          applyAction(zhongNext, { type: 'submit_tribute', seat: 1, cardId: zhongBigId }),
          'zhongguai reject big_joker tribute',
        ).code,
      ).toBe('INVALID_TRIBUTE_CARD');

      const zhongRegularId = requireDefined(z1Req.eligibleCardIds[0], 'zhongRegularId');
      const zhongAfterSubmit = expectOk(
        applyAction(zhongNext, { type: 'submit_tribute', seat: 1, cardId: zhongRegularId }),
        'zhongguai submit eligible regular tribute',
      );
      expect(zhongAfterSubmit.phase).toBe('tribute');
      if (zhongAfterSubmit.phase === 'tribute') {
        expect(
          zhongAfterSubmit.tribute.submitted.some(
            (record) => record.giverSeat === 1 && record.card.id === zhongRegularId,
          ),
        ).toBe(true);
      }
    });

    it('[T1][F16] return tribute accepts ANY owned card including exact received tributeCard and restores exact 27-card hands', () => {
      const tribute = buildControlledTributeState({
        mode: 'zhongguai',
        pinnedHands: {
          1: [makeRegularCard('spades', 4, 0)],
          3: [makeRegularCard('hearts', 4, 0)],
        },
        finishOrder: [0, 2],
      });

      const t1 = expectOk(applyTribute(tribute, 1, 'd0-spades-4'));
      expect(t1.hands[1]?.length).toBe(26);
      const returning = expectOk(applyTribute(t1, 3, 'd0-hearts-4'));
      expect(returning.phase).toBe('return_tribute');
      expect(returning.hands[0]?.length).toBe(28);
      expect(returning.hands[2]?.length).toBe(28);

      const r1 = expectOk(applyReturnTribute(returning, 0, 'd0-spades-4'));
      expect(r1.hands[0]?.length).toBe(27);
      expect(r1.hands[1]?.length).toBe(27);
      expect(r1.hands[1]?.some((c) => c.id === 'd0-spades-4')).toBe(true);

      const seat2Card = requireDefined(r1.hands[2]?.[r1.hands[2].length - 1], 'seat2Lowest');
      const playing = expectOk(applyReturnTribute(r1, 2, seat2Card.id));
      expect(playing.phase).toBe('playing');
      assertRoundStartHands(playing, 'F16 return tribute complete');
    });

    it('[T1][F16] tributeLeadMode sets Round 2 opening leader to firstFinisher vs highestTributeGiver including clockwise tiebreak', () => {
      const runLeadCheck = (tributeLeadMode: 'first_finisher' | 'highest_tribute_giver') => {
        const tribute = buildControlledTributeState({
          mode: 'zhongguai',
          options: { tributeLeadMode },
          pinnedHands: {
            1: [makeRegularCard('spades', 4, 0)],
            3: [makeRegularCard('hearts', 4, 0)],
          },
          finishOrder: [2, 0],
        });
        let s: GameState = expectOk(applyTribute(tribute, 3, 'd0-hearts-4'));
        s = expectOk(applyTribute(s, 1, 'd0-spades-4'));
        expect(s.phase).toBe('return_tribute');
        if (s.phase === 'return_tribute') {
          expect(s.tribute.highestTributeGiverSeat).toBe(3);
        }
        while (s.phase === 'return_tribute') {
          const ret: PendingReturnTribute = requireDefined(s.tribute.pendingReturns[0], 'ret');
          const hand: readonly Card[] = requireDefined(s.hands[ret.recipientSeat], 'hand');
          s = expectOk(
            applyReturnTribute(s, ret.recipientSeat, requireDefined(hand[hand.length - 1], 'c').id),
          );
        }
        return s.currentTurnSeat;
      };

      expect(runLeadCheck('first_finisher')).toBe(2);
      expect(runLeadCheck('highest_tribute_giver')).toBe(3);
    });

    it('[T2][F16] multi-giver tribute and multi-recipient return accept out-of-order pending submissions while preserving canonical swap order', () => {
      const tribute = buildControlledTributeState({
        mode: 'daguai',
        pinnedHands: {
          1: [makeJokerCard('big', 0)],
          3: [makeJokerCard('small', 0)],
          5: [makeJokerCard('big', 1)],
        },
        finishOrder: [0, 2, 4],
      });
      expect(tribute.currentTurnSeat).toBe(1);

      let s: GameState = expectOk(applyTribute(tribute, 5, 'd1-joker-big'));
      expect(s.currentTurnSeat).toBe(1);
      s = expectOk(applyTribute(s, 1, 'd0-joker-big'));
      expect(s.currentTurnSeat).toBe(3);
      s = expectOk(applyTribute(s, 3, 'd0-joker-small'));
      expect(s.phase).toBe('return_tribute');
      expect(s.currentTurnSeat).toBe(0);

      const ret4Card = requireDefined(s.hands[4]?.[s.hands[4].length - 1], 'r4');
      s = expectOk(applyReturnTribute(s, 4, ret4Card.id));
      expect(s.currentTurnSeat).toBe(0);

      const ret2Card = requireDefined(s.hands[2]?.[s.hands[2].length - 1], 'r2');
      s = expectOk(applyReturnTribute(s, 2, ret2Card.id));
      expect(s.currentTurnSeat).toBe(0);

      const ret0Card = requireDefined(s.hands[0]?.[s.hands[0].length - 1], 'r0');
      s = expectOk(applyReturnTribute(s, 0, ret0Card.id));

      expect(s.phase).toBe('playing');
      expect(s.roundTributeSwaps.map((swap) => swap.recipientSeat)).toEqual([0, 2, 4]);
      assertRoundStartHands(s, 'F16 out-of-order 6P');
    });

    it('[T2][F16] applyTribute and applyReturnTribute enforce exact error codes and precedence across all failure branches', () => {
      const tribute = buildControlledTributeState({
        mode: 'zhongguai',
        pinnedHands: {
          1: [makeRegularCard('spades', 4, 0), makeRegularCard('clubs', 3, 0)],
          3: [makeRegularCard('hearts', 4, 0)],
        },
        finishOrder: [0, 2],
      });

      expect(expectErr(runtimeTributeBoundary.submitTribute(tribute, 5, 'x')).code).toBe(
        'INVALID_SEAT',
      );
      expect(expectErr(applyTribute(tribute, 0, 'x')).code).toBe('NOT_YOUR_TURN');
      expect(expectErr(runtimeTributeBoundary.submitTribute(tribute, 1, 999)).code).toBe(
        'CARDS_NOT_IN_HAND',
      );
      expect(expectErr(applyTribute(tribute, 1, 'd0-hearts-4')).code).toBe('CARDS_NOT_IN_HAND');
      expect(expectErr(applyTribute(tribute, 1, 'd0-clubs-3')).code).toBe('INVALID_TRIBUTE_CARD');

      const afterFirst = expectOk(applyTribute(tribute, 1, 'd0-spades-4'));
      expect(expectErr(applyTribute(afterFirst, 1, 'd0-clubs-3')).code).toBe('NOT_YOUR_TURN');

      const returning = expectOk(applyTribute(afterFirst, 3, 'd0-hearts-4'));
      expect(expectErr(applyTribute(returning, 1, 'x')).code).toBe('INVALID_PHASE');
      expect(expectErr(runtimeTributeBoundary.submitReturn(returning, 5, 'x')).code).toBe(
        'INVALID_SEAT',
      );
      expect(expectErr(applyReturnTribute(returning, 1, 'x')).code).toBe('NOT_YOUR_TURN');
      expect(expectErr(runtimeTributeBoundary.submitReturn(returning, 0, 123)).code).toBe(
        'INVALID_RETURN_CARD',
      );
      expect(expectErr(applyReturnTribute(returning, 0, 'nonexistent-card')).code).toBe(
        'INVALID_RETURN_CARD',
      );
    });

    it('[T2][F16] third-party returnCard privacy masks returnCard to null for non-participants across return_tribute, playing, round_over, and match_over', () => {
      const tribute = buildControlledTributeState({
        mode: 'daguai',
        options: { targetLevel: 'single_round' },
        pinnedHands: {
          0: [makeJokerCard('big', 1)],
          1: [makeJokerCard('big', 0)],
          2: [makeJokerCard('big', 2)],
          3: [makeJokerCard('small', 0)],
        },
        finishOrder: [0, 5, 2, 4],
      });
      for (const seat of ALL_SEATS) {
        const view = toPlayerView(tribute, seat);
        if (view.phase === 'tribute') {
          if (seat === 1 || seat === 3) {
            expect(view.tribute.myRequirement?.giverSeat).toBe(seat);
          } else {
            expect(view.tribute.myRequirement).toBeNull();
          }
        }
      }

      let state: GameState = expectOk(applyTribute(tribute, 1, 'd0-joker-big'));
      state = expectOk(applyTribute(state, 3, 'd0-joker-small'));
      expect(state.phase).toBe('return_tribute');

      const ret0Card = requireDefined(state.hands[0]?.[state.hands[0].length - 1], 'ret0');
      state = expectOk(applyReturnTribute(state, 0, ret0Card.id));
      expect(state.phase).toBe('return_tribute');

      for (const seat of ALL_SEATS) {
        const view = toPlayerView(state, seat);
        if (view.phase === 'return_tribute') {
          const swap = requireDefined(view.tribute.completedSwaps[0], 'swap0');
          expect(swap.tributeCard.id).toBe('d0-joker-big');
          if (seat === 0 || seat === 1) {
            expect(swap.returnCard?.id).toBe(ret0Card.id);
          } else {
            expect(swap.returnCard).toBeNull();
          }
          if (seat === 2) {
            expect(view.tribute.myPendingReturn?.recipientSeat).toBe(2);
          } else {
            expect(view.tribute.myPendingReturn).toBeNull();
          }
        }
      }

      const ret2Card = requireDefined(state.hands[2]?.[state.hands[2].length - 1], 'ret2');
      state = expectOk(applyReturnTribute(state, 2, ret2Card.id));
      expect(state.phase).toBe('playing');

      for (const seat of ALL_SEATS) {
        const view = toPlayerView(state, seat);
        expect(view.roundTributeSwaps.length).toBe(2);
        for (const swap of view.roundTributeSwaps) {
          const participant = seat === swap.giverSeat || seat === swap.recipientSeat;
          expect(swap.returnCard !== null).toBe(participant);
        }
      }

      const roundOverViewCheck: GameState = {
        ...state,
        phase: 'round_over',
        currentTurnSeat: null,
        trick: null,
        tribute: null,
        lastRoundOutcome: tribute.lastRoundOutcome,
        winnerTeam: null,
      };
      for (const seat of ALL_SEATS) {
        const view = toPlayerView(roundOverViewCheck, seat);
        for (const swap of view.roundTributeSwaps) {
          expect(swap.returnCard !== null).toBe(
            seat === swap.giverSeat || seat === swap.recipientSeat,
          );
        }
      }

      const matchOverViewCheck: GameState = {
        ...state,
        phase: 'match_over',
        currentTurnSeat: null,
        trick: null,
        tribute: null,
        lastRoundOutcome: tribute.lastRoundOutcome,
        winnerTeam: 0,
      };
      for (const seat of ALL_SEATS) {
        const view = toPlayerView(matchOverViewCheck, seat);
        for (const swap of view.roundTributeSwaps) {
          expect(swap.returnCard !== null).toBe(
            seat === swap.giverSeat || seat === swap.recipientSeat,
          );
        }
      }
    });

    it('[T2][F16] getEligibleTributeCards handles empty hand, joker-only hand, and 1-card hand cleanly', () => {
      expect(getEligibleTributeCards([], 2, false)).toEqual([]);
      expect(getEligibleTributeCards([], 2, true)).toEqual([]);

      const jokersOnly: readonly Card[] = [makeJokerCard('small', 0), makeJokerCard('big', 0)];
      expect(getEligibleTributeCards(jokersOnly, 2, true)).toEqual([]);
      expect(getEligibleTributeCards(jokersOnly, 2, false).map((c) => c.id)).toEqual([
        'd0-joker-big',
      ]);

      const singleCard: readonly Card[] = [makeRegularCard('diamonds', 3, 0)];
      expect(getEligibleTributeCards(singleCard, 2, true).map((c) => c.id)).toEqual([
        'd0-diamonds-3',
      ]);
    });

    it('[T2][F16] new-round trumpRank governs Round 2 tribute eligibility after level upgrade', () => {
      const seed = 1;
      const dealtSeat1 = requireDefined(dealHands('zhongguai', seed)[1], 'dealtSeat1');
      expect(dealtSeat1.some((c) => c.kind === 'regular' && c.rank === 5)).toBe(true);
      expect(dealtSeat1.some((c) => c.kind === 'regular' && c.rank === 3)).toBe(true);
      expect(dealtSeat1.some((c) => c.kind === 'regular' && c.rank === 14)).toBe(true);

      const round1NearFinish = buildControlledPlayingState({
        mode: 'zhongguai',
        dealerTeam: 0,
        teamLevels: [3, 2],
        options: { targetLevel: 14 },
        finishOrder: [0],
        currentTurnSeat: 2,
        hands: [
          [],
          [makeRegularCard('spades', 8, 0)],
          [makeRegularCard('clubs', 10, 0)],
          [makeRegularCard('hearts', 9, 0)],
        ],
      });
      expect(round1NearFinish.trumpRank).toBe(3);

      const roundOver = expectOk(
        applyAction(round1NearFinish, { type: 'play', seat: 2, cardIds: ['d0-clubs-10'] }),
        'finish round 1 for upgrade 3 -> 5',
      );
      expect(roundOver.phase).toBe('round_over');
      expect(roundOver.teamLevels).toEqual([5, 2]);
      expect(roundOver.trumpRank).toBe(5);

      const nextRound = expectOk(
        applyAction(roundOver, { type: 'start_next_round', seed }),
        'start_next_round with upgraded trumpRank 5',
      );
      expect(nextRound.phase).toBe('tribute');
      if (nextRound.phase !== 'tribute') {
        throw new Error('Expected tribute phase on upgraded Round 2');
      }
      expect(nextRound.trumpRank).toBe(5);
      expect(nextRound.teamLevels).toEqual([5, 2]);
      expect(nextRound.roundNumber).toBe(2);

      const seat1Req = requireDefined(
        nextRound.tribute.pendingRequirements.find((r) => r.giverSeat === 1),
        'seat1Req',
      );
      const seat1Hand = requireDefined(nextRound.hands[1], 'seat1Hand');
      const rank5Cards = seat1Hand.filter((c) => c.kind === 'regular' && c.rank === 5);
      const oldTrump3 = requireDefined(
        seat1Hand.find((c) => c.kind === 'regular' && c.rank === 3),
        'oldTrump3',
      );
      const ace14 = requireDefined(
        seat1Hand.find((c) => c.kind === 'regular' && c.rank === 14),
        'ace14',
      );
      const newTrump5 = requireDefined(rank5Cards[0], 'newTrump5');

      expect(seat1Req.eligibleCardIds.length).toBeGreaterThanOrEqual(1);
      expect([...seat1Req.eligibleCardIds].sort()).toEqual(rank5Cards.map((c) => c.id).sort());
      for (const eligibleId of seat1Req.eligibleCardIds) {
        const card = requireDefined(
          seat1Hand.find((c) => c.id === eligibleId),
          `eligible card ${eligibleId}`,
        );
        expect(card.kind === 'regular' && card.rank === 5).toBe(true);
      }

      expect(
        expectErr(
          applyAction(nextRound, { type: 'submit_tribute', seat: 1, cardId: oldTrump3.id }),
          'reject old trump rank 3',
        ).code,
      ).toBe('INVALID_TRIBUTE_CARD');
      expect(
        expectErr(
          applyAction(nextRound, { type: 'submit_tribute', seat: 1, cardId: ace14.id }),
          'reject Ace rank 14 below new trump 5',
        ).code,
      ).toBe('INVALID_TRIBUTE_CARD');

      const okState = expectOk(
        applyAction(nextRound, { type: 'submit_tribute', seat: 1, cardId: newTrump5.id }),
        'accept new trump rank 5',
      );
      expect(okState.phase).toBe('tribute');
      if (okState.phase === 'tribute') {
        expect(okState.tribute.submitted[0]?.card.id).toBe(newTrump5.id);
      }
      assertCardConservation(okState, 'F16 upgraded trumpRank Round 2 tribute');
    });

    it('[T2][F16] computeTributePlan handles empty submissions, mismatched lengths, and 3-way tie clockwise from non-zero firstFinisherSeat', () => {
      expect(computeTributePlan([], [], 0, 2, 6)).toEqual([]);
      expect(
        computeTributePlan(
          [{ giverSeat: 1, card: makeRegularCard('spades', 14, 0) }],
          [0, 2],
          0,
          2,
          6,
        ).length,
      ).toBe(1);

      const tiedSubs: readonly TributeRecord[] = [
        { giverSeat: 3, card: makeRegularCard('clubs', 14, 0) },
        { giverSeat: 1, card: makeRegularCard('hearts', 14, 0) },
        { giverSeat: 5, card: makeRegularCard('spades', 14, 0) },
      ];
      const plan = computeTributePlan(tiedSubs, [4, 0, 2], 4, 2, 6);
      expect(plan.map((p) => [p.giverSeat, p.recipientSeat])).toEqual([
        [5, 4],
        [1, 0],
        [3, 2],
      ]);
    });

    it('[T3][F16] live Round 1 -> Round 2 tribute lifecycle compares daguai joker-inclusive + highest_tribute_giver vs zhongguai 贡将不贡怪 + first_finisher', () => {
      const daguaiR1 = runSingleRound({
        mode: 'daguai',
        seed: 4003,
        options: { targetLevel: 5, mustPlayTargetLevel: true, tributeLeadMode: 'highest_tribute_giver' },
      });
      let dState: GameState = expectOk(applyAction(daguaiR1.finalState, { type: 'start_next_round' }));
      expect(dState.phase).toBe('tribute');
      let dJokerTributed = false;
      let dHighestGiver: SeatIndex | null = null;
      let dStep = 0;
      while (dState.phase === 'tribute' || dState.phase === 'return_tribute') {
        const prev = dState;
        const stepped = stepBotOnce(prev, 40030, dStep, 'normal', 'normal');
        if (stepped.action.type === 'submit_tribute' && prev.phase === 'tribute') {
          const submittedCardId = stepped.action.cardId;
          const card = prev.hands[stepped.action.seat]?.find((c) => c.id === submittedCardId);
          if (card?.kind === 'joker') {
            dJokerTributed = true;
          }
        }
        dState = stepped.nextState;
        if (dState.phase === 'return_tribute') {
          dHighestGiver = dState.tribute.highestTributeGiverSeat;
        }
        dStep += 1;
      }
      expect(dJokerTributed).toBe(true);
      expect(dState.phase).toBe('playing');
      expect(dState.currentTurnSeat).toBe(dHighestGiver);
      assertRoundStartHands(dState, 'T3-F16 daguai R2');
      assertNoHiddenInfoLeakage(dState, 'T3-F16 daguai R2');

      const zhongR1 = runSingleRound({
        mode: 'zhongguai',
        seed: 4102,
        options: { targetLevel: 5, mustPlayTargetLevel: true, tributeLeadMode: 'first_finisher' },
      });
      let zState: GameState = expectOk(applyAction(zhongR1.finalState, { type: 'start_next_round' }));
      expect(zState.phase).toBe('tribute');
      const zFirstFinisher = zState.phase === 'tribute' ? zState.tribute.firstFinisherSeat : 0;
      let zStep = 0;
      while (zState.phase === 'tribute' || zState.phase === 'return_tribute') {
        const prev = zState;
        const stepped = stepBotOnce(prev, 41020, zStep, 'normal', 'normal');
        if (stepped.action.type === 'submit_tribute' && prev.phase === 'tribute') {
          const submittedCardId = stepped.action.cardId;
          const card = prev.hands[stepped.action.seat]?.find((c) => c.id === submittedCardId);
          expect(card?.kind).toBe('regular');
        }
        zState = stepped.nextState;
        zStep += 1;
      }
      expect(zState.phase).toBe('playing');
      expect(zState.currentTurnSeat).toBe(zFirstFinisher);
      assertRoundStartHands(zState, 'T3-F16 zhongguai R2');
      assertNoHiddenInfoLeakage(zState, 'T3-F16 zhongguai R2');
    });
  });

  describe('F17: Hand-Count Reporting (问牌/报牌)', () => {
    it('[T1][F17] ask_card_count under strict_10 masks > 10 as null/false and reveals exact count at <= 10', () => {
      const initial = createMatch({
        mode: 'zhongguai',
        seed: 1701,
        options: { cardCountVisibility: 'strict_10' },
      });
      const askedInit = expectOk(applyAction(initial, { type: 'ask_card_count', seat: 0 }));
      expect(askedInit.lastCardCountReports.length).toBe(3);
      for (const report of askedInit.lastCardCountReports) {
        expect(report.askerSeat).toBe(0);
        expect(report.reportedCount).toBeNull();
        expect(report.isTenOrLess).toBe(false);
      }

      const mixed = buildControlledPlayingState({
        mode: 'zhongguai',
        options: { cardCountVisibility: 'strict_10' },
        hands: [
          [makeRegularCard('spades', 3, 0)],
          [
            makeRegularCard('spades', 4, 0),
            makeRegularCard('spades', 5, 0),
            makeRegularCard('spades', 6, 0),
            makeRegularCard('spades', 7, 0),
            makeRegularCard('spades', 8, 0),
            makeRegularCard('spades', 9, 0),
            makeRegularCard('spades', 10, 0),
            makeRegularCard('spades', 11, 0),
            makeRegularCard('spades', 12, 0),
            makeRegularCard('spades', 13, 0),
            makeRegularCard('spades', 14, 0),
            makeRegularCard('hearts', 4, 0),
          ],
          [
            makeRegularCard('hearts', 5, 0),
            makeRegularCard('hearts', 6, 0),
            makeRegularCard('hearts', 7, 0),
            makeRegularCard('hearts', 8, 0),
            makeRegularCard('hearts', 9, 0),
            makeRegularCard('hearts', 10, 0),
            makeRegularCard('hearts', 11, 0),
            makeRegularCard('hearts', 12, 0),
            makeRegularCard('hearts', 13, 0),
            makeRegularCard('hearts', 14, 0),
          ],
          [
            makeRegularCard('clubs', 5, 0),
            makeRegularCard('clubs', 6, 0),
            makeRegularCard('clubs', 7, 0),
            makeRegularCard('clubs', 8, 0),
            makeRegularCard('clubs', 9, 0),
          ],
        ],
      });
      const askedMixed = expectOk(applyAction(mixed, { type: 'ask_card_count', seat: 0 }));
      expect(askedMixed.lastCardCountReports).toEqual([
        { askerSeat: 0, targetSeat: 1, reportedCount: null, isTenOrLess: false },
        { askerSeat: 0, targetSeat: 2, reportedCount: 10, isTenOrLess: true },
        { askerSeat: 0, targetSeat: 3, reportedCount: 5, isTenOrLess: true },
      ]);
    });

    it('[T1][F17] ask_card_count under always_visible exposes exact count while preserving accurate isTenOrLess boolean', () => {
      const initial = createMatch({
        mode: 'daguai',
        seed: 1702,
        options: { cardCountVisibility: 'always_visible' },
      });
      const asked = expectOk(applyAction(initial, { type: 'ask_card_count', seat: 0 }));
      expect(asked.lastCardCountReports.length).toBe(5);
      for (const report of asked.lastCardCountReports) {
        expect(report.reportedCount).toBe(27);
        expect(report.isTenOrLess).toBe(false);
      }

      const small = buildControlledPlayingState({
        mode: 'zhongguai',
        options: { cardCountVisibility: 'always_visible' },
        hands: [
          [makeRegularCard('spades', 3, 0)],
          [makeRegularCard('hearts', 4, 0), makeRegularCard('hearts', 5, 0)],
          [makeRegularCard('clubs', 6, 0)],
          [],
        ],
        finishOrder: [3],
      });
      const askedSmall = expectOk(applyAction(small, { type: 'ask_card_count', seat: 0 }));
      expect(askedSmall.lastCardCountReports).toEqual([
        { askerSeat: 0, targetSeat: 1, reportedCount: 2, isTenOrLess: true },
        { askerSeat: 0, targetSeat: 2, reportedCount: 1, isTenOrLess: true },
        { askerSeat: 0, targetSeat: 3, reportedCount: 0, isTenOrLess: true },
      ]);
    });

    it('[T1][F17] ask_card_count executes off-turn without mutating currentTurnSeat, active trick, hands, or completedTrickCount', () => {
      const init = createMatch({
        mode: 'zhongguai',
        seed: 1703,
        options: { cardCountVisibility: 'always_visible' },
      });
      const afterLead = expectOk(
        applyAction(init, {
          type: 'play',
          seat: 0,
          cardIds: [requireDefined(init.hands[0]?.[0], 'c0').id],
        }),
      );
      const afterAsk1 = expectOk(
        applyAction(afterLead, { type: 'ask_card_count', seat: 3, targetSeat: 0 }),
      );
      expect(afterAsk1.currentTurnSeat).toBe(afterLead.currentTurnSeat);
      expect(afterAsk1.trick).toEqual(afterLead.trick);
      expect(afterAsk1.hands).toEqual(afterLead.hands);
      expect(afterAsk1.completedTrickCount).toBe(afterLead.completedTrickCount);
      expect(afterAsk1.lastCardCountReports).toEqual([
        { askerSeat: 3, targetSeat: 0, reportedCount: 26, isTenOrLess: false },
      ]);

      const afterAsk2 = expectOk(
        applyAction(afterAsk1, { type: 'ask_card_count', seat: 2, targetSeat: 1 }),
      );
      expect(afterAsk2.lastCardCountReports).toEqual([
        { askerSeat: 2, targetSeat: 1, reportedCount: 27, isTenOrLess: false },
      ]);
    });

    it('[T1][F17] ask_card_count supports both broadcast and targeted single-seat queries in daguai and zhongguai', () => {
      const daguai = createMatch({ mode: 'daguai', seed: 1704 });
      const dBroadcast = expectOk(applyAction(daguai, { type: 'ask_card_count', seat: 2 }));
      expect(dBroadcast.lastCardCountReports.map((r) => r.targetSeat)).toEqual([0, 1, 3, 4, 5]);

      const dSingle = expectOk(
        applyAction(daguai, { type: 'ask_card_count', seat: 2, targetSeat: 5 }),
      );
      expect(dSingle.lastCardCountReports.map((r) => r.targetSeat)).toEqual([5]);

      const zhong = createMatch({ mode: 'zhongguai', seed: 1704 });
      const zBroadcast = expectOk(applyAction(zhong, { type: 'ask_card_count', seat: 1 }));
      expect(zBroadcast.lastCardCountReports.map((r) => r.targetSeat)).toEqual([0, 2, 3]);

      const zSingle = expectOk(
        applyAction(zhong, { type: 'ask_card_count', seat: 1, targetSeat: 3 }),
      );
      expect(zSingle.lastCardCountReports.map((r) => r.targetSeat)).toEqual([3]);
    });

    it('[T2][F17] exact 11 -> 10 single-play threshold boundary under strict_10 flips both ask_card_count and visibleCardCount immediately', () => {
      const elevenCards: readonly Card[] = [
        makeRegularCard('spades', 3, 0),
        makeRegularCard('spades', 4, 0),
        makeRegularCard('spades', 5, 0),
        makeRegularCard('spades', 6, 0),
        makeRegularCard('spades', 7, 0),
        makeRegularCard('spades', 8, 0),
        makeRegularCard('spades', 9, 0),
        makeRegularCard('spades', 10, 0),
        makeRegularCard('spades', 11, 0),
        makeRegularCard('spades', 12, 0),
        makeRegularCard('spades', 13, 0),
      ];
      const state11 = buildControlledPlayingState({
        mode: 'zhongguai',
        options: { cardCountVisibility: 'strict_10' },
        hands: [
          elevenCards,
          [makeRegularCard('hearts', 3, 0)],
          [makeRegularCard('clubs', 3, 0)],
          [],
        ],
        finishOrder: [3],
        currentTurnSeat: 0,
      });

      expect(toPlayerView(state11, 1).seats[0]?.visibleCardCount).toBeNull();
      expect(toPlayerView(state11, 1).seats[2]?.visibleCardCount).toBe(1);
      expect(toPlayerView(state11, 1).seats[3]?.visibleCardCount).toBe(0);
      const ask11 = expectOk(
        applyAction(state11, { type: 'ask_card_count', seat: 1, targetSeat: 0 }),
      );
      expect(ask11.lastCardCountReports).toEqual([
        { askerSeat: 1, targetSeat: 0, reportedCount: null, isTenOrLess: false },
      ]);

      const state10 = expectOk(
        applyAction(state11, { type: 'play', seat: 0, cardIds: ['d0-spades-3'] }),
      );
      expect(toPlayerView(state10, 1).seats[0]?.visibleCardCount).toBe(10);
      const ask10 = expectOk(
        applyAction(state10, { type: 'ask_card_count', seat: 1, targetSeat: 0 }),
      );
      expect(ask10.lastCardCountReports).toEqual([
        { askerSeat: 1, targetSeat: 0, reportedCount: 10, isTenOrLess: true },
      ]);
    });

    it('[T2][F17] self-visibility vs public self-query boundary under strict_10 prevents leaking > 10 via self-query', () => {
      const state = createMatch({
        mode: 'zhongguai',
        seed: 1706,
        options: { cardCountVisibility: 'strict_10' },
      });
      expect(toPlayerView(state, 0).seats[0]?.visibleCardCount).toBe(27);

      const selfQuery = expectOk(
        applyAction(state, { type: 'ask_card_count', seat: 0, targetSeat: 0 }),
      );
      expect(selfQuery.lastCardCountReports).toEqual([
        { askerSeat: 0, targetSeat: 0, reportedCount: null, isTenOrLess: false },
      ]);
    });

    it('[T2][F17] ask_card_count rejects invalid asker seat, invalid targetSeat, and all non-playing phases', () => {
      const zhong = createMatch({ mode: 'zhongguai', seed: 1707 });
      expect(
        expectErr(runtimeDispatcher.dispatch(zhong, { type: 'ask_card_count', seat: 4 })).code,
      ).toBe('INVALID_SEAT');
      expect(
        expectErr(
          runtimeDispatcher.dispatch(zhong, { type: 'ask_card_count', seat: 0, targetSeat: 4 }),
        ).code,
      ).toBe('INVALID_SEAT');
      expect(
        expectErr(
          runtimeDispatcher.dispatch(zhong, { type: 'ask_card_count', seat: 0, targetSeat: -1 }),
        ).code,
      ).toBe('INVALID_SEAT');

      const tribute = buildControlledTributeState({
        mode: 'zhongguai',
        pinnedHands: {},
        finishOrder: [0, 2],
      });
      const roundOver = advanceControlledRoundToRoundOver('zhongguai');
      const matchOver = advanceControlledRoundToMatchOver('zhongguai');

      for (const nonPlaying of [tribute, roundOver, matchOver]) {
        expect(expectErr(applyAction(nonPlaying, { type: 'ask_card_count', seat: 0 })).code).toBe(
          'INVALID_PHASE',
        );
      }
    });

    it('[T2][F17] finished seat can invoke ask_card_count during playing and start_next_round resets lastCardCountReports', () => {
      const state = buildControlledPlayingState({
        mode: 'zhongguai',
        options: { targetLevel: 5 },
        hands: [
          [],
          [makeRegularCard('spades', 8, 0)],
          [makeRegularCard('clubs', 10, 0)],
          [makeRegularCard('hearts', 9, 0)],
        ],
        finishOrder: [0],
        currentTurnSeat: 2,
      });

      const askedByFinished = expectOk(applyAction(state, { type: 'ask_card_count', seat: 0 }));
      expect(askedByFinished.lastCardCountReports.length).toBe(3);

      const roundOver = expectOk(
        applyAction(askedByFinished, { type: 'play', seat: 2, cardIds: ['d0-clubs-10'] }),
      );
      expect(roundOver.phase).toBe('round_over');

      const nextRound = expectOk(applyAction(roundOver, { type: 'start_next_round', seed: 1708 }));
      expect(nextRound.lastCardCountReports).toEqual([]);
    });

    it('[T3][F17] live full-round audit compares strict_10 vs always_visible across playing transitions from 27 down to 0 cards', () => {
      const runAudit = (cardCountVisibility: 'strict_10' | 'always_visible') => {
        let state: GameState = createMatch({
          mode: 'daguai',
          seed: 7001,
          options: { targetLevel: 5, cardCountVisibility },
        });
        let gt10Queries = 0;
        let le10Queries = 0;
        let step = 0;

        while (state.phase === 'playing') {
          if (step % 25 === 0) {
            const queried = expectOk(applyAction(state, { type: 'ask_card_count', seat: 0 }));
            for (const report of queried.lastCardCountReports) {
              const actual = requireDefined(state.hands[report.targetSeat], 'targetHand').length;
              if (actual > 10) {
                gt10Queries += 1;
                expect(report.isTenOrLess).toBe(false);
                expect(report.reportedCount).toBe(
                  cardCountVisibility === 'strict_10' ? null : actual,
                );
              } else {
                le10Queries += 1;
                expect(report.isTenOrLess).toBe(true);
                expect(report.reportedCount).toBe(actual);
              }
            }
          }
          state = stepBotOnce(state, 7001, step, 'normal', 'normal').nextState;
          step += 1;
        }
        return { gt10Queries, le10Queries };
      };

      const strictStats = runAudit('strict_10');
      const alwaysStats = runAudit('always_visible');

      expect(strictStats.gt10Queries).toBeGreaterThan(0);
      expect(strictStats.le10Queries).toBeGreaterThan(0);
      expect(alwaysStats.gt10Queries).toBe(strictStats.gt10Queries);
      expect(alwaysStats.le10Queries).toBe(strictStats.le10Queries);
    });
  });
});
