import { describe, expect, it } from 'vitest';
import {
  DAGUAI_CONFIG,
  applyAction,
  checkMatchVictory,
  computeRoundOutcome,
  createMatch,
  resolveRuleOptions,
  toPlayerView,
  type CardCountVisibility,
  type GameState,
  type GuailuziMode,
  type TeamId,
  type TributeLeadMode,
} from '../../../src/engine';
import {
  assertCardConservation,
  assertNoHiddenInfoLeakage,
  assertRoundStartHands,
  expectErr,
  expectOk,
  getSeatsForMode,
  requireDefined,
  runFullMatch,
  runSingleRound,
  stepBotOnce,
  withForbiddenMathRandom,
  type RunMatchParams,
} from './helpers';

describe('E2E Engine — Tier 4 Real-World Workloads (E-W1..E-W8)', () => {
  it('[T4][E-W1] 大怪路子 (6P/3v3) full multi-round traditional campaign (2 -> A with 必打A)', () => {
    withForbiddenMathRandom(() => {
      const trace = runFullMatch({
        mode: 'daguai',
        seed: 1025,
        preset: 'traditional',
        options: { targetLevel: 14, mustPlayTargetLevel: true },
        dealerTeam: 0,
        team0Difficulty: 'normal',
        team1Difficulty: 'normal',
      });

      expect(trace.finalState.phase).toBe('match_over');
      expect(trace.finalState.config.totalCards).toBe(162);
      expect(trace.winnerTeam).toBe(0);
      expect(trace.finalState.teamLevels).toEqual([14, 4]);
      expect(trace.totalRounds).toBe(12);
      expect(trace.tributePhases).toBeGreaterThanOrEqual(1);
      expect(trace.returnTributeActions).toBeGreaterThanOrEqual(1);
      expect(trace.drawRounds).toBeGreaterThanOrEqual(1);
      expect(trace.upgradeRounds).toBeGreaterThanOrEqual(2);
      expect(trace.mustPlayTriggeredRounds.length).toBeGreaterThanOrEqual(1);
      expect(trace.maxTrumpPlayed).toBe(14);
      expect(trace.tributeSubmissions.some((s) => s.card.kind === 'joker')).toBe(true);

      const sawDefendingUpgrade = trace.roundOutcomes.some(
        (o) => !o.isDraw && o.winningTeam === o.dealerTeamBefore && o.levelDelta === o.loserCount,
      );
      const sawChallengerUpgrade = trace.roundOutcomes.some(
        (o) =>
          !o.isDraw && o.winningTeam !== o.dealerTeamBefore && o.levelDelta === o.loserCount - 1,
      );
      expect(sawDefendingUpgrade).toBe(true);
      expect(sawChallengerUpgrade).toBe(true);

      const finalOutcome = requireDefined(
        trace.roundOutcomes[trace.roundOutcomes.length - 1],
        'finalOutcome',
      );
      expect(finalOutcome.matchWinner).toBe(0);
      expect(finalOutcome.mustPlayTargetLevelTriggered).toBe(false);
    });
  }, 20_000);

  it('[T4][E-W2] 中怪路子 (4P/2v2) full multi-round shanghai_tv quick match (2 -> 5, weakest wildcards, 贡将不贡怪)', () => {
    withForbiddenMathRandom(() => {
      const trace = runFullMatch({
        mode: 'zhongguai',
        seed: 2019,
        preset: 'shanghai_tv',
        options: { targetLevel: 5, mustPlayTargetLevel: true, wildcardRankMode: 'weakest' },
        dealerTeam: 0,
        team0Difficulty: 'normal',
        team1Difficulty: 'normal',
      });

      expect(trace.finalState.phase).toBe('match_over');
      expect(trace.finalState.config.totalCards).toBe(108);
      expect(trace.winnerTeam).toBe(1);
      expect(trace.finalState.teamLevels).toEqual([2, 5]);
      expect(trace.totalRounds).toBe(6);
      expect(trace.tributePhases).toBeGreaterThanOrEqual(1);
      expect(trace.returnTributeActions).toBeGreaterThanOrEqual(1);
      expect(trace.drawRounds).toBeGreaterThanOrEqual(1);
      expect(trace.maxTrumpPlayed).toBe(5);

      for (const submission of trace.tributeSubmissions) {
        expect(submission.card.kind).toBe('regular');
      }
      expect(trace.tributeSubmissions.some((s) => s.giverHeldJoker)).toBe(true);

      const sawDefendingPlusOne = trace.roundOutcomes.some(
        (o) => !o.isDraw && o.winningTeam === o.dealerTeamBefore && o.levelDelta === 1,
      );
      const sawSwitchZero = trace.roundOutcomes.some(
        (o) => !o.isDraw && o.winningTeam !== o.dealerTeamBefore && o.levelDelta === 0,
      );
      expect(sawDefendingPlusOne).toBe(true);
      expect(sawSwitchZero).toBe(true);
    });
  });

  it('[T4][E-W3] 必打A clamping (13 -> 14), defending-A victory, and multi-round level ladder progression', () => {
    withForbiddenMathRandom(() => {
      const strictRun = runFullMatch({
        mode: 'daguai',
        seed: 1028,
        preset: 'traditional',
        options: { targetLevel: 14, mustPlayTargetLevel: true },
        dealerTeam: 0,
        team0Difficulty: 'normal',
        team1Difficulty: 'normal',
      });
      const looseRun = runFullMatch({
        mode: 'daguai',
        seed: 1028,
        preset: 'traditional',
        options: { targetLevel: 14, mustPlayTargetLevel: false },
        dealerTeam: 0,
        team0Difficulty: 'normal',
        team1Difficulty: 'normal',
      });

      expect(strictRun.totalRounds).toBe(7);
      expect(strictRun.maxTrumpPlayed).toBe(14);
      const clampRound = requireDefined(strictRun.roundOutcomes[5], 'round6');
      expect(clampRound.teamLevelsBefore[0]).toBe(13);
      expect(clampRound.teamLevelsAfter[0]).toBe(14);
      expect(clampRound.mustPlayTargetLevelTriggered).toBe(true);
      expect(clampRound.matchWinner).toBeNull();

      const winRound = requireDefined(strictRun.roundOutcomes[6], 'round7');
      expect(winRound.teamLevelsBefore[0]).toBe(14);
      expect(winRound.dealerTeamBefore).toBe(0);
      expect(winRound.matchWinner).toBe(0);
      expect(winRound.mustPlayTargetLevelTriggered).toBe(false);

      expect(looseRun.totalRounds).toBe(6);
      expect(looseRun.winnerTeam).toBe(0);
      expect(looseRun.maxTrumpPlayed).toBeLessThan(14);

      const tradOutcome = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options: resolveRuleOptions({ upgradeMode: 'traditional', targetLevel: 14 }),
        roundNumber: 1,
        finishOrder: [0, 2, 4],
        dealerTeam: 0,
        teamLevels: [12, 2],
      });
      const shanghaiOutcome = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options: resolveRuleOptions({ upgradeMode: 'shanghai_tv', targetLevel: 14 }),
        roundNumber: 1,
        finishOrder: [0, 2, 4],
        dealerTeam: 0,
        teamLevels: [12, 2],
      });
      expect(tradOutcome.levelDelta).toBe(3);
      expect(tradOutcome.teamLevelsAfter[0]).toBe(14);
      expect(tradOutcome.mustPlayTargetLevelTriggered).toBe(true);
      expect(shanghaiOutcome.levelDelta).toBe(1);
      expect(shanghaiOutcome.teamLevelsAfter[0]).toBe(13);
      expect(shanghaiOutcome.mustPlayTargetLevelTriggered).toBe(false);

      expect(
        checkMatchVictory({
          winningTeam: 0,
          currentLevel: 14,
          levelDelta: 2,
          wasDealer: false,
          targetLevel: 14,
          mustPlayTargetLevel: true,
        }),
      ).toBeNull();
    });
  }, 20_000);

  it('[T4][E-W4] tribute and return-tribute end-to-end comparison (daguai joker-inclusive vs zhongguai 贡将不贡怪)', () => {
    withForbiddenMathRandom(() => {
      const exerciseTributeFlow = (
        mode: GuailuziMode,
        seed: number,
        tributeLeadMode: TributeLeadMode,
      ) => {
        const r1 = runSingleRound({
          mode,
          seed,
          preset: 'traditional',
          options: { targetLevel: 5, mustPlayTargetLevel: true, tributeLeadMode },
        });
        expect(r1.finalState.phase).toBe('round_over');
        let state: GameState = expectOk(applyAction(r1.finalState, { type: 'start_next_round' }));
        expect(state.phase).toBe('tribute');

        const firstFinisherSeat = state.phase === 'tribute' ? state.tribute.firstFinisherSeat : 0;
        let rejectedJokerInZhongguai = false;
        let sawJokerTribute = false;

        let step = 0;
        while (state.phase === 'tribute') {
          const req = requireDefined(state.tribute.pendingRequirements[0], 'req');
          const giverHand = requireDefined(state.hands[req.giverSeat], 'giverHand');
          const nonEligible = giverHand.find((c) => !req.eligibleCardIds.includes(c.id));
          if (nonEligible !== undefined) {
            expect(
              expectErr(
                applyAction(state, {
                  type: 'submit_tribute',
                  seat: req.giverSeat,
                  cardId: nonEligible.id,
                }),
              ).code,
            ).toBe('INVALID_TRIBUTE_CARD');
          }
          if (mode === 'zhongguai') {
            const heldJoker = giverHand.find((c) => c.kind === 'joker');
            if (heldJoker !== undefined) {
              expect(
                expectErr(
                  applyAction(state, {
                    type: 'submit_tribute',
                    seat: req.giverSeat,
                    cardId: heldJoker.id,
                  }),
                ).code,
              ).toBe('INVALID_TRIBUTE_CARD');
              rejectedJokerInZhongguai = true;
            }
          }

          const stepped = stepBotOnce(state, seed + 1000, step, 'normal', 'normal');
          if (stepped.action.type === 'submit_tribute') {
            const submittedCardId = stepped.action.cardId;
            const submitted = giverHand.find((c) => c.id === submittedCardId);
            if (submitted?.kind === 'joker') {
              sawJokerTribute = true;
            }
          }
          state = stepped.nextState;
          step += 1;
        }

        expect(state.phase).toBe('return_tribute');
        const highestTributeGiverSeat =
          state.phase === 'return_tribute' ? state.tribute.highestTributeGiverSeat : 0;
        const pairing =
          state.phase === 'return_tribute'
            ? state.tribute.pendingReturns.map((p) => [p.giverSeat, p.recipientSeat])
            : [];

        while (state.phase === 'return_tribute') {
          const pending = requireDefined(state.tribute.pendingReturns[0], 'pending');
          expect(
            expectErr(
              applyAction(state, {
                type: 'submit_return_tribute',
                seat: pending.recipientSeat,
                cardId: 'not-in-hand',
              }),
            ).code,
          ).toBe('INVALID_RETURN_CARD');

          const stepped = stepBotOnce(state, seed + 2000, step, 'normal', 'normal');
          state = stepped.nextState;
          assertNoHiddenInfoLeakage(state, `E-W4 ${mode} return step ${step}`);
          step += 1;
        }

        expect(state.phase).toBe('playing');
        expect(state.roundNumber).toBe(2);
        assertRoundStartHands(state, `E-W4 ${mode} R2 start`);
        assertNoHiddenInfoLeakage(state, `E-W4 ${mode} R2 start`);

        for (const seat of getSeatsForMode(mode)) {
          const view = toPlayerView(state, seat);
          for (const swap of view.roundTributeSwaps) {
            const isParticipant = seat === swap.giverSeat || seat === swap.recipientSeat;
            expect(swap.returnCard !== null).toBe(isParticipant);
          }
        }

        return {
          firstFinisherSeat,
          highestTributeGiverSeat,
          actualLeader: state.currentTurnSeat,
          pairing,
          sawJokerTribute,
          rejectedJokerInZhongguai,
        };
      };

      const dFirst = exerciseTributeFlow('daguai', 4003, 'first_finisher');
      const dHighest = exerciseTributeFlow('daguai', 4003, 'highest_tribute_giver');
      expect(dFirst.sawJokerTribute).toBe(true);
      expect(dFirst.pairing).toEqual([
        [4, 3],
        [0, 5],
        [2, 1],
      ]);
      expect(dFirst.firstFinisherSeat).toBe(3);
      expect(dFirst.highestTributeGiverSeat).toBe(4);
      expect(dFirst.actualLeader).toBe(3);
      expect(dHighest.actualLeader).toBe(4);

      const zFirst = exerciseTributeFlow('zhongguai', 4102, 'first_finisher');
      const zHighest = exerciseTributeFlow('zhongguai', 4102, 'highest_tribute_giver');
      expect(zFirst.sawJokerTribute).toBe(false);
      expect(zFirst.rejectedJokerInZhongguai).toBe(true);
      expect(zFirst.pairing).toEqual([
        [1, 0],
        [3, 2],
      ]);
      expect(zFirst.firstFinisherSeat).toBe(0);
      expect(zFirst.highestTributeGiverSeat).toBe(1);
      expect(zFirst.actualLeader).toBe(0);
      expect(zHighest.actualLeader).toBe(1);
    });
  });

  it('[T4][E-W5] empty-hand lead transfer (接风) full trick and round lifecycle (next_seat vs teammate) plus immediate termination', () => {
    withForbiddenMathRandom(() => {
      const nextSeatRound = runSingleRound({
        mode: 'daguai',
        seed: 5005,
        preset: 'traditional',
        options: { targetLevel: 'single_round', jiefengMode: 'next_seat' },
      });
      const teammateRound = runSingleRound({
        mode: 'daguai',
        seed: 5005,
        preset: 'traditional',
        options: { targetLevel: 'single_round', jiefengMode: 'teammate' },
      });

      const nextDivergent = nextSeatRound.jiefengEvents.filter(
        (e) => e.nextClockwiseSeat !== e.nextTeammateSeat,
      );
      const teamDivergent = teammateRound.jiefengEvents.filter(
        (e) => e.nextClockwiseSeat !== e.nextTeammateSeat,
      );
      expect(nextDivergent.length).toBeGreaterThanOrEqual(2);
      expect(teamDivergent.length).toBeGreaterThanOrEqual(2);

      for (const evt of nextSeatRound.jiefengEvents) {
        expect(evt.actualLeadSeat).toBe(evt.nextClockwiseSeat);
      }
      for (const evt of teammateRound.jiefengEvents) {
        expect(evt.actualLeadSeat).toBe(evt.nextTeammateSeat);
      }

      for (const round of [nextSeatRound, teammateRound]) {
        expect(round.finalState.phase).toBe('round_over');
        if (round.finalState.phase === 'round_over') {
          expect(round.finalState.lastRoundOutcome.isDraw).toBe(true);
        }
        expect(round.finalState.trick).toBeNull();
        expect(round.finalState.currentTurnSeat).toBeNull();
        const losersHoldingCards = round.finalState.hands.filter((h) => h.length > 0);
        expect(losersHoldingCards.length).toBeGreaterThanOrEqual(1);
        assertCardConservation(round.finalState, 'E-W5 immediate termination');
      }
    });
  });

  it('[T4][E-W6] Draw (平局) round end, zero-upgrade and zero-tribute skip, and dealer retention/transfer across 6P and 4P', () => {
    withForbiddenMathRandom(() => {
      const drawSeeds: readonly (readonly [GuailuziMode, number, TeamId])[] = [
        ['daguai', 6003, 1],
        ['daguai', 6010, 0],
        ['zhongguai', 6503, 1],
        ['zhongguai', 6512, 0],
      ];

      for (const [mode, seed, expectedNextDealer] of drawSeeds) {
        const r1 = runSingleRound({
          mode,
          seed,
          preset: 'traditional',
          options: { targetLevel: 5 },
          dealerTeam: 0,
        });
        expect(r1.finalState.phase).toBe('round_over');
        if (r1.finalState.phase !== 'round_over') {
          throw new Error('Expected round_over on Draw');
        }
        const outcome = r1.finalState.lastRoundOutcome;
        expect(outcome.isDraw).toBe(true);
        expect(outcome.winningTeam).toBeNull();
        expect(outcome.levelDelta).toBe(0);
        expect(outcome.tributeCount).toBe(0);
        expect(outcome.tributeRecipientSeats).toEqual([]);
        expect(outcome.teamLevelsAfter).toEqual([2, 2]);
        expect(outcome.mustPlayTargetLevelTriggered).toBe(false);
        expect(outcome.matchWinner).toBeNull();
        expect(outcome.nextDealerTeam).toBe(expectedNextDealer);
        expect(outcome.nextDealerTeam).toBe(
          r1.finalState.config.seatTeams[outcome.firstFinisherSeat],
        );

        const r2 = expectOk(applyAction(r1.finalState, { type: 'start_next_round' }));
        expect(r2.phase).toBe('playing');
        expect(r2.roundNumber).toBe(2);
        expect(r2.tribute).toBeNull();
        expect(r2.roundTributeSwaps).toEqual([]);
        expect(r2.currentTurnSeat).toBe(outcome.firstFinisherSeat);
        assertRoundStartHands(r2, `E-W6 ${mode} seed=${seed} R2`);
      }
    });
  });

  it('[T4][E-W7] strict_10 vs always_visible hand-count reporting and zero hidden-information leakage audit', () => {
    withForbiddenMathRandom(() => {
      const strictRound = runSingleRound({
        mode: 'daguai',
        seed: 7001,
        preset: 'traditional',
        options: { targetLevel: 5, cardCountVisibility: 'strict_10' },
        auditLeakage: true,
      });
      const alwaysRound = runSingleRound({
        mode: 'daguai',
        seed: 7001,
        preset: 'traditional',
        options: { targetLevel: 5, cardCountVisibility: 'always_visible' },
        auditLeakage: true,
      });

      expect(strictRound.sawGt10Count).toBeGreaterThan(0);
      expect(strictRound.sawLe10Count).toBeGreaterThan(0);
      expect(alwaysRound.sawGt10Count).toBe(strictRound.sawGt10Count);
      expect(alwaysRound.sawLe10Count).toBe(strictRound.sawLe10Count);
      expect(strictRound.finalState.phase).toBe('round_over');

      const visibilities: readonly CardCountVisibility[] = ['strict_10', 'always_visible'];
      for (const visibility of visibilities) {
        let state: GameState = createMatch({
          mode: 'daguai',
          seed: 7001,
          options: { targetLevel: 5, cardCountVisibility: visibility },
        });
        const askedInit = expectOk(applyAction(state, { type: 'ask_card_count', seat: 0 }));
        expect(askedInit.currentTurnSeat).toBe(state.currentTurnSeat);
        expect(askedInit.hands).toEqual(state.hands);
        for (const report of askedInit.lastCardCountReports) {
          expect(report.isTenOrLess).toBe(false);
          expect(report.reportedCount).toBe(visibility === 'strict_10' ? null : 27);
        }

        let checkedMixed = false;
        let idx = 0;
        while (state.phase === 'playing' && !checkedMixed) {
          const otherCounts = state.hands.slice(1).map((h) => h.length);
          const hasGt10 = otherCounts.some((len) => len > 10);
          const hasLe10 = otherCounts.some((len) => len <= 10);
          if (hasGt10 && hasLe10) {
            const askedMid = expectOk(applyAction(state, { type: 'ask_card_count', seat: 0 }));
            expect(askedMid.currentTurnSeat).toBe(state.currentTurnSeat);
            expect(askedMid.hands).toEqual(state.hands);
            for (const report of askedMid.lastCardCountReports) {
              const actual = requireDefined(state.hands[report.targetSeat], 'hand').length;
              if (actual > 10) {
                expect(report.isTenOrLess).toBe(false);
                expect(report.reportedCount).toBe(visibility === 'strict_10' ? null : actual);
              } else {
                expect(report.isTenOrLess).toBe(true);
                expect(report.reportedCount).toBe(actual);
              }
            }
            checkedMixed = true;
          } else {
            state = stepBotOnce(state, 7001, idx, 'normal', 'normal').nextState;
            idx += 1;
          }
        }
        expect(checkedMixed).toBe(true);
      }

      let r2: GameState = expectOk(applyAction(strictRound.finalState, { type: 'start_next_round' }));
      expect(r2.phase).toBe('tribute');
      assertNoHiddenInfoLeakage(r2, 'E-W7 R2 tribute init');
      let step = 0;
      while (r2.phase === 'tribute' || r2.phase === 'return_tribute') {
        r2 = stepBotOnce(r2, 70010, step, 'normal', 'normal').nextState;
        assertNoHiddenInfoLeakage(r2, `E-W7 R2 tribute step ${step}`);
        step += 1;
      }
      expect(r2.phase).toBe('playing');
      assertRoundStartHands(r2, 'E-W7 R2 playing');
      assertNoHiddenInfoLeakage(r2, 'E-W7 R2 playing');
    });
  }, 20_000);

  it('[T4][E-W8] multi-seed deterministic replay and cross-difficulty full-match soak integrity across 16 full matches', () => {
    withForbiddenMathRandom(() => {
      const configs: readonly RunMatchParams[] = [
        { mode: 'daguai', seed: 8001, preset: 'traditional', options: { targetLevel: 5 }, team0Difficulty: 'easy', team1Difficulty: 'easy' },
        { mode: 'daguai', seed: 8002, preset: 'traditional', options: { targetLevel: 5 }, team0Difficulty: 'normal', team1Difficulty: 'normal' },
        { mode: 'daguai', seed: 8003, preset: 'shanghai_tv', options: { targetLevel: 5 }, team0Difficulty: 'hard', team1Difficulty: 'hard' },
        { mode: 'daguai', seed: 8004, preset: 'traditional', options: { targetLevel: 'single_round' }, team0Difficulty: 'hard', team1Difficulty: 'easy' },
        { mode: 'zhongguai', seed: 8101, preset: 'traditional', options: { targetLevel: 5 }, team0Difficulty: 'easy', team1Difficulty: 'normal' },
        { mode: 'zhongguai', seed: 8102, preset: 'shanghai_tv', options: { targetLevel: 5 }, team0Difficulty: 'normal', team1Difficulty: 'hard' },
        { mode: 'zhongguai', seed: 8103, preset: 'shanghai_tv', options: { targetLevel: 5 }, team0Difficulty: 'hard', team1Difficulty: 'hard' },
        { mode: 'zhongguai', seed: 8104, preset: 'traditional', options: { targetLevel: 'single_round' }, team0Difficulty: 'easy', team1Difficulty: 'hard' },
      ];

      let cumulativeRounds = 0;
      let cumulativeActions = 0;

      for (const cfg of configs) {
        const runA = runFullMatch(cfg);
        const runB = runFullMatch(cfg);

        expect(runA.finalState.phase).toBe('match_over');
        expect(runA.winnerTeam).toBe(runB.winnerTeam);
        expect(runA.totalRounds).toBe(runB.totalRounds);
        expect(runA.finalState.teamLevels).toEqual(runB.finalState.teamLevels);
        expect(runA.roundOutcomes).toEqual(runB.roundOutcomes);
        expect(runA.actionLog).toEqual(runB.actionLog);

        cumulativeRounds += runA.totalRounds;
        cumulativeActions += runA.totalActions;
      }

      expect(cumulativeRounds).toBeGreaterThanOrEqual(30);
      expect(cumulativeActions).toBeGreaterThanOrEqual(4000);
    });
  }, 30_000);
});
