import { err, ok, type Result, type SeatIndex, type TeamId } from '../shared';
import { cardEffectiveRank, effectiveRankPower, sortHand } from './rank';
import type {
  ActionError,
  Card,
  CollectingTributeState,
  DecisiveRoundOutcome,
  GameState,
  ModeConfig,
  PendingReturnTribute,
  PlayingPhaseState,
  PublicCollectingTributeView,
  PublicReturningTributeView,
  PublicTributeSwap,
  PublicTributeView,
  RegularRank,
  ReturnTributePhaseState,
  ReturningTributeState,
  TributePhaseState,
  TributeRecord,
  TributeRequirement,
  TributeState,
  TributeSwap,
} from './types';

function isValidSeat(seat: unknown, playerCount: ModeConfig['playerCount']): boolean {
  return typeof seat === 'number' && Number.isInteger(seat) && seat >= 0 && seat < playerCount;
}

function normalizeSeat(seat: SeatIndex): SeatIndex {
  return seat === 0 ? 0 : seat;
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

function clockwiseDistanceFrom(
  seat: SeatIndex,
  origin: SeatIndex,
  playerCount: ModeConfig['playerCount'],
): number {
  return (seat - origin + playerCount) % playerCount;
}

export function selectTributeRecipients(
  finishOrder: readonly SeatIndex[],
  winningTeam: TeamId,
  seatTeams: readonly TeamId[],
  count: number,
): readonly SeatIndex[] {
  if (count <= 0) {
    return [];
  }
  return finishOrder
    .filter((seat) => seatTeams[seat] === winningTeam)
    .slice(0, count)
    .map(normalizeSeat);
}

export function getEligibleTributeCards(
  hand: readonly Card[],
  trumpRank: RegularRank,
  tributeExcludesJokers: boolean,
): readonly Card[] {
  const candidates = tributeExcludesJokers
    ? hand.filter((card) => card.kind === 'regular')
    : hand;

  if (candidates.length === 0) {
    return [];
  }

  let maxPower = -1;
  for (const card of candidates) {
    const power = effectiveRankPower(cardEffectiveRank(card), trumpRank);
    if (power > maxPower) {
      maxPower = power;
    }
  }

  const eligible = candidates.filter(
    (card) => effectiveRankPower(cardEffectiveRank(card), trumpRank) === maxPower,
  );
  return sortHand(eligible, trumpRank, 'rank');
}

export function computeTributePlan(
  submissions: readonly TributeRecord[],
  recipientSeats: readonly SeatIndex[],
  firstFinisherSeat: SeatIndex,
  trumpRank: RegularRank,
  playerCount: ModeConfig['playerCount'],
): readonly PendingReturnTribute[] {
  const normalizedOrigin = normalizeSeat(firstFinisherSeat);
  const sorted = [...submissions].sort((a, b) => {
    const powerDiff =
      effectiveRankPower(cardEffectiveRank(b.card), trumpRank) -
      effectiveRankPower(cardEffectiveRank(a.card), trumpRank);
    if (powerDiff !== 0) {
      return powerDiff;
    }
    return (
      clockwiseDistanceFrom(a.giverSeat, normalizedOrigin, playerCount) -
      clockwiseDistanceFrom(b.giverSeat, normalizedOrigin, playerCount)
    );
  });

  const pairCount = Math.min(sorted.length, recipientSeats.length);
  const plan: PendingReturnTribute[] = [];
  for (let i = 0; i < pairCount; i += 1) {
    const submission = sorted[i];
    const recipientSeat = recipientSeats[i];
    if (submission !== undefined && recipientSeat !== undefined) {
      plan.push({
        giverSeat: normalizeSeat(submission.giverSeat),
        recipientSeat: normalizeSeat(recipientSeat),
        tributeCard: submission.card,
      });
    }
  }

  return plan;
}

export function createCollectingTributeState(
  hands: readonly (readonly Card[])[],
  outcome: DecisiveRoundOutcome,
  config: ModeConfig,
  trumpRank: RegularRank,
): CollectingTributeState {
  const recipientSeats = selectTributeRecipients(
    outcome.finishOrder,
    outcome.winningTeam,
    config.seatTeams,
    outcome.loserSeats.length,
  );

  const pendingRequirements: TributeRequirement[] = outcome.loserSeats.map((rawGiverSeat) => {
    const giverSeat = normalizeSeat(rawGiverSeat);
    const giverHand = hands[giverSeat] ?? [];
    const eligibleCards = getEligibleTributeCards(
      giverHand,
      trumpRank,
      config.tributeExcludesJokers,
    );
    return {
      giverSeat,
      eligibleCardIds: eligibleCards.map((card) => card.id),
    };
  });

  return {
    stage: 'collecting',
    firstFinisherSeat: normalizeSeat(outcome.firstFinisherSeat),
    recipientSeats,
    pendingRequirements,
    submitted: [],
  };
}

export function applyTribute(
  state: GameState,
  seat: SeatIndex,
  cardId: string,
): Result<TributePhaseState | ReturnTributePhaseState, ActionError> {
  if (!isValidSeat(seat, state.config.playerCount)) {
    return err({ code: 'INVALID_SEAT', message: '无效的座位号' });
  }
  const normalizedSeat = normalizeSeat(seat);

  if (state.phase !== 'tribute') {
    return err({ code: 'INVALID_PHASE', message: '当前不是进贡阶段' });
  }

  const hasRequirement = state.tribute.pendingRequirements.some(
    (req) => req.giverSeat === normalizedSeat,
  );
  if (!hasRequirement) {
    const alreadySubmitted = state.tribute.submitted.some(
      (rec) => rec.giverSeat === normalizedSeat,
    );
    return err({
      code: 'NOT_YOUR_TURN',
      message: alreadySubmitted ? '该座位已完成进贡' : '该座位无需进贡',
    });
  }

  const giverHand = state.hands[normalizedSeat];
  if (giverHand === undefined) {
    return err({ code: 'INVALID_SEAT', message: '无效的座位号' });
  }

  const rawCardId: unknown = cardId;
  if (typeof rawCardId !== 'string') {
    return err({ code: 'CARDS_NOT_IN_HAND', message: '所选进贡牌不在手牌中' });
  }

  const cardIndex = giverHand.findIndex((card) => card.id === rawCardId);
  const chosenCard = giverHand[cardIndex];
  if (cardIndex === -1 || chosenCard === undefined) {
    return err({ code: 'CARDS_NOT_IN_HAND', message: '所选进贡牌不在手牌中' });
  }

  const eligibleCards = getEligibleTributeCards(
    giverHand,
    state.trumpRank,
    state.config.tributeExcludesJokers,
  );
  const isEligible = eligibleCards.some((card) => card.id === chosenCard.id);
  if (!isEligible) {
    const message =
      state.config.tributeExcludesJokers && chosenCard.kind === 'joker'
        ? '中怪路子贡将不贡怪，不能进贡大小怪'
        : '进贡必须选择手牌中符合规则的最大牌';
    return err({ code: 'INVALID_TRIBUTE_CARD', message });
  }

  const nextGiverHand = giverHand.filter((card) => card.id !== chosenCard.id);
  const nextHandsAfterRemoval = state.hands.map((hand, index) =>
    index === normalizedSeat ? nextGiverHand : hand,
  );
  const nextSubmitted: readonly TributeRecord[] = [
    ...state.tribute.submitted,
    { giverSeat: normalizedSeat, card: chosenCard },
  ];
  const nextPendingRequirements = state.tribute.pendingRequirements.filter(
    (req) => req.giverSeat !== normalizedSeat,
  );

  const nextPending = nextPendingRequirements[0];
  if (nextPending !== undefined) {
    const nextState: TributePhaseState = {
      ...state,
      hands: nextHandsAfterRemoval,
      currentTurnSeat: nextPending.giverSeat,
      tribute: {
        ...state.tribute,
        pendingRequirements: nextPendingRequirements,
        submitted: nextSubmitted,
      },
    };
    return ok(nextState);
  }

  const pairs = computeTributePlan(
    nextSubmitted,
    state.tribute.recipientSeats,
    state.tribute.firstFinisherSeat,
    state.trumpRank,
    state.config.playerCount,
  );
  const firstPair = pairs[0];
  if (firstPair === undefined || pairs.length !== state.tribute.recipientSeats.length) {
    return err({ code: 'INVALID_PHASE', message: '进贡配对状态异常' });
  }

  const tributeByRecipient = new Map<number, Card>();
  for (const pair of pairs) {
    tributeByRecipient.set(pair.recipientSeat, pair.tributeCard);
  }

  const nextHandsWithTributes = nextHandsAfterRemoval.map((hand, index) => {
    const receivedCard = tributeByRecipient.get(index);
    if (receivedCard === undefined) {
      return hand;
    }
    return sortHand([...hand, receivedCard], state.trumpRank, 'rank');
  });

  const returningTribute: ReturningTributeState = {
    stage: 'returning',
    firstFinisherSeat: state.tribute.firstFinisherSeat,
    recipientSeats: [...state.tribute.recipientSeats],
    highestTributeGiverSeat: firstPair.giverSeat,
    pendingReturns: pairs,
    completedSwaps: [],
  };

  const nextReturnState: ReturnTributePhaseState = {
    config: state.config,
    options: state.options,
    matchSeed: state.matchSeed,
    roundSeed: state.roundSeed,
    roundNumber: state.roundNumber,
    dealerTeam: state.dealerTeam,
    teamLevels: state.teamLevels,
    trumpRank: state.trumpRank,
    hands: nextHandsWithTributes,
    finishOrder: state.finishOrder,
    completedTrickCount: state.completedTrickCount,
    playedCards: state.playedCards,
    roundTributeSwaps: state.roundTributeSwaps,
    lastCardCountReports: state.lastCardCountReports,
    phase: 'return_tribute',
    currentTurnSeat: firstPair.recipientSeat,
    tribute: returningTribute,
    trick: null,
    lastRoundOutcome: state.lastRoundOutcome,
    winnerTeam: null,
  };

  return ok(nextReturnState);
}

export function applyReturnTribute(
  state: GameState,
  seat: SeatIndex,
  cardId: string,
): Result<ReturnTributePhaseState | PlayingPhaseState, ActionError> {
  if (!isValidSeat(seat, state.config.playerCount)) {
    return err({ code: 'INVALID_SEAT', message: '无效的座位号' });
  }
  const normalizedSeat = normalizeSeat(seat);

  if (state.phase !== 'return_tribute') {
    return err({ code: 'INVALID_PHASE', message: '当前不是还贡阶段' });
  }

  const pending = state.tribute.pendingReturns.find(
    (entry) => entry.recipientSeat === normalizedSeat,
  );
  if (pending === undefined) {
    const alreadyCompleted = state.tribute.completedSwaps.some(
      (swap) => swap.recipientSeat === normalizedSeat,
    );
    return err({
      code: 'NOT_YOUR_TURN',
      message: alreadyCompleted ? '该座位已完成还贡' : '该座位无需还贡',
    });
  }

  const recipientHand = state.hands[normalizedSeat];
  if (recipientHand === undefined) {
    return err({ code: 'INVALID_SEAT', message: '无效的座位号' });
  }

  const rawCardId: unknown = cardId;
  if (typeof rawCardId !== 'string') {
    return err({ code: 'INVALID_RETURN_CARD', message: '所选还贡牌无效或不在手牌中' });
  }

  const cardIndex = recipientHand.findIndex((card) => card.id === rawCardId);
  const returnCard = recipientHand[cardIndex];
  if (cardIndex === -1 || returnCard === undefined) {
    return err({ code: 'INVALID_RETURN_CARD', message: '所选还贡牌无效或不在手牌中' });
  }

  const nextHands = state.hands.map((hand, index) => {
    if (index === normalizedSeat) {
      return hand.filter((card) => card.id !== returnCard.id);
    }
    if (index === pending.giverSeat) {
      return sortHand([...hand, returnCard], state.trumpRank, 'rank');
    }
    return hand;
  });

  const newSwap: TributeSwap = {
    giverSeat: normalizeSeat(pending.giverSeat),
    recipientSeat: normalizeSeat(pending.recipientSeat),
    tributeCard: pending.tributeCard,
    returnCard,
  };

  const nextCompletedSwaps = [...state.tribute.completedSwaps, newSwap].sort(
    (a, b) =>
      state.tribute.recipientSeats.indexOf(a.recipientSeat) -
      state.tribute.recipientSeats.indexOf(b.recipientSeat),
  );

  const nextPendingReturns = state.tribute.pendingReturns.filter(
    (entry) => entry.recipientSeat !== normalizedSeat,
  );

  const nextPending = nextPendingReturns[0];
  if (nextPending !== undefined) {
    const nextState: ReturnTributePhaseState = {
      ...state,
      hands: nextHands,
      currentTurnSeat: nextPending.recipientSeat,
      tribute: {
        ...state.tribute,
        pendingReturns: nextPendingReturns,
        completedSwaps: nextCompletedSwaps,
      },
    };
    return ok(nextState);
  }

  const leadSeat: SeatIndex =
    state.options.tributeLeadMode === 'highest_tribute_giver'
      ? state.tribute.highestTributeGiverSeat
      : state.tribute.firstFinisherSeat;

  const nextPlayingState: PlayingPhaseState = {
    config: state.config,
    options: state.options,
    matchSeed: state.matchSeed,
    roundSeed: state.roundSeed,
    roundNumber: state.roundNumber,
    dealerTeam: state.dealerTeam,
    teamLevels: state.teamLevels,
    trumpRank: state.trumpRank,
    hands: nextHands,
    finishOrder: state.finishOrder,
    completedTrickCount: state.completedTrickCount,
    playedCards: state.playedCards,
    roundTributeSwaps: nextCompletedSwaps,
    lastCardCountReports: state.lastCardCountReports,
    phase: 'playing',
    currentTurnSeat: leadSeat,
    tribute: null,
    trick: null,
    lastRoundOutcome: state.lastRoundOutcome,
    winnerTeam: null,
  };

  return ok(nextPlayingState);
}

export function maskTributeSwap(swap: TributeSwap, viewerSeat: SeatIndex): PublicTributeSwap {
  const normalizedViewer = normalizeSeat(viewerSeat);
  const giverSeat = normalizeSeat(swap.giverSeat);
  const recipientSeat = normalizeSeat(swap.recipientSeat);
  return {
    giverSeat,
    recipientSeat,
    tributeCard: cloneCard(swap.tributeCard),
    returnCard:
      normalizedViewer === giverSeat || normalizedViewer === recipientSeat
        ? cloneCard(swap.returnCard)
        : null,
  };
}

export function toPublicTributeView(
  tribute: CollectingTributeState,
  viewerSeat: SeatIndex,
): PublicCollectingTributeView;
export function toPublicTributeView(
  tribute: ReturningTributeState,
  viewerSeat: SeatIndex,
): PublicReturningTributeView;
export function toPublicTributeView(
  tribute: TributeState,
  viewerSeat: SeatIndex,
): PublicTributeView;
export function toPublicTributeView(
  tribute: TributeState,
  viewerSeat: SeatIndex,
): PublicTributeView {
  const normalizedViewer = normalizeSeat(viewerSeat);
  if (tribute.stage === 'collecting') {
    const myReq = tribute.pendingRequirements.find((req) => req.giverSeat === normalizedViewer);
    return {
      stage: 'collecting',
      firstFinisherSeat: normalizeSeat(tribute.firstFinisherSeat),
      recipientSeats: tribute.recipientSeats.map(normalizeSeat),
      pendingGiverSeats: tribute.pendingRequirements.map((req) => normalizeSeat(req.giverSeat)),
      submitted: tribute.submitted.map((rec) => ({
        giverSeat: normalizeSeat(rec.giverSeat),
        card: cloneCard(rec.card),
      })),
      myRequirement:
        myReq === undefined
          ? null
          : {
              giverSeat: normalizeSeat(myReq.giverSeat),
              eligibleCardIds: [...myReq.eligibleCardIds],
            },
    };
  }

  const myPending = tribute.pendingReturns.find(
    (entry) => entry.recipientSeat === normalizedViewer,
  );
  return {
    stage: 'returning',
    firstFinisherSeat: normalizeSeat(tribute.firstFinisherSeat),
    recipientSeats: tribute.recipientSeats.map(normalizeSeat),
    highestTributeGiverSeat: normalizeSeat(tribute.highestTributeGiverSeat),
    pendingReturns: tribute.pendingReturns.map((entry) => ({
      giverSeat: normalizeSeat(entry.giverSeat),
      recipientSeat: normalizeSeat(entry.recipientSeat),
      tributeCard: cloneCard(entry.tributeCard),
    })),
    completedSwaps: tribute.completedSwaps.map((swap) => maskTributeSwap(swap, normalizedViewer)),
    myPendingReturn:
      myPending === undefined
        ? null
        : {
            giverSeat: normalizeSeat(myPending.giverSeat),
            recipientSeat: normalizeSeat(myPending.recipientSeat),
            tributeCard: cloneCard(myPending.tributeCard),
          },
  };
}
