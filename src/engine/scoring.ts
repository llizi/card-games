import type { SeatIndex, TeamId } from '../shared';
import { nextLevelRank } from './rank';
import type {
  DecisiveRoundOutcome,
  DrawRoundOutcome,
  ModeConfig,
  RegularRank,
  RoundOutcome,
  RuleOptions,
  TargetLevel,
  UpgradeMode,
} from './types';

export type TeamLevels = readonly [RegularRank, RegularRank];
export type ScoringRuleOptions = Pick<
  RuleOptions,
  'upgradeMode' | 'targetLevel' | 'mustPlayTargetLevel'
>;

export interface AdvanceTeamLevelsResult {
  readonly teamLevelsAfter: TeamLevels;
  readonly mustPlayTargetLevelTriggered: boolean;
}

export interface CheckMatchVictoryParams {
  readonly winningTeam: TeamId;
  readonly currentLevel: RegularRank;
  readonly levelDelta: number;
  readonly wasDealer: boolean;
  readonly targetLevel: TargetLevel;
  readonly mustPlayTargetLevel: boolean;
}

export interface ComputeRoundOutcomeParams {
  readonly config: ModeConfig;
  readonly options: ScoringRuleOptions;
  readonly roundNumber: number;
  readonly finishOrder: readonly SeatIndex[];
  readonly dealerTeam: TeamId;
  readonly teamLevels: TeamLevels;
}

const ALL_SEATS: readonly SeatIndex[] = Object.freeze([0, 1, 2, 3, 4, 5]);

function isValidSeatForPlayerCount(seat: unknown, playerCount: 4 | 6): boolean {
  return typeof seat === 'number' && Number.isInteger(seat) && seat >= 0 && seat < playerCount;
}

function normalizeSeat(seat: SeatIndex): SeatIndex {
  return seat === 0 ? 0 : seat;
}

function normalizeTeam(team: TeamId): TeamId {
  return team === 0 ? 0 : team;
}

function normalizePositiveDelta(delta: number): number {
  if (!Number.isFinite(delta) || delta <= 0) {
    return 0;
  }
  return Math.trunc(delta);
}

function clockwiseDistance(seat: SeatIndex, from: SeatIndex, playerCount: 4 | 6): number {
  return (seat - from + playerCount) % playerCount;
}

function computeUpgradeDelta(
  upgradeMode: UpgradeMode,
  wasDealer: boolean,
  loserCount: number,
): number {
  if (upgradeMode === 'shanghai_tv') {
    return wasDealer ? 1 : 0;
  }
  return wasDealer ? loserCount : Math.max(0, loserCount - 1);
}

export function findCompletedTeam(
  finishOrder: readonly SeatIndex[],
  config: ModeConfig,
): TeamId | null {
  let team0Finished = 0;
  let team1Finished = 0;
  const seen = new Set<SeatIndex>();

  for (const seat of finishOrder) {
    if (!isValidSeatForPlayerCount(seat, config.playerCount) || seen.has(seat)) {
      continue;
    }
    seen.add(seat);
    const team = config.seatTeams[seat];
    if (team === 0) {
      team0Finished += 1;
    } else if (team === 1) {
      team1Finished += 1;
    }
  }

  const team0Done = team0Finished === config.teamSize;
  const team1Done = team1Finished === config.teamSize;
  if (team0Done && !team1Done) return 0;
  if (team1Done && !team0Done) return 1;
  return null;
}

export function checkMatchVictory(params: CheckMatchVictoryParams): TeamId | null {
  const {
    winningTeam,
    currentLevel,
    levelDelta,
    wasDealer,
    targetLevel,
    mustPlayTargetLevel,
  } = params;

  const normalizedWinningTeam = normalizeTeam(winningTeam);

  if (targetLevel === 'single_round') {
    return normalizedWinningTeam;
  }

  const safeDelta = normalizePositiveDelta(levelDelta);
  if (safeDelta <= 0) {
    return null;
  }

  if (mustPlayTargetLevel) {
    return wasDealer && currentLevel >= targetLevel ? normalizedWinningTeam : null;
  }

  return currentLevel + safeDelta > targetLevel ? normalizedWinningTeam : null;
}

export function advanceTeamLevels(
  teamLevels: TeamLevels,
  winningTeam: TeamId,
  levelDelta: number,
  options: Pick<RuleOptions, 'targetLevel' | 'mustPlayTargetLevel'>,
  wasDealer: boolean,
): AdvanceTeamLevelsResult {
  const currentLevel = teamLevels[winningTeam];
  const safeDelta = normalizePositiveDelta(levelDelta);
  const nextWinnerLevel = nextLevelRank(currentLevel, safeDelta, options.targetLevel, true);

  const teamLevelsAfter: TeamLevels =
    winningTeam === 0
      ? [nextWinnerLevel, teamLevels[1]]
      : [teamLevels[0], nextWinnerLevel];

  let mustPlayTargetLevelTriggered = false;
  if (options.targetLevel !== 'single_round' && options.mustPlayTargetLevel && safeDelta > 0) {
    const wouldExceedTarget = currentLevel + safeDelta > options.targetLevel;
    const clearedTargetAsDealer = wasDealer && currentLevel >= options.targetLevel;
    mustPlayTargetLevelTriggered = wouldExceedTarget && !clearedTargetAsDealer;
  }

  return {
    teamLevelsAfter,
    mustPlayTargetLevelTriggered,
  };
}

