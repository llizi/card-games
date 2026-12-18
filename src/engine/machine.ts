import { createPrng, err, ok, type Result, type SeatIndex, type TeamId } from '../shared';
import { dealHands } from './deck';
import { comparePlays, evaluatePlay } from './evaluator';
import { sortHand } from './rank';
import { computeRoundOutcome, findCompletedTeam } from './scoring';
import {
  applyReturnTribute,
  applyTribute,
  createCollectingTributeState,
  maskTributeSwap,
  toPublicTributeView,
} from './tribute';
import type {
  ActionError,
  Card,
  CardCountReport,
  CreateMatchParams,
  DecisiveRoundOutcome,
  EvaluatedPlay,
  GameAction,
  GameState,
  MatchOverPhaseState,
  ModeConfig,
  PlayerView,
  PlayingPhaseState,
  RegularRank,
  RoundOutcome,
  RoundOverPhaseState,
  SeatPublicInfo,
  TributePhaseState,
  TrickPlayRecord,
  TrickState,
  WildSubstitution,
} from './types';
import { validateMatchConfig } from './variants';

const ALL_SEATS: readonly SeatIndex[] = Object.freeze([0, 1, 2, 3, 4, 5]);
const UINT32_RANGE = 0x100000000;

function isValidSeat(seat: unknown, playerCount: ModeConfig['playerCount']): boolean {
  return typeof seat === 'number' && Number.isInteger(seat) && seat >= 0 && seat < playerCount;
}

function normalizeSeat(seat: SeatIndex): SeatIndex {
  return seat === 0 ? 0 : seat;
}

function isStringArray(value: unknown): value is readonly string[] {
  if (!Array.isArray(value)) {
    return false;
  }
  for (let i = 0; i < value.length; i += 1) {
    const item: unknown = value[i];
    if (typeof item !== 'string') {
      return false;
    }
  }
  return true;
}

function cloneCard(card: Card): Card {
  if (card.kind === 'regular') {
    return {
      id: card.id,
      kind: 'regular',
      suit: card.suit,
      rank: card.rank,
      deckIndex: card.deckIndex,
    };
  }
  return {
    id: card.id,
    kind: 'joker',
    joker: card.joker,
    deckIndex: card.deckIndex,
  };
}

function cloneWildSubstitution(sub: WildSubstitution): WildSubstitution {
  if (sub.asKind === 'small_joker') {
    return {
      cardId: sub.cardId,
      asKind: 'small_joker',
      asRank: 'small_joker',
    };
  }
  if (sub.asSuit !== undefined) {
    return {
      cardId: sub.cardId,
      asKind: 'regular',
      asRank: sub.asRank,
      asSuit: sub.asSuit,
    };
  }
  return {
    cardId: sub.cardId,
    asKind: 'regular',
    asRank: sub.asRank,
  };
}

function cloneEvaluatedPlay(play: EvaluatedPlay): EvaluatedPlay {
  switch (play.road) {
    case 1:
      return {
        road: 1,
        cards: [cloneCard(play.cards[0])],
        effectiveRank: play.effectiveRank,
        power: play.power,
        substitutions: [],
      };
    case 2:
      return {
        road: 2,
        cards: play.cards.map(cloneCard),
        effectiveRank: play.effectiveRank,
        power: play.power,
        substitutions: play.substitutions.map(cloneWildSubstitution),
      };
    case 3:
      return {
        road: 3,
        cards: play.cards.map(cloneCard),
        effectiveRank: play.effectiveRank,
        power: play.power,
        substitutions: play.substitutions.map(cloneWildSubstitution),
      };
    case 5:
      return {
        road: 5,
        category: play.category,
        categoryTier: play.categoryTier,
        compareKey: [...play.compareKey],
        cards: play.cards.map(cloneCard),
        substitutions: play.substitutions.map(cloneWildSubstitution),
      };
  }
}

function cloneTrickPlayRecord(record: TrickPlayRecord): TrickPlayRecord {
  if (record.kind === 'pass') {
    return {
      seat: normalizeSeat(record.seat),
      kind: 'pass',
    };
  }
  return {
    seat: normalizeSeat(record.seat),
    kind: 'play',
    play: cloneEvaluatedPlay(record.play),
  };
}

