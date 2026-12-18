import { describe, expect, it, vi } from 'vitest';
import { decideBotAction } from '../../src/ai';
import {
  applyAction,
  createDeck,
  createMatch,
  resolveRuleOptions,
  toPlayerView,
  type AiDifficulty,
  type GameAction,
  type GameState,
  type GuailuziMode,
  type RegularRank,
  type RoundOutcome,
  type RuleOptions,
  type RulePresetId,
  type SeatIndex,
  type TeamId,
} from '../../src/engine';

interface MatchSpec {
  readonly index: number;
  readonly mode: GuailuziMode;
  readonly seed: number;
  readonly preset: RulePresetId;
  readonly options: Partial<RuleOptions>;
  readonly resolvedOptions: RuleOptions;
  readonly dealerTeam: TeamId;
  readonly team0Difficulty: AiDifficulty;
  readonly team1Difficulty: AiDifficulty;
}

interface MatchTelemetry {
  readonly winnerTeam: TeamId;
  readonly totalRounds: number;
  readonly totalActions: number;
  readonly tributePhases: number;
  readonly returnTributeActions: number;
  readonly jiefengCount: number;
  readonly drawRounds: number;
  readonly upgradeRounds: number;
  readonly finalLevels: readonly [RegularRank, RegularRank];
  readonly actionLog: readonly GameAction[];
  readonly roundOutcomes: readonly RoundOutcome[];
}

const EXPECTED_DECK_IDS: Readonly<Record<GuailuziMode, ReadonlySet<string>>> = {
  daguai: new Set(createDeck('daguai').map((card) => card.id)),
  zhongguai: new Set(createDeck('zhongguai').map((card) => card.id)),
};

const MAX_STEPS_PER_ROUND = 1_200;

const DIFFICULTY_MATCHUPS: readonly (readonly [AiDifficulty, AiDifficulty])[] = [
  ['easy', 'easy'],
  ['normal', 'normal'],
  ['hard', 'hard'],
  ['hard', 'easy'],
  ['normal', 'hard'],
  ['easy', 'normal'],
  ['easy', 'hard'],
  ['hard', 'normal'],
];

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

const REUSABLE_SEEN_IDS = new Set<string>();

function assertStepInvariants(state: GameState, contextLabel: string): void {
  const expectedIds = EXPECTED_DECK_IDS[state.config.mode];
  const seen = REUSABLE_SEEN_IDS;
  seen.clear();
  let totalCount = 0;

  for (const hand of state.hands) {
    for (const card of hand) {
      if (seen.has(card.id)) {
        throw new Error(`${contextLabel}: duplicate card ${card.id} in hands`);
      }
      if (!expectedIds.has(card.id)) {
        throw new Error(`${contextLabel}: unknown card ${card.id} in hands`);
      }
      seen.add(card.id);
      totalCount += 1;
    }
  }

  if (state.phase === 'tribute') {
    for (const record of state.tribute.submitted) {
      if (seen.has(record.card.id)) {
        throw new Error(`${contextLabel}: duplicate card ${record.card.id} in submitted tribute`);
      }
      if (!expectedIds.has(record.card.id)) {
        throw new Error(`${contextLabel}: unknown card ${record.card.id} in submitted tribute`);
      }
      seen.add(record.card.id);
      totalCount += 1;
    }
  }

  for (const card of state.playedCards) {
    if (seen.has(card.id)) {
      throw new Error(`${contextLabel}: duplicate card ${card.id} in playedCards`);
    }
    if (!expectedIds.has(card.id)) {
      throw new Error(`${contextLabel}: unknown card ${card.id} in playedCards`);
    }
    seen.add(card.id);
    totalCount += 1;
  }

  if (totalCount !== state.config.totalCards || seen.size !== state.config.totalCards) {
    throw new Error(
      `${contextLabel}: card conservation mismatch (got ${totalCount}/${seen.size}, expected ${state.config.totalCards})`,
    );
  }

  if (state.trumpRank !== state.teamLevels[state.dealerTeam]) {
    throw new Error(
      `${contextLabel}: trumpRank ${state.trumpRank} !== dealer team level ${state.teamLevels[state.dealerTeam]}`,
    );
  }
}

function assertRoundStartHands(state: GameState, contextLabel: string): void {
  if (state.playedCards.length !== 0) {
    throw new Error(`${contextLabel}: expected 0 playedCards at round start, got ${state.playedCards.length}`);
  }
  for (let seat = 0; seat < state.config.playerCount; seat += 1) {
    const count = state.hands[seat]?.length ?? -1;
    if (count !== state.config.cardsPerPlayer) {
      throw new Error(
        `${contextLabel}: seat ${seat} has ${count} cards at round start, expected ${state.config.cardsPerPlayer}`,
      );
    }
  }
}

