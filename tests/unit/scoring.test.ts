import { describe, expect, it, vi } from 'vitest';
import {
  advanceTeamLevels,
  checkMatchVictory,
  computeRoundOutcome,
  findCompletedTeam,
  type ScoringRuleOptions,
  type TeamLevels,
} from '../../src/engine/scoring';
import type { ModeConfig, RegularRank, RoundOutcome } from '../../src/engine/types';
import { DAGUAI_CONFIG, ZHONGGUAI_CONFIG } from '../../src/engine/variants';
import type { SeatIndex, TeamId } from '../../src/shared';

function assertPartitionInvariant(outcome: RoundOutcome, config: ModeConfig): void {
  const combined = [...outcome.finishOrder, ...outcome.loserSeats];
  expect(combined).toHaveLength(config.playerCount);
  expect(new Set(combined).size).toBe(config.playerCount);
  for (let seat = 0; seat < config.playerCount; seat += 1) {
    expect(combined).toContain(seat);
  }
  expect(outcome.loserCount).toBe(outcome.loserSeats.length);
  if (!outcome.isDraw && outcome.matchWinner !== null) {
    expect(outcome.mustPlayTargetLevelTriggered).toBe(false);
  }
}

describe('engine/scoring', () => {
  describe('findCompletedTeam', () => {
    it('returns null while neither team has finished all members', () => {
      expect(findCompletedTeam([], DAGUAI_CONFIG)).toBeNull();
      expect(findCompletedTeam([0, 1], DAGUAI_CONFIG)).toBeNull();
      expect(findCompletedTeam([0, 2, 1, 3], DAGUAI_CONFIG)).toBeNull();
      expect(findCompletedTeam([], ZHONGGUAI_CONFIG)).toBeNull();
      expect(findCompletedTeam([0], ZHONGGUAI_CONFIG)).toBeNull();
      expect(findCompletedTeam([0, 1], ZHONGGUAI_CONFIG)).toBeNull();
      expect(findCompletedTeam([0, 0, 4, 5], ZHONGGUAI_CONFIG)).toBeNull();
    });

    it('returns the winning completed team once all its seats finish', () => {
      expect(findCompletedTeam([0, 2, 4], DAGUAI_CONFIG)).toBe(0);
      expect(findCompletedTeam([0, 1, 3, 5], DAGUAI_CONFIG)).toBe(1);
      expect(findCompletedTeam([0, 2], ZHONGGUAI_CONFIG)).toBe(0);
      expect(findCompletedTeam([1, 0, 3], ZHONGGUAI_CONFIG)).toBe(1);
    });
  });

  describe('decisive finish orders, clockwise loser ordering, and recipient filtering', () => {
    const tradOptions: ScoringRuleOptions = {
      upgradeMode: 'traditional',
      targetLevel: 14,
      mustPlayTargetLevel: true,
    };

    it('handles all loser counts in daguai and excludes opposing finishers from tribute recipients', () => {
      const l3 = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options: tradOptions,
        roundNumber: 1,
        finishOrder: [0, 2, 4],
        dealerTeam: 0,
        teamLevels: [2, 2],
      });
      assertPartitionInvariant(l3, DAGUAI_CONFIG);
      expect(l3.isDraw).toBe(false);
      if (!l3.isDraw) {
        expect(l3.winningTeam).toBe(0);
        expect(l3.firstFinisherSeat).toBe(0);
        expect(l3.loserSeats).toEqual([1, 3, 5]);
        expect(l3.tributeCount).toBe(3);
        expect(l3.tributeRecipientSeats).toEqual([0, 2, 4]);
      }

      const l2Interleaved = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options: tradOptions,
        roundNumber: 2,
        finishOrder: [0, 1, 2, 4],
        dealerTeam: 0,
        teamLevels: [2, 2],
      });
      assertPartitionInvariant(l2Interleaved, DAGUAI_CONFIG);
      expect(l2Interleaved.isDraw).toBe(false);
      if (!l2Interleaved.isDraw) {
        expect(l2Interleaved.winningTeam).toBe(0);
        expect(l2Interleaved.loserSeats).toEqual([3, 5]);
        expect(l2Interleaved.tributeCount).toBe(2);
        expect(l2Interleaved.tributeRecipientSeats).toEqual([0, 2]);
      }

      const l1Interleaved = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options: tradOptions,
        roundNumber: 3,
        finishOrder: [0, 1, 3, 2, 4],
        dealerTeam: 0,
        teamLevels: [2, 2],
      });
      assertPartitionInvariant(l1Interleaved, DAGUAI_CONFIG);
      expect(l1Interleaved.isDraw).toBe(false);
      if (!l1Interleaved.isDraw) {
        expect(l1Interleaved.loserSeats).toEqual([5]);
        expect(l1Interleaved.tributeCount).toBe(1);
        expect(l1Interleaved.tributeRecipientSeats).toEqual([0]);
      }
    });

    it('handles all loser counts in zhongguai with interleaved opponents', () => {
      const l2 = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: tradOptions,
        roundNumber: 1,
        finishOrder: [0, 2],
        dealerTeam: 0,
        teamLevels: [2, 2],
      });
      assertPartitionInvariant(l2, ZHONGGUAI_CONFIG);
      expect(l2.isDraw).toBe(false);
      if (!l2.isDraw) {
        expect(l2.loserSeats).toEqual([1, 3]);
        expect(l2.tributeCount).toBe(2);
        expect(l2.tributeRecipientSeats).toEqual([0, 2]);
      }

      const l1 = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: tradOptions,
        roundNumber: 2,
        finishOrder: [0, 1, 2],
        dealerTeam: 0,
        teamLevels: [2, 2],
      });
      assertPartitionInvariant(l1, ZHONGGUAI_CONFIG);
      expect(l1.isDraw).toBe(false);
      if (!l1.isDraw) {
        expect(l1.loserSeats).toEqual([3]);
        expect(l1.tributeCount).toBe(1);
        expect(l1.tributeRecipientSeats).toEqual([0]);
      }
    });

    it('orders loserSeats by ascending clockwise distance from non-zero firstFinisherSeat', () => {
      const daguaiSeat2 = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options: tradOptions,
        roundNumber: 1,
        finishOrder: [2, 4, 0],
        dealerTeam: 0,
        teamLevels: [2, 2],
      });
      assertPartitionInvariant(daguaiSeat2, DAGUAI_CONFIG);
      expect(daguaiSeat2.loserSeats).toEqual([3, 5, 1]);
      expect(daguaiSeat2.tributeRecipientSeats).toEqual([2, 4, 0]);

      const daguaiSeat5 = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options: tradOptions,
        roundNumber: 1,
        finishOrder: [5, 1, 3],
        dealerTeam: 1,
        teamLevels: [2, 2],
      });
      assertPartitionInvariant(daguaiSeat5, DAGUAI_CONFIG);
      expect(daguaiSeat5.loserSeats).toEqual([0, 2, 4]);
      expect(daguaiSeat5.tributeRecipientSeats).toEqual([5, 1, 3]);

      const zhongguaiSeat1 = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: tradOptions,
        roundNumber: 1,
        finishOrder: [1, 3],
        dealerTeam: 1,
        teamLevels: [2, 2],
      });
      assertPartitionInvariant(zhongguaiSeat1, ZHONGGUAI_CONFIG);
      expect(zhongguaiSeat1.loserSeats).toEqual([2, 0]);
      expect(zhongguaiSeat1.tributeRecipientSeats).toEqual([1, 3]);
    });
  });

  describe('draw (平局) detection across both modes and dealer positions', () => {
    const baseOptions: ScoringRuleOptions = {
      upgradeMode: 'traditional',
      targetLevel: 14,
      mustPlayTargetLevel: true,
    };

    it('detects daguai L=2 and L=1 draws with zero upgrade, zero tributes, and unchanged levels', () => {
      const drawL2 = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options: baseOptions,
        roundNumber: 3,
        finishOrder: [0, 1, 3, 5],
        dealerTeam: 0,
        teamLevels: [5, 7],
      });
      assertPartitionInvariant(drawL2, DAGUAI_CONFIG);
      expect(drawL2.isDraw).toBe(true);
      expect(drawL2.winningTeam).toBeNull();
      expect(drawL2.firstFinisherSeat).toBe(0);
      expect(drawL2.loserSeats).toEqual([2, 4]);
      expect(drawL2.loserCount).toBe(2);
      expect(drawL2.dealerTeamBefore).toBe(0);
      expect(drawL2.nextDealerTeam).toBe(0);
      expect(drawL2.teamLevelsBefore).toEqual([5, 7]);
      expect(drawL2.teamLevelsAfter).toEqual([5, 7]);
      expect(drawL2.levelDelta).toBe(0);
      expect(drawL2.tributeCount).toBe(0);
      expect(drawL2.tributeRecipientSeats).toEqual([]);
      expect(drawL2.mustPlayTargetLevelTriggered).toBe(false);
      expect(drawL2.matchWinner).toBeNull();

      const drawL1 = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options: baseOptions,
        roundNumber: 4,
        finishOrder: [0, 2, 1, 3, 5],
        dealerTeam: 0,
        teamLevels: [5, 7],
      });
      assertPartitionInvariant(drawL1, DAGUAI_CONFIG);
      expect(drawL1.isDraw).toBe(true);
      expect(drawL1.loserSeats).toEqual([4]);
      expect(drawL1.loserCount).toBe(1);
    });

    it('detects zhongguai 1,4 vs 2,3 draw and swaps dealer to first finisher team when challenger took first', () => {
      const retainDealer = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: baseOptions,
        roundNumber: 1,
        finishOrder: [0, 1, 3],
        dealerTeam: 0,
        teamLevels: [3, 4],
      });
      assertPartitionInvariant(retainDealer, ZHONGGUAI_CONFIG);
      expect(retainDealer.isDraw).toBe(true);
      expect(retainDealer.loserSeats).toEqual([2]);
      expect(retainDealer.nextDealerTeam).toBe(0);

      const swapDealer = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: baseOptions,
        roundNumber: 2,
        finishOrder: [1, 0, 2],
        dealerTeam: 0,
        teamLevels: [3, 4],
      });
      assertPartitionInvariant(swapDealer, ZHONGGUAI_CONFIG);
      expect(swapDealer.isDraw).toBe(true);
      expect(swapDealer.loserSeats).toEqual([3]);
      expect(swapDealer.dealerTeamBefore).toBe(0);
      expect(swapDealer.nextDealerTeam).toBe(1);
      expect(swapDealer.teamLevelsAfter).toEqual([3, 4]);
      expect(swapDealer.levelDelta).toBe(0);
      expect(swapDealer.tributeCount).toBe(0);
    });

    it('never declares matchWinner on draw even in single_round mode', () => {
      const outcome = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: {
          upgradeMode: 'traditional',
          targetLevel: 'single_round',
          mustPlayTargetLevel: false,
        },
        roundNumber: 1,
        finishOrder: [0, 1, 3],
        dealerTeam: 0,
        teamLevels: [2, 2],
      });
      expect(outcome.isDraw).toBe(true);
      expect(outcome.matchWinner).toBeNull();
    });
  });

  describe('upgrade formulas (traditional vs shanghai_tv) and purity', () => {
    it('computes traditional upgrades for Dealer (+L) and Challenger (+(L-1)) in daguai and zhongguai', () => {
      const options: ScoringRuleOptions = {
        upgradeMode: 'traditional',
        targetLevel: 14,
        mustPlayTargetLevel: true,
      };

      const daguaiCases: readonly {
        finishOrder: readonly SeatIndex[];
        dealerTeam: TeamId;
        expectedDelta: number;
      }[] = [
        { finishOrder: [0, 1, 3, 2, 4], dealerTeam: 0, expectedDelta: 1 },
        { finishOrder: [0, 1, 2, 4], dealerTeam: 0, expectedDelta: 2 },
        { finishOrder: [0, 2, 4], dealerTeam: 0, expectedDelta: 3 },
        { finishOrder: [0, 1, 3, 2, 4], dealerTeam: 1, expectedDelta: 0 },
        { finishOrder: [0, 1, 2, 4], dealerTeam: 1, expectedDelta: 1 },
        { finishOrder: [0, 2, 4], dealerTeam: 1, expectedDelta: 2 },
      ];

      for (const tc of daguaiCases) {
        const out = computeRoundOutcome({
          config: DAGUAI_CONFIG,
          options,
          roundNumber: 1,
          finishOrder: tc.finishOrder,
          dealerTeam: tc.dealerTeam,
          teamLevels: [4, 6],
        });
        expect(out.isDraw).toBe(false);
        expect(out.levelDelta).toBe(tc.expectedDelta);
        expect(out.teamLevelsAfter).toEqual([4 + tc.expectedDelta, 6]);
        expect(out.nextDealerTeam).toBe(0);
      }

      const zhongguaiCases: readonly {
        finishOrder: readonly SeatIndex[];
        dealerTeam: TeamId;
        expectedDelta: number;
      }[] = [
        { finishOrder: [1, 0, 3], dealerTeam: 1, expectedDelta: 1 },
        { finishOrder: [1, 3], dealerTeam: 1, expectedDelta: 2 },
        { finishOrder: [1, 0, 3], dealerTeam: 0, expectedDelta: 0 },
        { finishOrder: [1, 3], dealerTeam: 0, expectedDelta: 1 },
      ];

      for (const tc of zhongguaiCases) {
        const out = computeRoundOutcome({
          config: ZHONGGUAI_CONFIG,
          options,
          roundNumber: 1,
          finishOrder: tc.finishOrder,
          dealerTeam: tc.dealerTeam,
          teamLevels: [7, 4],
        });
        expect(out.isDraw).toBe(false);
        expect(out.levelDelta).toBe(tc.expectedDelta);
        expect(out.teamLevelsAfter).toEqual([7, 4 + tc.expectedDelta]);
        expect(out.nextDealerTeam).toBe(1);
      }
    });

    it('computes shanghai_tv upgrades (+1 Dealer, +0 Challenger regardless of loserCount)', () => {
      const options: ScoringRuleOptions = {
        upgradeMode: 'shanghai_tv',
        targetLevel: 14,
        mustPlayTargetLevel: true,
      };

      const dealerL3 = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options,
        roundNumber: 1,
        finishOrder: [0, 2, 4],
        dealerTeam: 0,
        teamLevels: [2, 2],
      });
      expect(dealerL3.levelDelta).toBe(1);
      expect(dealerL3.teamLevelsAfter).toEqual([3, 2]);

      const challengerL3 = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options,
        roundNumber: 1,
        finishOrder: [0, 2, 4],
        dealerTeam: 1,
        teamLevels: [2, 2],
      });
      expect(challengerL3.levelDelta).toBe(0);
      expect(challengerL3.teamLevelsAfter).toEqual([2, 2]);
      expect(challengerL3.nextDealerTeam).toBe(0);

      const zgDealerL2 = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options,
        roundNumber: 1,
        finishOrder: [1, 3],
        dealerTeam: 1,
        teamLevels: [2, 3],
      });
      expect(zgDealerL2.levelDelta).toBe(1);
      expect(zgDealerL2.teamLevelsAfter).toEqual([2, 4]);

      const zgChallengerL2 = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options,
        roundNumber: 1,
        finishOrder: [1, 3],
        dealerTeam: 0,
        teamLevels: [2, 3],
      });
      expect(zgChallengerL2.levelDelta).toBe(0);
      expect(zgChallengerL2.teamLevelsAfter).toEqual([2, 3]);
    });

    it('never mutates input arrays and never invokes Math.random', () => {
      const randomSpy = vi.spyOn(Math, 'random');
      const finishOrder: SeatIndex[] = [0, 2, 4];
      const teamLevels: [RegularRank, RegularRank] = [4, 5];

      const outcome = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options: { upgradeMode: 'traditional', targetLevel: 14, mustPlayTargetLevel: true },
        roundNumber: 1,
        finishOrder,
        dealerTeam: 0,
        teamLevels,
      });

      expect(finishOrder).toEqual([0, 2, 4]);
      expect(teamLevels).toEqual([4, 5]);
      expect(outcome.finishOrder).not.toBe(finishOrder);
      expect(outcome.teamLevelsBefore).not.toBe(teamLevels);
      expect(outcome.teamLevelsAfter).not.toBe(teamLevels);
      expect(randomSpy).not.toHaveBeenCalled();
      randomSpy.mockRestore();
    });
  });

  describe('targetLevel & mustPlayTargetLevel complete truth table', () => {
    it('handles single_round decisive wins for Dealer and Challenger (even with delta=0)', () => {
      for (const mustPlay of [true, false]) {
        const tradChallengerL1 = computeRoundOutcome({
          config: ZHONGGUAI_CONFIG,
          options: {
            upgradeMode: 'traditional',
            targetLevel: 'single_round',
            mustPlayTargetLevel: mustPlay,
          },
          roundNumber: 1,
          finishOrder: [0, 1, 2],
          dealerTeam: 1,
          teamLevels: [2, 2],
        });
        expect(tradChallengerL1.levelDelta).toBe(0);
        expect(tradChallengerL1.teamLevelsAfter).toEqual([2, 2]);
        expect(tradChallengerL1.mustPlayTargetLevelTriggered).toBe(false);
        expect(tradChallengerL1.matchWinner).toBe(0);

        const tvChallenger = computeRoundOutcome({
          config: DAGUAI_CONFIG,
          options: {
            upgradeMode: 'shanghai_tv',
            targetLevel: 'single_round',
            mustPlayTargetLevel: mustPlay,
          },
          roundNumber: 1,
          finishOrder: [1, 3, 5],
          dealerTeam: 0,
          teamLevels: [3, 4],
        });
        expect(tvChallenger.levelDelta).toBe(0);
        expect(tvChallenger.teamLevelsAfter).toEqual([3, 4]);
        expect(tvChallenger.mustPlayTargetLevelTriggered).toBe(false);
        expect(tvChallenger.matchWinner).toBe(1);

        const dealerWin = computeRoundOutcome({
          config: DAGUAI_CONFIG,
          options: {
            upgradeMode: 'traditional',
            targetLevel: 'single_round',
            mustPlayTargetLevel: mustPlay,
          },
          roundNumber: 1,
          finishOrder: [0, 2, 4],
          dealerTeam: 0,
          teamLevels: [2, 2],
        });
        expect(dealerWin.teamLevelsAfter).toEqual([2, 2]);
        expect(dealerWin.matchWinner).toBe(0);
      }
    });

    it('enforces targetLevel=14 with mustPlayTargetLevel=true (必打A) and proves deadlock freedom', () => {
      const options: ScoringRuleOptions = {
        upgradeMode: 'traditional',
        targetLevel: 14,
        mustPlayTargetLevel: true,
      };

      const below = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options,
        roundNumber: 1,
        finishOrder: [0, 1, 2, 4],
        dealerTeam: 0,
        teamLevels: [10, 5],
      });
      expect(below.teamLevelsAfter).toEqual([12, 5]);
      expect(below.mustPlayTargetLevelTriggered).toBe(false);
      expect(below.matchWinner).toBeNull();

      const exactLanding = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options,
        roundNumber: 2,
        finishOrder: [0, 1, 2, 4],
        dealerTeam: 0,
        teamLevels: [12, 5],
      });
      expect(exactLanding.teamLevelsAfter).toEqual([14, 5]);
      expect(exactLanding.mustPlayTargetLevelTriggered).toBe(false);
      expect(exactLanding.matchWinner).toBeNull();

      const overshootFromBelow = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options,
        roundNumber: 3,
        finishOrder: [0, 2, 4],
        dealerTeam: 0,
        teamLevels: [12, 5],
      });
      expect(overshootFromBelow.teamLevelsAfter).toEqual([14, 5]);
      expect(overshootFromBelow.mustPlayTargetLevelTriggered).toBe(true);
      expect(overshootFromBelow.matchWinner).toBeNull();

      const overshootChallenger = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options,
        roundNumber: 3,
        finishOrder: [0, 2, 4],
        dealerTeam: 1,
        teamLevels: [13, 5],
      });
      expect(overshootChallenger.teamLevelsAfter).toEqual([14, 5]);
      expect(overshootChallenger.mustPlayTargetLevelTriggered).toBe(true);
      expect(overshootChallenger.matchWinner).toBeNull();

      const at14ChallengerDelta0 = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options,
        roundNumber: 4,
        finishOrder: [0, 1, 3, 2, 4],
        dealerTeam: 1,
        teamLevels: [14, 5],
      });
      expect(at14ChallengerDelta0.levelDelta).toBe(0);
      expect(at14ChallengerDelta0.teamLevelsAfter).toEqual([14, 5]);
      expect(at14ChallengerDelta0.nextDealerTeam).toBe(0);
      expect(at14ChallengerDelta0.mustPlayTargetLevelTriggered).toBe(false);
      expect(at14ChallengerDelta0.matchWinner).toBeNull();

      const at14ChallengerDelta2 = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options,
        roundNumber: 4,
        finishOrder: [0, 2, 4],
        dealerTeam: 1,
        teamLevels: [14, 5],
      });
      expect(at14ChallengerDelta2.levelDelta).toBe(2);
      expect(at14ChallengerDelta2.teamLevelsAfter).toEqual([14, 5]);
      expect(at14ChallengerDelta2.nextDealerTeam).toBe(0);
      expect(at14ChallengerDelta2.mustPlayTargetLevelTriggered).toBe(true);
      expect(at14ChallengerDelta2.matchWinner).toBeNull();

      const nextRoundAsDealer = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options,
        roundNumber: 5,
        finishOrder: [0, 1, 3, 2, 4],
        dealerTeam: at14ChallengerDelta2.nextDealerTeam,
        teamLevels: at14ChallengerDelta2.teamLevelsAfter,
      });
      expect(nextRoundAsDealer.teamLevelsAfter).toEqual([14, 5]);
      expect(nextRoundAsDealer.mustPlayTargetLevelTriggered).toBe(false);
      expect(nextRoundAsDealer.matchWinner).toBe(0);

      const tvAt14DealerWin = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: {
          upgradeMode: 'shanghai_tv',
          targetLevel: 14,
          mustPlayTargetLevel: true,
        },
        roundNumber: 8,
        finishOrder: [1, 0, 3],
        dealerTeam: 1,
        teamLevels: [8, 14],
      });
      expect(tvAt14DealerWin.matchWinner).toBe(1);
      expect(tvAt14DealerWin.mustPlayTargetLevelTriggered).toBe(false);
    });

    it('handles targetLevel=14 with mustPlayTargetLevel=false (jump-over wins immediately)', () => {
      const options: ScoringRuleOptions = {
        upgradeMode: 'traditional',
        targetLevel: 14,
        mustPlayTargetLevel: false,
      };

      const exact = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options,
        roundNumber: 1,
        finishOrder: [0, 1, 2, 4],
        dealerTeam: 0,
        teamLevels: [12, 2],
      });
      expect(exact.teamLevelsAfter).toEqual([14, 2]);
      expect(exact.matchWinner).toBeNull();
      expect(exact.mustPlayTargetLevelTriggered).toBe(false);

      const jumpOverDealer = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options,
        roundNumber: 2,
        finishOrder: [0, 2, 4],
        dealerTeam: 0,
        teamLevels: [12, 2],
      });
      expect(jumpOverDealer.teamLevelsAfter).toEqual([14, 2]);
      expect(jumpOverDealer.matchWinner).toBe(0);
      expect(jumpOverDealer.mustPlayTargetLevelTriggered).toBe(false);

      const jumpOverChallenger = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options,
        roundNumber: 2,
        finishOrder: [0, 2, 4],
        dealerTeam: 1,
        teamLevels: [13, 2],
      });
      expect(jumpOverChallenger.teamLevelsAfter).toEqual([14, 2]);
      expect(jumpOverChallenger.matchWinner).toBe(0);
      expect(jumpOverChallenger.mustPlayTargetLevelTriggered).toBe(false);

      const at14ChallengerDelta0 = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options,
        roundNumber: 3,
        finishOrder: [0, 1, 3, 2, 4],
        dealerTeam: 1,
        teamLevels: [14, 2],
      });
      expect(at14ChallengerDelta0.matchWinner).toBeNull();

      const at14ChallengerDelta1 = computeRoundOutcome({
        config: DAGUAI_CONFIG,
        options,
        roundNumber: 3,
        finishOrder: [0, 1, 2, 4],
        dealerTeam: 1,
        teamLevels: [14, 2],
      });
      expect(at14ChallengerDelta1.matchWinner).toBe(0);
      expect(at14ChallengerDelta1.teamLevelsAfter).toEqual([14, 2]);
    });

    it('handles targetLevel=5 with mustPlayTargetLevel=true (必打5) and false (capped at 5)', () => {
      const mustPlay5: ScoringRuleOptions = {
        upgradeMode: 'traditional',
        targetLevel: 5,
        mustPlayTargetLevel: true,
      };

      const landOn5 = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: mustPlay5,
        roundNumber: 1,
        finishOrder: [0, 2],
        dealerTeam: 0,
        teamLevels: [3, 2],
      });
      expect(landOn5.teamLevelsAfter).toEqual([5, 2]);
      expect(landOn5.mustPlayTargetLevelTriggered).toBe(false);
      expect(landOn5.matchWinner).toBeNull();

      const overshoot5 = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: mustPlay5,
        roundNumber: 1,
        finishOrder: [0, 2],
        dealerTeam: 0,
        teamLevels: [4, 2],
      });
      expect(overshoot5.teamLevelsAfter).toEqual([5, 2]);
      expect(overshoot5.mustPlayTargetLevelTriggered).toBe(true);
      expect(overshoot5.matchWinner).toBeNull();

      const at5DealerWin = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: mustPlay5,
        roundNumber: 2,
        finishOrder: [0, 1, 2],
        dealerTeam: 0,
        teamLevels: [5, 2],
      });
      expect(at5DealerWin.teamLevelsAfter).toEqual([5, 2]);
      expect(at5DealerWin.mustPlayTargetLevelTriggered).toBe(false);
      expect(at5DealerWin.matchWinner).toBe(0);

      const at5ChallengerBlocked = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: mustPlay5,
        roundNumber: 2,
        finishOrder: [0, 2],
        dealerTeam: 1,
        teamLevels: [5, 2],
      });
      expect(at5ChallengerBlocked.teamLevelsAfter).toEqual([5, 2]);
      expect(at5ChallengerBlocked.mustPlayTargetLevelTriggered).toBe(true);
      expect(at5ChallengerBlocked.matchWinner).toBeNull();

      const fast5: ScoringRuleOptions = {
        upgradeMode: 'traditional',
        targetLevel: 5,
        mustPlayTargetLevel: false,
      };
      const jumpOver5 = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: fast5,
        roundNumber: 1,
        finishOrder: [0, 2],
        dealerTeam: 0,
        teamLevels: [4, 2],
      });
      expect(jumpOver5.teamLevelsAfter).toEqual([5, 2]);
      expect(jumpOver5.mustPlayTargetLevelTriggered).toBe(false);
      expect(jumpOver5.matchWinner).toBe(0);
    });
  });

  describe('advanceTeamLevels and checkMatchVictory defensive edge cases', () => {
    it('ignores zero, negative, non-finite, and sub-unit fractional deltas', () => {
      const levels: TeamLevels = [6, 8];
      for (const badDelta of [0, -2, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0.5]) {
        const res = advanceTeamLevels(
          levels,
          0,
          badDelta,
          { targetLevel: 14, mustPlayTargetLevel: true },
          true,
        );
        expect(res.teamLevelsAfter).toEqual([6, 8]);
        expect(res.mustPlayTargetLevelTriggered).toBe(false);

        const winner = checkMatchVictory({
          winningTeam: 0,
          currentLevel: 14,
          levelDelta: badDelta,
          wasDealer: true,
          targetLevel: 14,
          mustPlayTargetLevel: true,
        });
        expect(winner).toBeNull();
      }
    });

    it('never demotes a team already above numeric targetLevel', () => {
      const res = advanceTeamLevels(
        [7, 2],
        0,
        1,
        { targetLevel: 5, mustPlayTargetLevel: true },
        false,
      );
      expect(res.teamLevelsAfter).toEqual([7, 2]);
      expect(res.mustPlayTargetLevelTriggered).toBe(true);
    });
  });

  describe('computeRoundOutcome input validation', () => {
    const validOptions: ScoringRuleOptions = {
      upgradeMode: 'traditional',
      targetLevel: 14,
      mustPlayTargetLevel: true,
    };

    it('throws RangeError on invalid roundNumber', () => {
      for (const badRound of [0, -1, 1.5, Number.NaN]) {
        expect(() =>
          computeRoundOutcome({
            config: ZHONGGUAI_CONFIG,
            options: validOptions,
            roundNumber: badRound,
            finishOrder: [0, 2],
            dealerTeam: 0,
            teamLevels: [2, 2],
          }),
        ).toThrow(RangeError);
      }
    });

    it('throws RangeError on invalid finishOrder states', () => {
      const invalidOrders: readonly (readonly SeatIndex[])[] = [
        [],
        [0, 1],
        [0, 1, 2, 3],
        [0, 0, 2],
        [0, 4],
        [0, 2, 1],
      ];

      for (const finishOrder of invalidOrders) {
        expect(() =>
          computeRoundOutcome({
            config: ZHONGGUAI_CONFIG,
            options: validOptions,
            roundNumber: 1,
            finishOrder,
            dealerTeam: 0,
            teamLevels: [2, 2],
          }),
        ).toThrow(RangeError);
      }
    });

    it('normalizes -0 seats and team IDs to canonical +0 under Object.is', () => {
      const negZeroSeat: SeatIndex = -0;
      const negZeroTeam: TeamId = -0;
      const outcome = computeRoundOutcome({
        config: ZHONGGUAI_CONFIG,
        options: {
          upgradeMode: 'traditional',
          targetLevel: 'single_round',
          mustPlayTargetLevel: false,
        },
        roundNumber: 1,
        finishOrder: [negZeroSeat, 2],
        dealerTeam: negZeroTeam,
        teamLevels: [2, 2],
      });

      expect(Object.is(outcome.firstFinisherSeat, 0)).toBe(true);
      expect(Object.is(outcome.finishOrder[0], 0)).toBe(true);
      expect(Object.is(outcome.tributeRecipientSeats[0], 0)).toBe(true);
      expect(Object.is(outcome.dealerTeamBefore, 0)).toBe(true);
      expect(Object.is(outcome.nextDealerTeam, 0)).toBe(true);
      expect(Object.is(outcome.matchWinner, 0)).toBe(true);
    });
  });
});