function cloneTrickState(trick: TrickState): TrickState {
  return {
    trickIndex: trick.trickIndex,
    leadSeat: normalizeSeat(trick.leadSeat),
    road: trick.road,
    currentWinningPlay: cloneEvaluatedPlay(trick.currentWinningPlay),
    currentWinningSeat: normalizeSeat(trick.currentWinningSeat),
    passedSeats: trick.passedSeats.map(normalizeSeat),
    plays: trick.plays.map(cloneTrickPlayRecord),
  };
}

function cloneCardCountReport(report: CardCountReport): CardCountReport {
  return {
    askerSeat: normalizeSeat(report.askerSeat),
    targetSeat: normalizeSeat(report.targetSeat),
    reportedCount: report.reportedCount,
    isTenOrLess: report.isTenOrLess,
  };
}

function getSeatTeam(config: ModeConfig, seat: SeatIndex): TeamId {
  const team = config.seatTeams[seat];
  if (team === undefined) {
    throw new RangeError(`座位 ${seat} 缺少队伍映射`);
  }
  return team;
}

function deriveNextRoundSeed(prevRoundSeed: number, nextRoundNumber: number): number {
  const base = createPrng(prevRoundSeed).nextInt(UINT32_RANGE);
  const mixed = (base ^ Math.imul(nextRoundNumber, 0x9e3779b9)) >>> 0;
  return createPrng(mixed).nextInt(UINT32_RANGE);
}

function nextUnfinishedSeatClockwise(
  fromSeat: SeatIndex,
  hands: readonly (readonly Card[])[],
  playerCount: ModeConfig['playerCount'],
): SeatIndex | null {
  for (let offset = 1; offset <= playerCount; offset += 1) {
    const candidate = ALL_SEATS[(fromSeat + offset) % playerCount];
    if (candidate !== undefined && (hands[candidate]?.length ?? 0) > 0) {
      return candidate;
    }
  }
  return null;
}

function nextUnfinishedTeammateClockwise(
  fromSeat: SeatIndex,
  hands: readonly (readonly Card[])[],
  config: ModeConfig,
): SeatIndex | null {
  const team = getSeatTeam(config, fromSeat);
  for (let offset = 1; offset < config.playerCount; offset += 1) {
    const candidate = ALL_SEATS[(fromSeat + offset) % config.playerCount];
    if (
      candidate !== undefined &&
      getSeatTeam(config, candidate) === team &&
      (hands[candidate]?.length ?? 0) > 0
    ) {
      return candidate;
    }
  }
  return null;
}

function nextActiveSeatInTrick(
  fromSeat: SeatIndex,
  winningSeat: SeatIndex,
  hands: readonly (readonly Card[])[],
  passedSeats: readonly SeatIndex[],
  playerCount: ModeConfig['playerCount'],
): SeatIndex | null {
  for (let offset = 1; offset < playerCount; offset += 1) {
    const candidate = ALL_SEATS[(fromSeat + offset) % playerCount];
    if (
      candidate !== undefined &&
      candidate !== winningSeat &&
      (hands[candidate]?.length ?? 0) > 0 &&
      !passedSeats.includes(candidate)
    ) {
      return candidate;
    }
  }
  return null;
}

function findLastActionBySeat(
  plays: readonly TrickPlayRecord[],
  seat: SeatIndex,
): TrickPlayRecord | null {
  for (let i = plays.length - 1; i >= 0; i -= 1) {
    const record = plays[i];
    if (record !== undefined && record.seat === seat) {
      return record;
    }
  }
  return null;
}

function cloneRoundOutcome(outcome: DecisiveRoundOutcome): DecisiveRoundOutcome;
function cloneRoundOutcome(outcome: RoundOutcome): RoundOutcome;
function cloneRoundOutcome(outcome: RoundOutcome): RoundOutcome {
  if (outcome.isDraw) {
    return {
      ...outcome,
      finishOrder: outcome.finishOrder.map(normalizeSeat),
      firstFinisherSeat: normalizeSeat(outcome.firstFinisherSeat),
      loserSeats: outcome.loserSeats.map(normalizeSeat),
      teamLevelsBefore: [outcome.teamLevelsBefore[0], outcome.teamLevelsBefore[1]],
      teamLevelsAfter: [outcome.teamLevelsAfter[0], outcome.teamLevelsAfter[1]],
      tributeRecipientSeats: [],
    };
  }
  return {
    ...outcome,
    finishOrder: outcome.finishOrder.map(normalizeSeat),
    firstFinisherSeat: normalizeSeat(outcome.firstFinisherSeat),
    loserSeats: outcome.loserSeats.map(normalizeSeat),
    teamLevelsBefore: [outcome.teamLevelsBefore[0], outcome.teamLevelsBefore[1]],
    teamLevelsAfter: [outcome.teamLevelsAfter[0], outcome.teamLevelsAfter[1]],
    tributeRecipientSeats: outcome.tributeRecipientSeats.map(normalizeSeat),
  };
}