function buildStratifiedSpecs(mode: GuailuziMode): readonly MatchSpec[] {
  const baseSeed = mode === 'daguai' ? 100_000 : 200_000;
  const specs: MatchSpec[] = [];

  for (let index = 0; index < 100; index += 1) {
    const seed = baseSeed + index * 7919 + 17;
    const dealerTeam: TeamId = index % 2 === 0 ? 0 : 1;

    let preset: RulePresetId;
    let options: Partial<RuleOptions>;
    let pair: readonly [AiDifficulty, AiDifficulty];

    if (index <= 5) {
      preset = 'traditional';
      pair = DIFFICULTY_MATCHUPS[index] ?? ['normal', 'normal'];
      if (index <= 2) {
        options = { targetLevel: 14, mustPlayTargetLevel: true };
      } else {
        const rot = index - 3;
        options = {
          targetLevel: 14,
          mustPlayTargetLevel: true,
          wildcardRankMode: rot % 2 === 0 ? 'weakest' : 'strongest',
          flushTieBreakMode: rot === 1 ? 'high_card' : 'lexicographic',
          jiefengMode: rot === 2 ? 'teammate' : 'next_seat',
          tributeLeadMode: rot % 2 === 1 ? 'highest_tribute_giver' : 'first_finisher',
          cardCountVisibility: rot === 0 ? 'always_visible' : 'strict_10',
        };
      }
    } else if (index <= 9) {
      preset = 'traditional';
      const rot = index - 6;
      pair = DIFFICULTY_MATCHUPS[rot] ?? ['normal', 'normal'];
      options = {
        targetLevel: 14,
        mustPlayTargetLevel: false,
        wildcardRankMode: rot % 2 === 0 ? 'weakest' : 'strongest',
        flushTieBreakMode: rot >= 2 ? 'high_card' : 'lexicographic',
        jiefengMode: rot % 2 === 1 ? 'teammate' : 'next_seat',
        tributeLeadMode: rot === 3 ? 'highest_tribute_giver' : 'first_finisher',
        cardCountVisibility: rot === 1 || rot === 3 ? 'always_visible' : 'strict_10',
      };
    } else if (index <= 29) {
      preset = 'traditional';
      const rel = index - 10;
      const bucket = rel % 4;
      pair =
        bucket === 0
          ? ['easy', 'easy']
          : bucket === 1
            ? ['normal', 'normal']
            : bucket === 2
              ? ['hard', 'hard']
              : (DIFFICULTY_MATCHUPS[3 + (Math.floor(rel / 4) % 5)] ?? ['hard', 'easy']);
      if (rel < 6) {
        options = {
          targetLevel: 5,
          mustPlayTargetLevel: index % 2 === 0,
        };
      } else {
        options = {
          targetLevel: 5,
          mustPlayTargetLevel: index % 2 === 0,
          wildcardRankMode: rel % 2 === 0 ? 'strongest' : 'weakest',
          flushTieBreakMode: Math.floor(rel / 2) % 2 === 0 ? 'lexicographic' : 'high_card',
          jiefengMode: Math.floor(rel / 3) % 2 === 0 ? 'next_seat' : 'teammate',
          tributeLeadMode: rel % 3 === 0 ? 'highest_tribute_giver' : 'first_finisher',
          cardCountVisibility: rel % 4 === 0 ? 'always_visible' : 'strict_10',
        };
      }
    } else if (index <= 45) {
      preset = 'shanghai_tv';
      const rel = index - 30;
      const bucket = rel % 4;
      pair =
        bucket === 0
          ? ['easy', 'easy']
          : bucket === 1
            ? ['normal', 'normal']
            : bucket === 2
              ? ['hard', 'hard']
              : (DIFFICULTY_MATCHUPS[3 + (Math.floor(rel / 4) % 5)] ?? ['hard', 'easy']);
      if (rel < 8) {
        options = {
          targetLevel: 5,
          mustPlayTargetLevel: index < 40,
        };
      } else {
        options = {
          targetLevel: 5,
          mustPlayTargetLevel: index < 40,
          wildcardRankMode: rel % 2 === 0 ? 'strongest' : 'weakest',
          flushTieBreakMode: Math.floor(rel / 2) % 2 === 0 ? 'lexicographic' : 'high_card',
          jiefengMode: rel % 3 === 0 ? 'teammate' : 'next_seat',
          tributeLeadMode: rel % 2 === 1 ? 'highest_tribute_giver' : 'first_finisher',
          cardCountVisibility: rel % 3 === 1 ? 'always_visible' : 'strict_10',
        };
      }
    } else if (index === 46) {
      preset = 'shanghai_tv';
      pair = mode === 'daguai' ? ['hard', 'hard'] : ['normal', 'normal'];
      options = {
        targetLevel: 14,
        mustPlayTargetLevel: mode === 'daguai',
      };
    } else if (index <= 78) {
      const mask = index - 47;
      preset = mask % 2 === 0 ? 'traditional' : 'shanghai_tv';
      pair = DIFFICULTY_MATCHUPS[mask % DIFFICULTY_MATCHUPS.length] ?? ['normal', 'normal'];
      options = {
        targetLevel: 'single_round',
        mustPlayTargetLevel: mask < 16,
        wildcardRankMode: (mask & 1) !== 0 ? 'weakest' : 'strongest',
        flushTieBreakMode: (mask & 2) !== 0 ? 'high_card' : 'lexicographic',
        jiefengMode: (mask & 4) !== 0 ? 'teammate' : 'next_seat',
        tributeLeadMode: (mask & 8) !== 0 ? 'highest_tribute_giver' : 'first_finisher',
        cardCountVisibility: (mask & 16) !== 0 ? 'always_visible' : 'strict_10',
      };
    } else {
      const rel = index - 79;
      preset = rel < 11 ? 'traditional' : 'shanghai_tv';
      pair = DIFFICULTY_MATCHUPS[rel % DIFFICULTY_MATCHUPS.length] ?? ['normal', 'normal'];
      options = {
        targetLevel: 'single_round',
        mustPlayTargetLevel: rel % 2 === 0,
      };
    }

    const resolvedOptions = resolveRuleOptions(options, preset);
    specs.push({
      index,
      mode,
      seed,
      preset,
      options,
      resolvedOptions,
      dealerTeam: index === 46 ? 1 : dealerTeam,
      team0Difficulty: pair[0],
      team1Difficulty: pair[1],
    });
  }

  return specs;
}

