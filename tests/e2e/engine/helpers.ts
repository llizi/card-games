import { expect, vi } from 'vitest';
import { decideBotAction } from '../../../src/ai';
import {
  MODE_CONFIGS,
  applyAction,
  computeRoundOutcome,
  createDeck,
  createMatch,
  evaluatePlay,
  getEligibleTributeCards,
  resolveRuleOptions,
  sortHand,
  toPlayerView,
  type AiDifficulty,
  type Card,
  type EvalRuleOptions,
  type EvaluatedPlay,
  type FiveCardPlay,
  type GameAction,
  type GameState,
  type GuailuziMode,
  type JokerCard,
  type PairPlay,
  type PlayingPhaseState,
  type RegularCard,
  type RegularRank,
  type Result,
  type RoundOutcome,
  type RuleOptions,
  type RulePresetId,
  type SeatIndex,
  type SinglePlay,
  type Suit,
  type TeamId,
  type TeamLevels,
  type TributePhaseState,
  type TributeRequirement,
  type TriplePlay,
} from '../../../src/engine';

export const ALL_SEATS: readonly SeatIndex[] = [0, 1, 2, 3, 4, 5];

const CARD_ID_REGEX = /d\d+-(?:(?:spades|hearts|clubs|diamonds)-\d+|joker-(?:small|big))/g;

const EXPECTED_DECK_IDS: Readonly<Record<GuailuziMode, ReadonlySet<string>>> = {
  daguai: new Set(createDeck('daguai').map((card) => card.id)),
  zhongguai: new Set(createDeck('zhongguai').map((card) => card.id)),
};

export function getSeatsForMode(mode: GuailuziMode): readonly SeatIndex[] {
  return ALL_SEATS.slice(0, mode === 'daguai' ? 6 : 4);
}

export function makeRegularCard(
  suit: Suit,
  rank: RegularRank,
  deckIndex = 0,
  id = `d${deckIndex}-${suit}-${rank}`,
): RegularCard {
  return { id, kind: 'regular', suit, rank, deckIndex };
}

export function makeJokerCard(
  joker: 'small' | 'big',
  deckIndex = 0,
  id = `d${deckIndex}-joker-${joker}`,
): JokerCard {
  return { id, kind: 'joker', joker, deckIndex };
}