export function createMatch(params: CreateMatchParams): GameState {
  const validated = validateMatchConfig(params);
  if (!validated.ok) {
    throw new Error(validated.error.message);
  }

  const { mode, config, options, seed, dealerTeam } = validated.value;
  const initialTrumpRank: RegularRank = 2;
  const hands = dealHands(mode, seed).map((hand) => sortHand(hand, initialTrumpRank, 'rank'));
  const currentTurnSeat: SeatIndex = dealerTeam === 0 ? 0 : 1;

  const initialState: PlayingPhaseState = {
    phase: 'playing',
    config,
    options,
    matchSeed: seed,
    roundSeed: seed,
    roundNumber: 1,
    dealerTeam,
    teamLevels: [2, 2],
    trumpRank: initialTrumpRank,
    hands,
    currentTurnSeat,
    tribute: null,
    trick: null,
    finishOrder: [],
    completedTrickCount: 0,
    playedCards: [],
    roundTributeSwaps: [],
    lastCardCountReports: [],
    lastRoundOutcome: null,
    winnerTeam: null,
  };

  return initialState;
}

function handlePlayAction(
  state: GameState,
  seat: SeatIndex,
  cardIds: readonly string[],
): Result<GameState, ActionError> {
  if (!isValidSeat(seat, state.config.playerCount)) {
    return err({ code: 'INVALID_SEAT', message: '无效的座位号' });
  }
  const normalizedSeat = normalizeSeat(seat);

  if (state.phase !== 'playing') {
    return err({ code: 'INVALID_PHASE', message: '当前阶段不能出牌' });
  }

  if (normalizedSeat !== state.currentTurnSeat) {
    return err({ code: 'NOT_YOUR_TURN', message: '还没轮到你出牌' });
  }

  const seatHand = state.hands[normalizedSeat];
  if (seatHand === undefined) {
    return err({ code: 'INVALID_SEAT', message: '无效的座位号' });
  }

  const rawCardIds: unknown = cardIds;
  if (!isStringArray(rawCardIds)) {
    return err({ code: 'INVALID_CARD_COUNT', message: '出牌列表无效' });
  }

  const handById = new Map<string, Card>();
  for (const card of seatHand) {
    handById.set(card.id, card);
  }

  const seenIds = new Set<string>();
  const selectedCards: Card[] = [];
  for (const cardId of rawCardIds) {
    if (seenIds.has(cardId)) {
      return err({ code: 'CARDS_NOT_IN_HAND', message: '所选牌不在手牌中或存在重复牌' });
    }
    const card = handById.get(cardId);
    if (card === undefined) {
      return err({ code: 'CARDS_NOT_IN_HAND', message: '所选牌不在手牌中或存在重复牌' });
    }
    seenIds.add(cardId);
    selectedCards.push(card);
  }

  const evaluated = evaluatePlay(selectedCards, state.trumpRank, state.options);
  if (!evaluated.ok) {
    if (evaluated.error === 'INVALID_CARD_COUNT') {
      return err({ code: 'INVALID_CARD_COUNT', message: '出牌张数必须为 1、2、3 或 5 张' });
    }
    if (evaluated.error === 'DUPLICATE_CARD_ID') {
      return err({ code: 'CARDS_NOT_IN_HAND', message: '不能重复出同一张牌' });
    }
    return err({ code: 'INVALID_PATTERN', message: '所选牌不能组成合法牌型' });
  }

  if (state.trick !== null) {
    const cmp = comparePlays(evaluated.value, state.trick.currentWinningPlay, state.options);
    if (cmp === null) {
      return err({
        code: 'ROAD_MISMATCH',
        message: `必须跟出 ${state.trick.road} 张同路牌型`,
      });
    }
    if (cmp <= 0) {
      return err({ code: 'PLAY_TOO_WEAK', message: '出牌必须严格大于当前桌面最大牌' });
    }
  }

  const nextSeatHand = seatHand.filter((card) => !seenIds.has(card.id));
  const nextHands = state.hands.map((hand, index) =>
    index === normalizedSeat ? nextSeatHand : hand,
  );
  const nextPlayedCards = [...state.playedCards, ...evaluated.value.cards];
  const nextFinishOrder =
    nextSeatHand.length === 0 ? [...state.finishOrder, normalizedSeat] : state.finishOrder;

  if (nextSeatHand.length === 0) {
    const completedTeam = findCompletedTeam(nextFinishOrder, state.config);
    if (completedTeam !== null) {
      const outcome = computeRoundOutcome({
        config: state.config,
        options: state.options,
        roundNumber: state.roundNumber,
        finishOrder: nextFinishOrder,
        dealerTeam: state.dealerTeam,
        teamLevels: state.teamLevels,
      });
      const nextTrumpRank = outcome.teamLevelsAfter[outcome.nextDealerTeam];

      if (!outcome.isDraw && outcome.matchWinner !== null) {
        const matchOverState: MatchOverPhaseState = {
          config: state.config,
          options: state.options,
          matchSeed: state.matchSeed,
          roundSeed: state.roundSeed,
          roundNumber: state.roundNumber,
          dealerTeam: outcome.nextDealerTeam,
          teamLevels: outcome.teamLevelsAfter,
          trumpRank: nextTrumpRank,
          hands: nextHands,
          finishOrder: nextFinishOrder,
          completedTrickCount: state.completedTrickCount + 1,
          playedCards: nextPlayedCards,
          roundTributeSwaps: state.roundTributeSwaps,
          lastCardCountReports: state.lastCardCountReports,
          phase: 'match_over',
          currentTurnSeat: null,
          tribute: null,
          trick: null,
          lastRoundOutcome: outcome,
          winnerTeam: outcome.matchWinner,
        };
        return ok(matchOverState);
      }

      const roundOverState: RoundOverPhaseState = {
        config: state.config,
        options: state.options,
        matchSeed: state.matchSeed,
        roundSeed: state.roundSeed,
        roundNumber: state.roundNumber,
        dealerTeam: outcome.nextDealerTeam,
        teamLevels: outcome.teamLevelsAfter,
        trumpRank: nextTrumpRank,
        hands: nextHands,
        finishOrder: nextFinishOrder,
        completedTrickCount: state.completedTrickCount + 1,
        playedCards: nextPlayedCards,
        roundTributeSwaps: state.roundTributeSwaps,
        lastCardCountReports: state.lastCardCountReports,
        phase: 'round_over',
        currentTurnSeat: null,
        tribute: null,
        trick: null,
        lastRoundOutcome: outcome,
        winnerTeam: null,
      };
      return ok(roundOverState);
    }
  }

  const playRecord: TrickPlayRecord = {
    seat: normalizedSeat,
    kind: 'play',
    play: evaluated.value,
  };

  const nextTrick: TrickState =
    state.trick === null
      ? {
          trickIndex: state.completedTrickCount + 1,
          leadSeat: normalizedSeat,
          road: evaluated.value.road,
          currentWinningPlay: evaluated.value,
          currentWinningSeat: normalizedSeat,
          passedSeats: [],
          plays: [playRecord],
        }
      : {
          ...state.trick,
          currentWinningPlay: evaluated.value,
          currentWinningSeat: normalizedSeat,
          passedSeats: [],
          plays: [...state.trick.plays, playRecord],
        };

  const nextTurnSeat = nextUnfinishedSeatClockwise(
    normalizedSeat,
    nextHands,
    state.config.playerCount,
  );
  if (nextTurnSeat === null) {
    return err({ code: 'INVALID_PHASE', message: '无法确定下一位出牌玩家' });
  }

  const nextPlayingState: PlayingPhaseState = {
    ...state,
    hands: nextHands,
    finishOrder: nextFinishOrder,
    playedCards: nextPlayedCards,
    trick: nextTrick,
    currentTurnSeat: nextTurnSeat,
  };

  return ok(nextPlayingState);
}