function assertMatrixCoverage(specs: readonly MatchSpec[]): void {
  expect(specs).toHaveLength(100);

  const presets = new Set<RulePresetId>();
  const targetLevels = new Set<RuleOptions['targetLevel']>();
  const upgradeModes = new Set<RuleOptions['upgradeMode']>();
  const mustPlays = new Set<boolean>();
  const wildModes = new Set<RuleOptions['wildcardRankMode']>();
  const flushModes = new Set<RuleOptions['flushTieBreakMode']>();
  const jiefengModes = new Set<RuleOptions['jiefengMode']>();
  const tributeLeadModes = new Set<RuleOptions['tributeLeadMode']>();
  const multiRoundTributeLeadModes = new Set<RuleOptions['tributeLeadMode']>();
  const visibilities = new Set<RuleOptions['cardCountVisibility']>();
  const dealerTeams = new Set<TeamId>();
  const pureDifficulties = new Set<AiDifficulty>();
  let mixedMatchups = 0;

  for (const spec of specs) {
    presets.add(spec.preset);
    targetLevels.add(spec.resolvedOptions.targetLevel);
    upgradeModes.add(spec.resolvedOptions.upgradeMode);
    mustPlays.add(spec.resolvedOptions.mustPlayTargetLevel);
    wildModes.add(spec.resolvedOptions.wildcardRankMode);
    flushModes.add(spec.resolvedOptions.flushTieBreakMode);
    jiefengModes.add(spec.resolvedOptions.jiefengMode);
    tributeLeadModes.add(spec.resolvedOptions.tributeLeadMode);
    if (spec.resolvedOptions.targetLevel !== 'single_round') {
      multiRoundTributeLeadModes.add(spec.resolvedOptions.tributeLeadMode);
    }
    visibilities.add(spec.resolvedOptions.cardCountVisibility);
    dealerTeams.add(spec.dealerTeam);
    if (spec.team0Difficulty === spec.team1Difficulty) {
      pureDifficulties.add(spec.team0Difficulty);
    } else {
      mixedMatchups += 1;
    }
  }

  expect(presets).toEqual(new Set(['traditional', 'shanghai_tv']));
  expect(targetLevels).toEqual(new Set([14, 5, 'single_round']));
  expect(upgradeModes).toEqual(new Set(['traditional', 'shanghai_tv']));
  expect(mustPlays).toEqual(new Set([true, false]));
  expect(wildModes).toEqual(new Set(['strongest', 'weakest']));
  expect(flushModes).toEqual(new Set(['lexicographic', 'high_card']));
  expect(jiefengModes).toEqual(new Set(['next_seat', 'teammate']));
  expect(tributeLeadModes).toEqual(new Set(['first_finisher', 'highest_tribute_giver']));
  expect(multiRoundTributeLeadModes).toEqual(new Set(['first_finisher', 'highest_tribute_giver']));
  expect(visibilities).toEqual(new Set(['strict_10', 'always_visible']));
  expect(dealerTeams).toEqual(new Set([0, 1]));
  expect(pureDifficulties).toEqual(new Set(['easy', 'normal', 'hard']));
  expect(mixedMatchups).toBeGreaterThan(0);
}