export function requireDefined<T>(value: T | null | undefined, label = 'value'): T {
  if (value === undefined || value === null) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

export function expectOk<T, E>(result: Result<T, E>, label = 'Result'): T {
  if (!result.ok) {
    throw new Error(`Expected Ok for ${label}, got Err: ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

export function expectErr<T, E>(result: Result<T, E>, label = 'Result'): E {
  if (result.ok) {
    throw new Error(`Expected Err for ${label}, got Ok`);
  }
  return result.error;
}

export function expectSinglePlay(
  cards: readonly Card[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): SinglePlay {
  const play: EvaluatedPlay = expectOk(evaluatePlay(cards, trumpRank, options), 'SinglePlay');
  expect(play.road).toBe(1);
  if (play.road !== 1) {
    throw new Error(`Expected road 1 play, got road ${play.road}`);
  }
  return play;
}

export function expectPairPlay(
  cards: readonly Card[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): PairPlay {
  const play: EvaluatedPlay = expectOk(evaluatePlay(cards, trumpRank, options), 'PairPlay');
  expect(play.road).toBe(2);
  if (play.road !== 2) {
    throw new Error(`Expected road 2 play, got road ${play.road}`);
  }
  return play;
}

export function expectTriplePlay(
  cards: readonly Card[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): TriplePlay {
  const play: EvaluatedPlay = expectOk(evaluatePlay(cards, trumpRank, options), 'TriplePlay');
  expect(play.road).toBe(3);
  if (play.road !== 3) {
    throw new Error(`Expected road 3 play, got road ${play.road}`);
  }
  return play;
}

export function expectFiveCardPlay(
  cards: readonly Card[],
  trumpRank: RegularRank,
  options?: Partial<EvalRuleOptions>,
): FiveCardPlay {
  const play: EvaluatedPlay = expectOk(evaluatePlay(cards, trumpRank, options), 'FiveCardPlay');
  expect(play.road).toBe(5);
  if (play.road !== 5) {
    throw new Error(`Expected road 5 play, got road ${play.road}`);
  }
  return play;
}

export function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (!Object.isFrozen(value)) {
    Object.freeze(value);
  }
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor !== undefined) {
      const child: unknown = descriptor.value;
      deepFreeze(child);
    }
  }
  return value;
}

export function withForbiddenMathRandom<T>(fn: () => T): T {
  const spy = vi.spyOn(Math, 'random').mockImplementation(() => {
    throw new Error('FORBIDDEN_MATH_RANDOM');
  });
  try {
    return fn();
  } finally {
    spy.mockRestore();
  }
}

export function computeActionSeed(matchSeed: number, stepIndex: number, seat: SeatIndex): number {
  return (matchSeed * 1_000_003 + stepIndex * 9_173 + seat * 31) | 0;
}

export function assertCardConservation(state: GameState, contextLabel = 'state'): void {
  const expectedIds = EXPECTED_DECK_IDS[state.config.mode];
  const seen = new Set<string>();
  const addCard = (card: Card): void => {
    if (!expectedIds.has(card.id)) {
      throw new Error(`${contextLabel}: unknown card id ${card.id}`);
    }
    if (seen.has(card.id)) {
      throw new Error(`${contextLabel}: duplicate card id ${card.id}`);
    }
    seen.add(card.id);
  };

  for (const hand of state.hands) {
    for (const card of hand) {
      addCard(card);
    }
  }
  for (const card of state.playedCards) {
    addCard(card);
  }
  if (state.phase === 'tribute') {
    for (const record of state.tribute.submitted) {
      addCard(record.card);
    }
  }

  expect(seen.size, `${contextLabel}: total cards conserved`).toBe(state.config.totalCards);
  expect(state.trumpRank, `${contextLabel}: trumpRank matches dealer team level`).toBe(
    state.teamLevels[state.dealerTeam],
  );
}

export function assertRoundStartHands(state: GameState, contextLabel = 'roundStart'): void {
  expect(state.playedCards.length, `${contextLabel}: playedCards empty`).toBe(0);
  const seats = getSeatsForMode(state.config.mode);
  expect(state.hands.length, `${contextLabel}: hand count matches playerCount`).toBe(seats.length);
  for (const seat of seats) {
    const hand = requireDefined(state.hands[seat], `${contextLabel}: hand[${seat}]`);
    expect(hand.length, `${contextLabel}: seat ${seat} starts with 27 cards`).toBe(27);
  }
  assertCardConservation(state, contextLabel);
}

function nextUnfinishedSeatClockwise(
  fromSeat: SeatIndex,
  hands: readonly (readonly Card[])[],
  playerCount: 4 | 6,
): SeatIndex | null {
  for (let offset = 1; offset <= playerCount; offset += 1) {
    const candidateIndex = (fromSeat + offset) % playerCount;
    const candidateSeat = requireDefined(ALL_SEATS[candidateIndex], `seat ${candidateIndex}`);
    const hand = requireDefined(hands[candidateSeat], `hand[${candidateSeat}]`);
    if (hand.length > 0) {
      return candidateSeat;
    }
  }
  return null;
}

function nextUnfinishedTeammateClockwise(
  fromSeat: SeatIndex,
  hands: readonly (readonly Card[])[],
  seatTeams: readonly TeamId[],
  playerCount: 4 | 6,
): SeatIndex | null {
  const fromTeam = requireDefined(seatTeams[fromSeat], `seatTeams[${fromSeat}]`);
  for (let offset = 1; offset < playerCount; offset += 1) {
    const candidateIndex = (fromSeat + offset) % playerCount;
    const candidateSeat = requireDefined(ALL_SEATS[candidateIndex], `seat ${candidateIndex}`);
    const candidateTeam = requireDefined(seatTeams[candidateSeat], `seatTeams[${candidateSeat}]`);
    const hand = requireDefined(hands[candidateSeat], `hand[${candidateSeat}]`);
    if (candidateTeam === fromTeam && hand.length > 0) {
      return candidateSeat;
    }
  }
  return null;
}

export interface LeakageAuditStats {
  readonly sawGt10Count: number;
  readonly sawLe10Count: number;
}

export function assertNoHiddenInfoLeakage(
  state: GameState,
  contextLabel = 'leakageAudit',
): LeakageAuditStats {
  const seats = getSeatsForMode(state.config.mode);
  let sawGt10Count = 0;
  let sawLe10Count = 0;
  for (const viewerSeat of seats) {
    const view = toPlayerView(state, viewerSeat);
    expect(
      Object.prototype.hasOwnProperty.call(view, 'matchSeed'),
      `${contextLabel}: viewer ${viewerSeat} has no matchSeed`,
    ).toBe(false);
    expect(
      Object.prototype.hasOwnProperty.call(view, 'roundSeed'),
      `${contextLabel}: viewer ${viewerSeat} has no roundSeed`,
    ).toBe(false);
    expect(
      Object.prototype.hasOwnProperty.call(view, 'hands'),
      `${contextLabel}: viewer ${viewerSeat} has no hands`,
    ).toBe(false);

    const allowedOtherHandIds = new Set<string>();
    for (const swap of state.roundTributeSwaps) {
      allowedOtherHandIds.add(swap.tributeCard.id);
      if (viewerSeat === swap.giverSeat || viewerSeat === swap.recipientSeat) {
        allowedOtherHandIds.add(swap.returnCard.id);
      }
    }
    if (state.phase === 'return_tribute') {
      for (const pending of state.tribute.pendingReturns) {
        allowedOtherHandIds.add(pending.tributeCard.id);
      }
      for (const swap of state.tribute.completedSwaps) {
        allowedOtherHandIds.add(swap.tributeCard.id);
        if (viewerSeat === swap.giverSeat || viewerSeat === swap.recipientSeat) {
          allowedOtherHandIds.add(swap.returnCard.id);
        }
      }
    }

    if (view.phase === 'tribute') {
      expect(
        Object.prototype.hasOwnProperty.call(view.tribute, 'pendingRequirements'),
        `${contextLabel}: viewer ${viewerSeat} tribute view hides pendingRequirements`,
      ).toBe(false);
    }

    if (view.phase === 'return_tribute') {
      for (const publicSwap of view.tribute.completedSwaps) {
        const isParticipant =
          viewerSeat === publicSwap.giverSeat || viewerSeat === publicSwap.recipientSeat;
        if (isParticipant) {
          expect(publicSwap.returnCard).not.toBeNull();
        } else {
          expect(publicSwap.returnCard).toBeNull();
        }
      }
    }

    for (const publicSwap of view.roundTributeSwaps) {
      const isParticipant =
        viewerSeat === publicSwap.giverSeat || viewerSeat === publicSwap.recipientSeat;
      if (isParticipant) {
        expect(publicSwap.returnCard).not.toBeNull();
      } else {
        expect(publicSwap.returnCard).toBeNull();
      }
    }

    const serialized = JSON.stringify(view);
    const leakedIdMatches = serialized.match(CARD_ID_REGEX);
    const serializedIds = new Set<string>(leakedIdMatches ?? []);

    for (const otherSeat of seats) {
      const otherHand = requireDefined(state.hands[otherSeat], `hands[${otherSeat}]`);
      const seatInfo = requireDefined(view.seats[otherSeat], `view.seats[${otherSeat}]`);
      if (otherSeat === viewerSeat) {
        expect(seatInfo.isSelf).toBe(true);
        expect(seatInfo.visibleCardCount).toBe(otherHand.length);
        continue;
      }
      expect(seatInfo.isSelf).toBe(false);
      if (otherHand.length > 10) {
        sawGt10Count += 1;
      } else {
        sawLe10Count += 1;
      }
      const expectedVisibleCount =
        state.options.cardCountVisibility === 'always_visible' || otherHand.length <= 10
          ? otherHand.length
          : null;
      expect(
        seatInfo.visibleCardCount,
        `${contextLabel}: viewer ${viewerSeat} visible count for seat ${otherSeat}`,
      ).toBe(expectedVisibleCount);

      for (const hiddenCard of otherHand) {
        if (!allowedOtherHandIds.has(hiddenCard.id)) {
          expect(
            serializedIds.has(hiddenCard.id),
            `${contextLabel}: viewer ${viewerSeat} leaked card ${hiddenCard.id} from seat ${otherSeat}`,
          ).toBe(false);
        }
      }
    }
  }
  return { sawGt10Count, sawLe10Count };
}

export interface ControlledPlayingStateParams {
  readonly mode: GuailuziMode;
  readonly hands: readonly (readonly Card[])[];
  readonly seed?: number;
  readonly preset?: RulePresetId;
  readonly options?: Partial<RuleOptions>;
  readonly dealerTeam?: TeamId;
  readonly teamLevels?: TeamLevels;
  readonly currentTurnSeat?: SeatIndex;
  readonly finishOrder?: readonly SeatIndex[];
  readonly roundNumber?: number;
  readonly completedTrickCount?: number;
}

export function buildControlledPlayingState(
  params: ControlledPlayingStateParams,
): PlayingPhaseState {
  const base = createMatch({
    mode: params.mode,
    seed: params.seed ?? 1001,
    preset: params.preset ?? 'traditional',
    options: params.options,
    dealerTeam: params.dealerTeam ?? 0,
  });
  if (base.phase !== 'playing') {
    throw new Error('Expected createMatch to initialize playing phase');
  }
  const dealerTeam = params.dealerTeam ?? 0;
  const teamLevels: TeamLevels = params.teamLevels ?? [2, 2];
  const trumpRank = teamLevels[dealerTeam];
  const usedIds = new Set<string>();
  const sortedHands: readonly (readonly Card[])[] = params.hands.map((hand) => {
    for (const card of hand) {
      if (usedIds.has(card.id)) {
        throw new Error(`Duplicate controlled card id ${card.id}`);
      }
      usedIds.add(card.id);
    }
    return sortHand(hand, trumpRank, 'rank');
  });
  const playedCards = createDeck(params.mode).filter((card) => !usedIds.has(card.id));

  return {
    ...base,
    roundNumber: params.roundNumber ?? 1,
    dealerTeam,
    teamLevels,
    trumpRank,
    hands: sortedHands,
    currentTurnSeat: params.currentTurnSeat ?? (dealerTeam === 0 ? 0 : 1),
    finishOrder: params.finishOrder ?? [],
    completedTrickCount: params.completedTrickCount ?? 0,
    playedCards,
    trick: null,
    roundTributeSwaps: [],
    lastCardCountReports: [],
  };
}

export interface ControlledTributeStateParams {
  readonly mode: GuailuziMode;
  readonly pinnedHands: Readonly<Partial<Record<SeatIndex, readonly Card[]>>>;
  readonly finishOrder: readonly SeatIndex[];
  readonly dealerTeamBefore?: TeamId;
  readonly teamLevelsBefore?: TeamLevels;
  readonly preset?: RulePresetId;
  readonly options?: Partial<RuleOptions>;
  readonly seed?: number;
}

export function buildControlledTributeState(
  params: ControlledTributeStateParams,
): TributePhaseState {
  const config = MODE_CONFIGS[params.mode];
  const options = resolveRuleOptions(params.options, params.preset ?? 'traditional');
  const dealerTeamBefore = params.dealerTeamBefore ?? 0;
  const teamLevelsBefore: TeamLevels = params.teamLevelsBefore ?? [2, 2];
  const outcome = computeRoundOutcome({
    config,
    options,
    roundNumber: 1,
    finishOrder: params.finishOrder,
    dealerTeam: dealerTeamBefore,
    teamLevels: teamLevelsBefore,
  });
  if (outcome.isDraw) {
    throw new Error('Controlled tribute state requires a decisive round outcome');
  }

  const newDealerTeam = outcome.nextDealerTeam;
  const newTeamLevels = outcome.teamLevelsAfter;
  const newTrumpRank = newTeamLevels[newDealerTeam];
  const seats = getSeatsForMode(params.mode);
  const pinnedIds = new Set<string>();
  for (const seat of seats) {
    const pinned = params.pinnedHands[seat] ?? [];
    for (const card of pinned) {
      if (pinnedIds.has(card.id)) {
        throw new Error(`Duplicate pinned card id ${card.id}`);
      }
      pinnedIds.add(card.id);
    }
  }

  const remaining = createDeck(params.mode).filter((card) => !pinnedIds.has(card.id));
  let cursor = 0;
  const fullHands: (readonly Card[])[] = [];
  for (const seat of seats) {
    const pinned = params.pinnedHands[seat] ?? [];
    const needed = config.cardsPerPlayer - pinned.length;
    if (needed < 0) {
      throw new Error(`Seat ${seat} pinned hand exceeds 27 cards`);
    }
    const filler = remaining.slice(cursor, cursor + needed);
    cursor += needed;
    fullHands.push(sortHand([...pinned, ...filler], newTrumpRank, 'rank'));
  }

  const pendingRequirements: TributeRequirement[] = outcome.loserSeats.map((giverSeat) => {
    const giverHand = requireDefined(fullHands[giverSeat], `giverHand[${giverSeat}]`);
    const eligible = getEligibleTributeCards(
      giverHand,
      newTrumpRank,
      config.tributeExcludesJokers,
    );
    return {
      giverSeat,
      eligibleCardIds: eligible.map((card) => card.id),
    };
  });

  const firstPending = requireDefined(pendingRequirements[0], 'firstPending');

  return {
    phase: 'tribute',
    config,
    options,
    matchSeed: params.seed ?? 2001,
    roundSeed: (params.seed ?? 2001) + 1,
    roundNumber: 2,
    dealerTeam: newDealerTeam,
    teamLevels: newTeamLevels,
    trumpRank: newTrumpRank,
    hands: fullHands,
    currentTurnSeat: firstPending.giverSeat,
    finishOrder: [],
    completedTrickCount: 0,
    playedCards: [],
    roundTributeSwaps: [],
    lastCardCountReports: [],
    trick: null,
    tribute: {
      stage: 'collecting',
      firstFinisherSeat: outcome.firstFinisherSeat,
      recipientSeats: outcome.tributeRecipientSeats,
      pendingRequirements,
      submitted: [],
    },
    lastRoundOutcome: outcome,
    winnerTeam: null,
  };
}

export interface JiefengEvent {
  readonly roundNumber: number;
  readonly winningSeat: SeatIndex;
  readonly nextClockwiseSeat: SeatIndex | null;
  readonly nextTeammateSeat: SeatIndex | null;
  readonly actualLeadSeat: SeatIndex;
}

export interface TributeSubmissionEvent {
  readonly roundNumber: number;
  readonly giverSeat: SeatIndex;
  readonly card: Card;
  readonly giverHeldJoker: boolean;
}

export interface RunMatchParams {
  readonly mode: GuailuziMode;
  readonly seed: number;
  readonly preset?: RulePresetId;
  readonly options?: Partial<RuleOptions>;
  readonly dealerTeam?: TeamId;
  readonly team0Difficulty?: AiDifficulty;
  readonly team1Difficulty?: AiDifficulty;
  readonly maxRounds?: number;
  readonly maxStepsPerRound?: number;
  readonly auditLeakage?: boolean;
}

export interface FullMatchTrace {
  readonly finalState: GameState;
  readonly winnerTeam: TeamId;
  readonly totalRounds: number;
  readonly totalActions: number;
  readonly tributePhases: number;
  readonly returnTributeActions: number;
  readonly drawRounds: number;
  readonly upgradeRounds: number;
  readonly mustPlayTriggeredRounds: readonly number[];
  readonly maxTrumpPlayed: RegularRank;
  readonly maxTeamLevelObserved: RegularRank;
  readonly maxStepsInAnyRound: number;
  readonly jiefengEvents: readonly JiefengEvent[];
  readonly tributeSubmissions: readonly TributeSubmissionEvent[];
  readonly roundOutcomes: readonly RoundOutcome[];
  readonly actionLog: readonly GameAction[];
}

export function stepBotOnce(
  state: GameState,
  seed: number,
  stepIndex: number,
  team0Difficulty: AiDifficulty,
  team1Difficulty: AiDifficulty,
): { readonly action: GameAction; readonly nextState: GameState } {
  const actorSeat: SeatIndex = state.phase === 'round_over' ? 0 : requireDefined(state.currentTurnSeat, 'currentTurnSeat');
  const actorTeam = requireDefined(state.config.seatTeams[actorSeat], `seatTeams[${actorSeat}]`);
  const difficulty = actorTeam === 0 ? team0Difficulty : team1Difficulty;
  const view = toPlayerView(state, actorSeat);
  const action = decideBotAction(view, difficulty, computeActionSeed(seed, stepIndex, actorSeat));
  expect(action.type).not.toBe('ask_card_count');
  const nextState = expectOk(applyAction(state, action), `step ${stepIndex} action ${action.type}`);
  return { action, nextState };
}

export function runFullMatch(params: RunMatchParams): FullMatchTrace {
  const team0Difficulty = params.team0Difficulty ?? 'normal';
  const team1Difficulty = params.team1Difficulty ?? 'normal';
  const maxRounds = params.maxRounds ?? 40;
  const maxStepsPerRound = params.maxStepsPerRound ?? 1_200;
  const auditLeakage = params.auditLeakage ?? false;

  let state = createMatch({
    mode: params.mode,
    seed: params.seed,
    preset: params.preset ?? 'traditional',
    options: params.options,
    dealerTeam: params.dealerTeam ?? 0,
  });

  assertRoundStartHands(state, `seed=${params.seed} R1`);
  if (auditLeakage) {
    assertNoHiddenInfoLeakage(state, `seed=${params.seed} R1 init`);
  }

  let totalActions = 0;
  let stepsInCurrentRound = 0;
  let maxStepsInAnyRound = 0;
  let tributePhases = 0;
  let returnTributeActions = 0;
  let drawRounds = 0;
  let upgradeRounds = 0;
  let maxTrumpPlayed: RegularRank = state.trumpRank;
  let maxTeamLevelObserved: RegularRank =
    state.teamLevels[0] > state.teamLevels[1] ? state.teamLevels[0] : state.teamLevels[1];

  const mustPlayTriggeredRounds: number[] = [];
  const jiefengEvents: JiefengEvent[] = [];
  const tributeSubmissions: TributeSubmissionEvent[] = [];
  const roundOutcomes: RoundOutcome[] = [];
  const actionLog: GameAction[] = [];

  while (state.phase !== 'match_over') {
    if (state.roundNumber > maxRounds) {
      throw new Error(`Match exceeded maxRounds=${maxRounds} for seed=${params.seed}`);
    }
    if (stepsInCurrentRound > maxStepsPerRound) {
      throw new Error(
        `Round ${state.roundNumber} exceeded maxStepsPerRound=${maxStepsPerRound} for seed=${params.seed}`,
      );
    }

    if (state.phase === 'playing' && state.trumpRank > maxTrumpPlayed) {
      maxTrumpPlayed = state.trumpRank;
    }

    const prevState = state;
    const { action, nextState } = stepBotOnce(
      prevState,
      params.seed,
      totalActions,
      team0Difficulty,
      team1Difficulty,
    );

    actionLog.push(action);
    totalActions += 1;
    stepsInCurrentRound += 1;
    if (stepsInCurrentRound > maxStepsInAnyRound) {
      maxStepsInAnyRound = stepsInCurrentRound;
    }

    if (action.type === 'submit_tribute' && prevState.phase === 'tribute') {
      const giverHand = requireDefined(prevState.hands[action.seat], `giverHand[${action.seat}]`);
      const submittedCard = requireDefined(
        giverHand.find((card) => card.id === action.cardId),
        `submitted card ${action.cardId}`,
      );
      tributeSubmissions.push({
        roundNumber: prevState.roundNumber,
        giverSeat: action.seat,
        card: submittedCard,
        giverHeldJoker: giverHand.some((card) => card.kind === 'joker'),
      });
    }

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
      nextState.trick === null
    ) {
      const winSeat = prevState.trick.currentWinningSeat;
      const winnerHand = requireDefined(nextState.hands[winSeat], `winnerHand[${winSeat}]`);
      if (winnerHand.length === 0) {
        jiefengEvents.push({
          roundNumber: nextState.roundNumber,
          winningSeat: winSeat,
          nextClockwiseSeat: nextUnfinishedSeatClockwise(
            winSeat,
            nextState.hands,
            nextState.config.playerCount,
          ),
          nextTeammateSeat: nextUnfinishedTeammateClockwise(
            winSeat,
            nextState.hands,
            nextState.config.seatTeams,
            nextState.config.playerCount,
          ),
          actualLeadSeat: nextState.currentTurnSeat,
        });
      }
    }

    if (
      prevState.phase === 'playing' &&
      (nextState.phase === 'round_over' || nextState.phase === 'match_over')
    ) {
      const outcome = nextState.lastRoundOutcome;
      roundOutcomes.push(outcome);
      if (outcome.isDraw) {
        drawRounds += 1;
      } else if (outcome.levelDelta > 0) {
        upgradeRounds += 1;
      }
      if (outcome.mustPlayTargetLevelTriggered) {
        mustPlayTriggeredRounds.push(outcome.roundNumber);
      }
    }

    if (prevState.phase === 'round_over') {
      stepsInCurrentRound = 0;
      assertRoundStartHands(nextState, `seed=${params.seed} R${nextState.roundNumber}`);
    } else if (prevState.phase === 'return_tribute' && nextState.phase === 'playing') {
      assertRoundStartHands(nextState, `seed=${params.seed} R${nextState.roundNumber} post-tribute`);
    } else {
      assertCardConservation(nextState, `seed=${params.seed} step=${totalActions}`);
    }

    if (nextState.teamLevels[0] > maxTeamLevelObserved) {
      maxTeamLevelObserved = nextState.teamLevels[0];
    }
    if (nextState.teamLevels[1] > maxTeamLevelObserved) {
      maxTeamLevelObserved = nextState.teamLevels[1];
    }

    if (auditLeakage) {
      assertNoHiddenInfoLeakage(nextState, `seed=${params.seed} step=${totalActions}`);
    }

    state = nextState;
  }

  return {
    finalState: state,
    winnerTeam: state.winnerTeam,
    totalRounds: roundOutcomes.length,
    totalActions,
    tributePhases,
    returnTributeActions,
    drawRounds,
    upgradeRounds,
    mustPlayTriggeredRounds,
    maxTrumpPlayed,
    maxTeamLevelObserved,
    maxStepsInAnyRound,
    jiefengEvents,
    tributeSubmissions,
    roundOutcomes,
    actionLog,
  };
}

export interface SingleRoundTrace {
  readonly finalState: GameState;
  readonly actions: number;
  readonly jiefengEvents: readonly JiefengEvent[];
  readonly actionLog: readonly GameAction[];
  readonly sawGt10Count: number;
  readonly sawLe10Count: number;
}

export function runSingleRound(params: RunMatchParams): SingleRoundTrace {
  const team0Difficulty = params.team0Difficulty ?? 'normal';
  const team1Difficulty = params.team1Difficulty ?? 'normal';
  const maxSteps = params.maxStepsPerRound ?? 1_200;
  const auditLeakage = params.auditLeakage ?? false;

  let state = createMatch({
    mode: params.mode,
    seed: params.seed,
    preset: params.preset ?? 'traditional',
    options: params.options,
    dealerTeam: params.dealerTeam ?? 0,
  });

  assertRoundStartHands(state, `singleRound seed=${params.seed}`);
  let actions = 0;
  let sawGt10Count = 0;
  let sawLe10Count = 0;
  const jiefengEvents: JiefengEvent[] = [];
  const actionLog: GameAction[] = [];

  while (state.phase === 'playing') {
    if (actions > maxSteps) {
      throw new Error(`Single round exceeded maxSteps=${maxSteps} for seed=${params.seed}`);
    }
    if (auditLeakage) {
      const stats = assertNoHiddenInfoLeakage(
        state,
        `singleRound seed=${params.seed} step=${actions}`,
      );
      sawGt10Count += stats.sawGt10Count;
      sawLe10Count += stats.sawLe10Count;
    }
    const prevState = state;
    const { action, nextState } = stepBotOnce(
      prevState,
      params.seed,
      actions,
      team0Difficulty,
      team1Difficulty,
    );
    actionLog.push(action);
    actions += 1;

    if (
      prevState.trick !== null &&
      nextState.phase === 'playing' &&
      nextState.trick === null
    ) {
      const winSeat = prevState.trick.currentWinningSeat;
      const winnerHand = requireDefined(nextState.hands[winSeat], `winnerHand[${winSeat}]`);
      if (winnerHand.length === 0) {
        jiefengEvents.push({
          roundNumber: nextState.roundNumber,
          winningSeat: winSeat,
          nextClockwiseSeat: nextUnfinishedSeatClockwise(
            winSeat,
            nextState.hands,
            nextState.config.playerCount,
          ),
          nextTeammateSeat: nextUnfinishedTeammateClockwise(
            winSeat,
            nextState.hands,
            nextState.config.seatTeams,
            nextState.config.playerCount,
          ),
          actualLeadSeat: nextState.currentTurnSeat,
        });
      }
    }

    assertCardConservation(nextState, `singleRound seed=${params.seed} step=${actions}`);
    state = nextState;
  }

  if (auditLeakage) {
    assertNoHiddenInfoLeakage(state, `singleRound seed=${params.seed} end`);
  }

  return {
    finalState: state,
    actions,
    jiefengEvents,
    actionLog,
    sawGt10Count,
    sawLe10Count,
  };
}