function handlePassAction(state: GameState, seat: SeatIndex): Result<GameState, ActionError> {
  if (!isValidSeat(seat, state.config.playerCount)) {
    return err({ code: 'INVALID_SEAT', message: '无效的座位号' });
  }
  const normalizedSeat = normalizeSeat(seat);

  if (state.phase !== 'playing') {
    return err({ code: 'INVALID_PHASE', message: '当前阶段不能不出' });
  }

  if (normalizedSeat !== state.currentTurnSeat) {
    return err({ code: 'NOT_YOUR_TURN', message: '还没轮到你操作' });
  }

  if (state.trick === null) {
    return err({ code: 'CANNOT_PASS_ON_LEAD', message: '领出时不能不出，必须出牌' });
  }

  const nextPassedSeats = state.trick.passedSeats.includes(normalizedSeat)
    ? state.trick.passedSeats
    : [...state.trick.passedSeats, normalizedSeat];

  const nextActiveSeat = nextActiveSeatInTrick(
    normalizedSeat,
    state.trick.currentWinningSeat,
    state.hands,
    nextPassedSeats,
    state.config.playerCount,
  );

  if (nextActiveSeat === null) {
    const winningSeat = state.trick.currentWinningSeat;
    const winningHandCount = state.hands[winningSeat]?.length ?? 0;

    let nextLeadSeat: SeatIndex | null;
    if (winningHandCount > 0) {
      nextLeadSeat = winningSeat;
    } else if (state.options.jiefengMode === 'teammate') {
      nextLeadSeat =
        nextUnfinishedTeammateClockwise(winningSeat, state.hands, state.config) ??
        nextUnfinishedSeatClockwise(winningSeat, state.hands, state.config.playerCount);
    } else {
      nextLeadSeat = nextUnfinishedSeatClockwise(
        winningSeat,
        state.hands,
        state.config.playerCount,
      );
    }

    if (nextLeadSeat === null) {
      return err({ code: 'INVALID_PHASE', message: '无法确定下一墩领出玩家' });
    }

    const trickClearedState: PlayingPhaseState = {
      ...state,
      currentTurnSeat: nextLeadSeat,
      trick: null,
      completedTrickCount: state.completedTrickCount + 1,
    };
    return ok(trickClearedState);
  }

  const passRecord: TrickPlayRecord = { seat: normalizedSeat, kind: 'pass' };
  const continuedState: PlayingPhaseState = {
    ...state,
    currentTurnSeat: nextActiveSeat,
    trick: {
      ...state.trick,
      passedSeats: nextPassedSeats,
      plays: [...state.trick.plays, passRecord],
    },
  };
  return ok(continuedState);
}