function runFullMatch(spec: MatchSpec, recordLog: boolean): MatchTelemetry {
  let state: GameState = createMatch({
    mode: spec.mode,
    preset: spec.preset,
    options: spec.options,
    seed: spec.seed,
    dealerTeam: spec.dealerTeam,
  });

  const label = `${spec.mode}#${spec.index}(seed=${spec.seed})`;
  assertStepInvariants(state, `${label}:init`);
  assertRoundStartHands(state, `${label}:init`);

  const maxRounds =
    spec.resolvedOptions.targetLevel === 'single_round'
      ? 40
      : spec.resolvedOptions.targetLevel === 5
        ? 120
        : 300;

  let totalActions = 0;
  let stepsInRound = 0;
  let tributePhases = 0;
  let returnTributeActions = 0;
  let jiefengCount = 0;
  let drawRounds = 0;
  let upgradeRounds = 0;
  const actionLog: GameAction[] = [];
  const roundOutcomes: RoundOutcome[] = [];

  while (state.phase !== 'match_over') {
    if (state.roundNumber > maxRounds) {
      throw new Error(`${label}: exceeded maxRounds ${maxRounds} at round ${state.roundNumber}`);
    }
    stepsInRound += 1;
    if (stepsInRound > MAX_STEPS_PER_ROUND) {
      throw new Error(
        `${label}: exceeded MAX_STEPS_PER_ROUND ${MAX_STEPS_PER_ROUND} in round ${state.roundNumber} phase ${state.phase}`,
      );
    }

    const actingSeat: SeatIndex = state.phase === 'round_over' ? 0 : state.currentTurnSeat;
    const team = state.config.seatTeams[actingSeat] ?? 0;
    const difficulty = team === 0 ? spec.team0Difficulty : spec.team1Difficulty;
    const view = toPlayerView(state, actingSeat);
    const actionSeed = (spec.seed * 1_000_003 + totalActions * 9_173 + actingSeat * 31) | 0;
    const action = decideBotAction(view, difficulty, actionSeed);

    if (action.type === 'ask_card_count') {
      throw new Error(`${label}: bot emitted forbidden ask_card_count action`);
    }

    const prevState = state;
    const result = applyAction(state, action);
    if (!result.ok) {
      throw new Error(
        `${label}: illegal action ${action.type} at step ${totalActions}: ${result.error.code} (${result.error.message})`,
      );
    }

    const nextState = result.value;
    totalActions += 1;
    if (recordLog) {
      actionLog.push(action);
    }

    assertStepInvariants(nextState, `${label}:step=${totalActions}`);

    if (action.type === 'submit_return_tribute') {
      returnTributeActions += 1;
    }

    if (prevState.phase !== 'tribute' && nextState.phase === 'tribute') {
      tributePhases += 1;
    }

    if (
      prevState.phase === 'playing' &&
      prevState.trick !== null &&
      nextState.phase === 'playing' &&
      nextState.trick === null &&
      (prevState.hands[prevState.trick.currentWinningSeat]?.length ?? -1) === 0
    ) {
      jiefengCount += 1;
    }

    if (
      (prevState.phase === 'round_over' && nextState.phase === 'playing') ||
      (prevState.phase === 'return_tribute' && nextState.phase === 'playing')
    ) {
      assertRoundStartHands(nextState, `${label}:round=${nextState.roundNumber}:start`);
      stepsInRound = 0;
    } else if (prevState.phase === 'round_over' && nextState.phase === 'tribute') {
      assertRoundStartHands(nextState, `${label}:round=${nextState.roundNumber}:tribute_start`);
      stepsInRound = 0;
    }

    if (
      prevState.phase === 'playing' &&
      (nextState.phase === 'round_over' || nextState.phase === 'match_over')
    ) {
      const outcome = nextState.lastRoundOutcome;
      if (recordLog) {
        roundOutcomes.push(outcome);
      }
      if (outcome.isDraw) {
        drawRounds += 1;
      } else if (outcome.levelDelta > 0) {
        upgradeRounds += 1;
      }
    }

    state = nextState;
  }

  expect(state.phase).toBe('match_over');
  expect([0, 1]).toContain(state.winnerTeam);
  expect(state.lastRoundOutcome.isDraw).toBe(false);
  expect(state.lastRoundOutcome.matchWinner).toBe(state.winnerTeam);
  expect(state.currentTurnSeat).toBeNull();

  return {
    winnerTeam: state.winnerTeam,
    totalRounds: state.roundNumber,
    totalActions,
    tributePhases,
    returnTributeActions,
    jiefengCount,
    drawRounds,
    upgradeRounds,
    finalLevels: state.teamLevels,
    actionLog,
    roundOutcomes,
  };
}