export function computeRoundOutcome(params: ComputeRoundOutcomeParams): RoundOutcome {
  const { config, options, roundNumber, finishOrder, dealerTeam, teamLevels } = params;

  if (!Number.isInteger(roundNumber) || roundNumber < 1) {
    throw new RangeError(`Invalid roundNumber: ${roundNumber}`);
  }

  const normalizedDealerTeam = normalizeTeam(dealerTeam);
  const seenSeats = new Set<SeatIndex>();
  const finishOrderSnapshot: SeatIndex[] = [];
  let team0Finished = 0;
  let team1Finished = 0;

  for (const seat of finishOrder) {
    if (!isValidSeatForPlayerCount(seat, config.playerCount)) {
      throw new RangeError(`Seat ${seat} is out of range for ${config.mode}`);
    }
    const normalizedSeat = normalizeSeat(seat);
    if (seenSeats.has(normalizedSeat)) {
      throw new RangeError(`Duplicate seat ${normalizedSeat} in finishOrder`);
    }
    seenSeats.add(normalizedSeat);
    finishOrderSnapshot.push(normalizedSeat);

    const seatTeam = config.seatTeams[normalizedSeat];
    if (seatTeam === 0) {
      team0Finished += 1;
    } else if (seatTeam === 1) {
      team1Finished += 1;
    } else {
      throw new RangeError(`Missing team assignment for seat ${normalizedSeat}`);
    }
  }

  const team0Done = team0Finished === config.teamSize;
  const team1Done = team1Finished === config.teamSize;
  if (team0Done === team1Done) {
    throw new RangeError('Exactly one team must have all members finished');
  }
  const completedTeam: TeamId = team0Done ? 0 : 1;

  const firstFinisherSeat = finishOrderSnapshot[0];
  const lastFinisherSeat = finishOrderSnapshot[finishOrderSnapshot.length - 1];
  if (firstFinisherSeat === undefined || lastFinisherSeat === undefined) {
    throw new RangeError('finishOrder must be non-empty');
  }

  if (config.seatTeams[lastFinisherSeat] !== completedTeam) {
    throw new RangeError('Last finisher must belong to the completed team');
  }

  const firstTeam = config.seatTeams[firstFinisherSeat];
  if (firstTeam === undefined) {
    throw new RangeError(`Missing team assignment for first finisher seat ${firstFinisherSeat}`);
  }

  const unfinishedSeats: SeatIndex[] = [];
  for (const seat of ALL_SEATS) {
    if (seat >= config.playerCount) break;
    if (!seenSeats.has(seat)) {
      unfinishedSeats.push(seat);
    }
  }
  unfinishedSeats.sort(
    (a, b) =>
      clockwiseDistance(a, firstFinisherSeat, config.playerCount) -
      clockwiseDistance(b, firstFinisherSeat, config.playerCount),
  );

  const teamLevelsBefore: TeamLevels = [teamLevels[0], teamLevels[1]];
  const loserCount = unfinishedSeats.length;

  if (completedTeam !== firstTeam) {
    const drawOutcome: DrawRoundOutcome = {
      isDraw: true,
      roundNumber,
      finishOrder: finishOrderSnapshot,
      firstFinisherSeat,
      winningTeam: null,
      loserSeats: unfinishedSeats,
      loserCount,
      dealerTeamBefore: normalizedDealerTeam,
      nextDealerTeam: firstTeam,
      teamLevelsBefore,
      teamLevelsAfter: [teamLevelsBefore[0], teamLevelsBefore[1]],
      levelDelta: 0,
      tributeCount: 0,
      tributeRecipientSeats: [],
      mustPlayTargetLevelTriggered: false,
      matchWinner: null,
    };
    return drawOutcome;
  }

  const winningTeam: TeamId = completedTeam;
  const wasDealer = winningTeam === normalizedDealerTeam;
  const levelDelta = computeUpgradeDelta(options.upgradeMode, wasDealer, loserCount);
  const { teamLevelsAfter, mustPlayTargetLevelTriggered } = advanceTeamLevels(
    teamLevelsBefore,
    winningTeam,
    levelDelta,
    options,
    wasDealer,
  );
  const matchWinner = checkMatchVictory({
    winningTeam,
    currentLevel: teamLevelsBefore[winningTeam],
    levelDelta,
    wasDealer,
    targetLevel: options.targetLevel,
    mustPlayTargetLevel: options.mustPlayTargetLevel,
  });

  const tributeRecipientSeats = finishOrderSnapshot
    .filter((seat) => config.seatTeams[seat] === winningTeam)
    .slice(0, loserCount);

  const decisiveOutcome: DecisiveRoundOutcome = {
    isDraw: false,
    roundNumber,
    finishOrder: finishOrderSnapshot,
    firstFinisherSeat,
    winningTeam,
    loserSeats: unfinishedSeats,
    loserCount,
    dealerTeamBefore: normalizedDealerTeam,
    nextDealerTeam: winningTeam,
    teamLevelsBefore,
    teamLevelsAfter,
    levelDelta,
    tributeCount: loserCount,
    tributeRecipientSeats,
    mustPlayTargetLevelTriggered,
    matchWinner,
  };
  return decisiveOutcome;
}