function handleAskCardCountAction(
  state: GameState,
  seat: SeatIndex,
  targetSeat: SeatIndex | undefined,
): Result<GameState, ActionError> {
  if (!isValidSeat(seat, state.config.playerCount)) {
    return err({ code: 'INVALID_SEAT', message: '无效的座位号' });
  }
  const normalizedSeat = normalizeSeat(seat);

  if (targetSeat !== undefined && !isValidSeat(targetSeat, state.config.playerCount)) {
    return err({ code: 'INVALID_SEAT', message: '无效的问牌目标座位号' });
  }
  const normalizedTargetSeat = targetSeat === undefined ? undefined : normalizeSeat(targetSeat);

  if (state.phase !== 'playing') {
    return err({ code: 'INVALID_PHASE', message: '只有出牌阶段可以问牌' });
  }

  const targets: readonly SeatIndex[] =
    normalizedTargetSeat !== undefined
      ? [normalizedTargetSeat]
      : ALL_SEATS.slice(0, state.config.playerCount).filter(
          (candidate) => candidate !== normalizedSeat,
        );

  const reports: readonly CardCountReport[] = targets.map((target) => {
    const count = state.hands[target]?.length ?? 0;
    const isTenOrLess = count <= 10;
    const reportedCount =
      state.options.cardCountVisibility === 'always_visible' || isTenOrLess ? count : null;
    return {
      askerSeat: normalizedSeat,
      targetSeat: target,
      reportedCount,
      isTenOrLess,
    };
  });

  const nextState: PlayingPhaseState = {
    ...state,
    lastCardCountReports: reports,
  };
  return ok(nextState);
}