function runModeSoak(mode: GuailuziMode): void {
  withForbiddenMathRandom(() => {
    const specs = buildStratifiedSpecs(mode);
    assertMatrixCoverage(specs);

    let team0Wins = 0;
    let team1Wins = 0;
    let totalRounds = 0;
    let totalActions = 0;
    let tributePhases = 0;
    let returnTributeActions = 0;
    let jiefengCount = 0;
    let drawRounds = 0;
    let upgradeRounds = 0;

    for (const spec of specs) {
      const telemetry = runFullMatch(spec, false);
      if (telemetry.winnerTeam === 0) {
        team0Wins += 1;
      } else {
        team1Wins += 1;
      }
      totalRounds += telemetry.totalRounds;
      totalActions += telemetry.totalActions;
      tributePhases += telemetry.tributePhases;
      returnTributeActions += telemetry.returnTributeActions;
      jiefengCount += telemetry.jiefengCount;
      drawRounds += telemetry.drawRounds;
      upgradeRounds += telemetry.upgradeRounds;
    }

    expect(team0Wins + team1Wins).toBe(100);
    expect(team0Wins).toBeGreaterThan(0);
    expect(team1Wins).toBeGreaterThan(0);
    expect(totalRounds).toBeGreaterThan(200);
    expect(totalActions).toBeGreaterThan(5_000);
    expect(tributePhases).toBeGreaterThan(50);
    expect(returnTributeActions).toBeGreaterThan(50);
    expect(jiefengCount).toBeGreaterThan(20);
    expect(drawRounds).toBeGreaterThan(5);
    expect(upgradeRounds).toBeGreaterThan(50);
  });
}

describe('simulation/soak (F19)', () => {
  it(
    'completes 100 seeded full daguai (6P/3v3) matches with 0 illegal actions, 0 deadlocks, and 162-card conservation',
    () => {
      runModeSoak('daguai');
    },
    60_000,
  );

  it(
    'completes 100 seeded full zhongguai (4P/2v2) matches with 0 illegal actions, 0 deadlocks, and 108-card conservation',
    () => {
      runModeSoak('zhongguai');
    },
    60_000,
  );

  it(
    'replays 8 multi-config seeded daguai and zhongguai matches bit-for-bit deterministically without Math.random',
    () => {
      withForbiddenMathRandom(() => {
        const daguaiSpecs = buildStratifiedSpecs('daguai');
        const zhongguaiSpecs = buildStratifiedSpecs('zhongguai');
        const replayIndices = [3, 12, 34, 52];

        const replaySpecs: MatchSpec[] = [];
        for (const idx of replayIndices) {
          const d = daguaiSpecs[idx];
          const z = zhongguaiSpecs[idx];
          if (d !== undefined) replaySpecs.push(d);
          if (z !== undefined) replaySpecs.push(z);
        }

        expect(replaySpecs).toHaveLength(8);

        for (const spec of replaySpecs) {
          const runA = runFullMatch(spec, true);
          const runB = runFullMatch(spec, true);
          expect(runA.actionLog.length).toBeGreaterThan(50);
          expect(runB.winnerTeam).toBe(runA.winnerTeam);
          expect(runB.totalRounds).toBe(runA.totalRounds);
          expect(runB.finalLevels).toEqual(runA.finalLevels);
          expect(runB.roundOutcomes).toEqual(runA.roundOutcomes);
          expect(runB.actionLog).toEqual(runA.actionLog);
        }
      });
    },
    30_000,
  );
});