function handleStartNextRoundAction(
  state: GameState,
  seedOverride: number | undefined,
): Result<GameState, ActionError> {
  if (state.phase !== 'round_over') {
    return err({ code: 'INVALID_PHASE', message: '只有本局结束后才能开始下一局' });
  }

  const nextRoundNumber = state.roundNumber + 1;
  const nextRoundSeed =
    seedOverride !== undefined && Number.isSafeInteger(seedOverride)
      ? seedOverride === 0
        ? 0
        : seedOverride
      : deriveNextRoundSeed(state.roundSeed, nextRoundNumber);

  const outcome = state.lastRoundOutcome;
  const nextDealerTeam = outcome.nextDealerTeam;
  const nextTeamLevels: readonly [RegularRank, RegularRank] = [
    outcome.teamLevelsAfter[0],
    outcome.teamLevelsAfter[1],
  ];
  const nextTrumpRank = nextTeamLevels[nextDealerTeam];
  const nextHands = dealHands(state.config.mode, nextRoundSeed).map((hand) =>
    sortHand(hand, nextTrumpRank, 'rank'),
  );

  if (outcome.isDraw) {
    const nextPlayingState: PlayingPhaseState = {
      config: state.config,
      options: state.options,
      matchSeed: state.matchSeed,
      roundSeed: nextRoundSeed,
      roundNumber: nextRoundNumber,
      dealerTeam: nextDealerTeam,
      teamLevels: nextTeamLevels,
      trumpRank: nextTrumpRank,
      hands: nextHands,
      finishOrder: [],
      completedTrickCount: 0,
      playedCards: [],
      roundTributeSwaps: [],
      lastCardCountReports: [],
      phase: 'playing',
      currentTurnSeat: outcome.firstFinisherSeat,
      tribute: null,
      trick: null,
      lastRoundOutcome: outcome,
      winnerTeam: null,
    };
    return ok(nextPlayingState);
  }

  const collectingTribute = createCollectingTributeState(
    nextHands,
    outcome,
    state.config,
    nextTrumpRank,
  );
  const firstGiver = collectingTribute.pendingRequirements[0]?.giverSeat;
  if (firstGiver === undefined) {
    const fallbackPlayingState: PlayingPhaseState = {
      config: state.config,
      options: state.options,
      matchSeed: state.matchSeed,
      roundSeed: nextRoundSeed,
      roundNumber: nextRoundNumber,
      dealerTeam: nextDealerTeam,
      teamLevels: nextTeamLevels,
      trumpRank: nextTrumpRank,
      hands: nextHands,
      finishOrder: [],
      completedTrickCount: 0,
      playedCards: [],
      roundTributeSwaps: [],
      lastCardCountReports: [],
      phase: 'playing',
      currentTurnSeat: outcome.firstFinisherSeat,
      tribute: null,
      trick: null,
      lastRoundOutcome: outcome,
      winnerTeam: null,
    };
    return ok(fallbackPlayingState);
  }

  const nextTributeState: TributePhaseState = {
    config: state.config,
    options: state.options,
    matchSeed: state.matchSeed,
    roundSeed: nextRoundSeed,
    roundNumber: nextRoundNumber,
    dealerTeam: nextDealerTeam,
    teamLevels: nextTeamLevels,
    trumpRank: nextTrumpRank,
    hands: nextHands,
    finishOrder: [],
    completedTrickCount: 0,
    playedCards: [],
    roundTributeSwaps: [],
    lastCardCountReports: [],
    phase: 'tribute',
    currentTurnSeat: firstGiver,
    tribute: collectingTribute,
    trick: null,
    lastRoundOutcome: outcome,
    winnerTeam: null,
  };
  return ok(nextTributeState);
}

export function applyAction(state: GameState, action: GameAction): Result<GameState, ActionError> {
  const rawAction: unknown = action;
  if (typeof rawAction !== 'object' || rawAction === null) {
    return err({ code: 'INVALID_PHASE', message: '无效的操作对象' });
  }

  switch (action.type) {
    case 'play':
      return handlePlayAction(state, action.seat, action.cardIds);
    case 'pass':
      return handlePassAction(state, action.seat);
    case 'submit_tribute':
      return applyTribute(state, action.seat, action.cardId);
    case 'submit_return_tribute':
      return applyReturnTribute(state, action.seat, action.cardId);
    case 'ask_card_count':
      return handleAskCardCountAction(state, action.seat, action.targetSeat);
    case 'start_next_round':
      return handleStartNextRoundAction(state, action.seed);
    default:
      return err({ code: 'INVALID_PHASE', message: '无效的操作类型' });
  }
}

export function toPlayerView(state: GameState, viewerSeat: SeatIndex): PlayerView {
  if (!isValidSeat(viewerSeat, state.config.playerCount)) {
    throw new RangeError(`无效的观察座位号: ${String(viewerSeat)}`);
  }
  const normalizedViewerSeat = normalizeSeat(viewerSeat);

  const viewerTeam = getSeatTeam(state.config, normalizedViewerSeat);
  const viewerHand = state.hands[normalizedViewerSeat] ?? [];
  const activeTrick = state.phase === 'playing' ? state.trick : null;

  const seats: readonly SeatPublicInfo[] = ALL_SEATS.slice(0, state.config.playerCount).map(
    (seat) => {
      const handCount = state.hands[seat]?.length ?? 0;
      const finishIdx = state.finishOrder.indexOf(seat);
      const visibleCardCount =
        seat === normalizedViewerSeat ||
        state.options.cardCountVisibility === 'always_visible' ||
        handCount <= 10
          ? handCount
          : null;
      const lastAction = activeTrick === null ? null : findLastActionBySeat(activeTrick.plays, seat);
      return {
        seat,
        team: getSeatTeam(state.config, seat),
        isSelf: seat === normalizedViewerSeat,
        isCurrentTurn: state.currentTurnSeat === seat,
        isFinished: handCount === 0,
        finishRank: finishIdx === -1 ? null : finishIdx + 1,
        visibleCardCount,
        hasPassedCurrentTrick:
          activeTrick !== null && activeTrick.passedSeats.includes(seat),
        lastActionInTrick: lastAction === null ? null : cloneTrickPlayRecord(lastAction),
      };
    },
  );

  const teamLevels: readonly [RegularRank, RegularRank] = [
    state.teamLevels[0],
    state.teamLevels[1],
  ];

  const base = {
    viewerSeat: normalizedViewerSeat,
    viewerTeam,
    config: {
      ...state.config,
      seatTeams: [...state.config.seatTeams],
    },
    options: { ...state.options },
    roundNumber: state.roundNumber,
    dealerTeam: state.dealerTeam,
    teamLevels,
    trumpRank: state.trumpRank,
    hand: viewerHand.map(cloneCard),
    seats,
    finishOrder: state.finishOrder.map(normalizeSeat),
    completedTrickCount: state.completedTrickCount,
    playedCards: state.playedCards.map(cloneCard),
    roundTributeSwaps: state.roundTributeSwaps.map((swap) =>
      maskTributeSwap(swap, normalizedViewerSeat),
    ),
    lastCardCountReports: state.lastCardCountReports.map(cloneCardCountReport),
  };

  switch (state.phase) {
    case 'tribute':
      return {
        ...base,
        phase: 'tribute',
        currentTurnSeat: normalizeSeat(state.currentTurnSeat),
        tribute: toPublicTributeView(state.tribute, normalizedViewerSeat),
        trick: null,
        lastRoundOutcome: cloneRoundOutcome(state.lastRoundOutcome),
        winnerTeam: null,
      };
    case 'return_tribute':
      return {
        ...base,
        phase: 'return_tribute',
        currentTurnSeat: normalizeSeat(state.currentTurnSeat),
        tribute: toPublicTributeView(state.tribute, normalizedViewerSeat),
        trick: null,
        lastRoundOutcome: cloneRoundOutcome(state.lastRoundOutcome),
        winnerTeam: null,
      };
    case 'playing':
      return {
        ...base,
        phase: 'playing',
        currentTurnSeat: normalizeSeat(state.currentTurnSeat),
        tribute: null,
        trick: state.trick === null ? null : cloneTrickState(state.trick),
        lastRoundOutcome:
          state.lastRoundOutcome === null ? null : cloneRoundOutcome(state.lastRoundOutcome),
        winnerTeam: null,
      };
    case 'round_over':
      return {
        ...base,
        phase: 'round_over',
        currentTurnSeat: null,
        tribute: null,
        trick: null,
        lastRoundOutcome: cloneRoundOutcome(state.lastRoundOutcome),
        winnerTeam: null,
      };
    case 'match_over':
      return {
        ...base,
        phase: 'match_over',
        currentTurnSeat: null,
        tribute: null,
        trick: null,
        lastRoundOutcome: cloneRoundOutcome(state.lastRoundOutcome),
        winnerTeam: state.winnerTeam,
      };
  }
}
