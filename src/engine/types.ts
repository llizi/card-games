import type { SeatIndex, TeamId } from '../shared/types';

export type GuailuziMode = 'daguai' | 'zhongguai';
export type Suit = 'spades' | 'hearts' | 'clubs' | 'diamonds';
export type RegularRank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;
export type EffectiveRank = RegularRank | 'small_joker' | 'big_joker';
export type RoadLength = 1 | 2 | 3 | 5;
export type AiDifficulty = 'easy' | 'normal' | 'hard';
export type RulePresetId = 'traditional' | 'shanghai_tv';
export type HandSortMode = 'rank' | 'suit';

export interface RegularCard {
  readonly id: string;
  readonly kind: 'regular';
  readonly suit: Suit;
  readonly rank: RegularRank;
  readonly deckIndex: number;
}

export interface JokerCard {
  readonly id: string;
  readonly kind: 'joker';
  readonly joker: 'small' | 'big';
  readonly deckIndex: number;
}

export type Card = RegularCard | JokerCard;

export interface ModeConfig {
  readonly mode: GuailuziMode;
  readonly displayName: string;
  readonly playerCount: 6 | 4;
  readonly teamSize: 3 | 2;
  readonly deckCount: 3 | 2;
  readonly totalCards: 162 | 108;
  readonly cardsPerPlayer: 27;
  readonly seatTeams: readonly TeamId[];
  readonly tributeExcludesJokers: boolean;
}

export type UpgradeMode = 'traditional' | 'shanghai_tv';
export type TargetLevel = 14 | 5 | 'single_round';
export type WildcardRankMode = 'strongest' | 'weakest';
export type FlushTieBreakMode = 'lexicographic' | 'high_card';
export type JiefengMode = 'next_seat' | 'teammate';
export type TributeLeadMode = 'first_finisher' | 'highest_tribute_giver';
export type CardCountVisibility = 'strict_10' | 'always_visible';

export interface RuleOptions {
  readonly upgradeMode: UpgradeMode;
  readonly targetLevel: TargetLevel;
  readonly mustPlayTargetLevel: boolean;
  readonly wildcardRankMode: WildcardRankMode;
  readonly flushTieBreakMode: FlushTieBreakMode;
  readonly jiefengMode: JiefengMode;
  readonly tributeLeadMode: TributeLeadMode;
  readonly cardCountVisibility: CardCountVisibility;
}

export type EvalRuleOptions = Pick<RuleOptions, 'wildcardRankMode' | 'flushTieBreakMode'>;
export type CompareRuleOptions = Pick<RuleOptions, 'flushTieBreakMode'>;

export type ConfigErrorCode =
  | 'INVALID_CONFIG'
  | 'INVALID_MODE'
  | 'INVALID_SEED'
  | 'INVALID_DEALER_TEAM'
  | 'INVALID_PRESET'
  | 'INVALID_RULE_OPTION';

export interface ConfigError {
  readonly code: ConfigErrorCode;
  readonly field: string;
  readonly message: string;
}

export interface CreateMatchParams {
  readonly mode: GuailuziMode;
  readonly preset?: RulePresetId;
  readonly options?: Partial<RuleOptions>;
  readonly seed: number;
  readonly dealerTeam?: TeamId;
}

export interface ValidatedMatchConfig {
  readonly mode: GuailuziMode;
  readonly config: ModeConfig;
  readonly preset: RulePresetId;
  readonly options: RuleOptions;
  readonly seed: number;
  readonly dealerTeam: TeamId;
}

export type WildSubstitution =
  | {
      readonly cardId: string;
      readonly asKind: 'regular';
      readonly asRank: RegularRank;
      readonly asSuit?: Suit;
    }
  | {
      readonly cardId: string;
      readonly asKind: 'small_joker';
      readonly asRank: 'small_joker';
      readonly asSuit?: undefined;
    };

export type FiveCardCategory =
  | 'straight'
  | 'flush'
  | 'full_house'
  | 'four_plus_one'
  | 'straight_flush'
  | 'five_of_a_kind';

export type FiveCardTier = 1 | 2 | 3 | 4 | 5 | 6;

export interface SinglePlay {
  readonly road: 1;
  readonly cards: readonly [Card];
  readonly effectiveRank: EffectiveRank;
  readonly power: number;
  readonly substitutions: readonly [];
}

export interface PairPlay {
  readonly road: 2;
  readonly cards: readonly Card[];
  readonly effectiveRank: EffectiveRank;
  readonly power: number;
  readonly substitutions: readonly WildSubstitution[];
}

export interface TriplePlay {
  readonly road: 3;
  readonly cards: readonly Card[];
  readonly effectiveRank: EffectiveRank;
  readonly power: number;
  readonly substitutions: readonly WildSubstitution[];
}

export interface FiveCardPlay {
  readonly road: 5;
  readonly category: FiveCardCategory;
  readonly categoryTier: FiveCardTier;
  readonly compareKey: readonly number[];
  readonly cards: readonly Card[];
  readonly substitutions: readonly WildSubstitution[];
}

export type EvaluatedPlay = SinglePlay | PairPlay | TriplePlay | FiveCardPlay;

export type PlayEvalErrorCode = 'INVALID_CARD_COUNT' | 'INVALID_PATTERN' | 'DUPLICATE_CARD_ID';

export type ActionErrorCode =
  | 'INVALID_PHASE'
  | 'NOT_YOUR_TURN'
  | 'CARDS_NOT_IN_HAND'
  | 'INVALID_CARD_COUNT'
  | 'INVALID_PATTERN'
  | 'ROAD_MISMATCH'
  | 'PLAY_TOO_WEAK'
  | 'CANNOT_PASS_ON_LEAD'
  | 'INVALID_TRIBUTE_CARD'
  | 'INVALID_RETURN_CARD'
  | 'INVALID_SEAT';

export interface ActionError {
  readonly code: ActionErrorCode;
  readonly message: string;
}

export type TrickPlayRecord =
  | {
      readonly seat: SeatIndex;
      readonly kind: 'play';
      readonly play: EvaluatedPlay;
    }
  | {
      readonly seat: SeatIndex;
      readonly kind: 'pass';
    };

export interface TrickState {
  readonly trickIndex: number;
  readonly leadSeat: SeatIndex;
  readonly road: RoadLength;
  readonly currentWinningPlay: EvaluatedPlay;
  readonly currentWinningSeat: SeatIndex;
  readonly passedSeats: readonly SeatIndex[];
  readonly plays: readonly TrickPlayRecord[];
}

export interface TributeRequirement {
  readonly giverSeat: SeatIndex;
  readonly eligibleCardIds: readonly string[];
}

export interface TributeRecord {
  readonly giverSeat: SeatIndex;
  readonly card: Card;
}

export interface PendingReturnTribute {
  readonly giverSeat: SeatIndex;
  readonly recipientSeat: SeatIndex;
  readonly tributeCard: Card;
}

export interface TributeSwap {
  readonly giverSeat: SeatIndex;
  readonly recipientSeat: SeatIndex;
  readonly tributeCard: Card;
  readonly returnCard: Card;
}

export interface CollectingTributeState {
  readonly stage: 'collecting';
  readonly firstFinisherSeat: SeatIndex;
  readonly recipientSeats: readonly SeatIndex[];
  readonly pendingRequirements: readonly TributeRequirement[];
  readonly submitted: readonly TributeRecord[];
}

export interface ReturningTributeState {
  readonly stage: 'returning';
  readonly firstFinisherSeat: SeatIndex;
  readonly recipientSeats: readonly SeatIndex[];
  readonly highestTributeGiverSeat: SeatIndex;
  readonly pendingReturns: readonly PendingReturnTribute[];
  readonly completedSwaps: readonly TributeSwap[];
}

export type TributeState = CollectingTributeState | ReturningTributeState;

export interface CardCountReport {
  readonly askerSeat: SeatIndex;
  readonly targetSeat: SeatIndex;
  readonly reportedCount: number | null;
  readonly isTenOrLess: boolean;
}

interface RoundOutcomeBase {
  readonly roundNumber: number;
  readonly finishOrder: readonly SeatIndex[];
  readonly firstFinisherSeat: SeatIndex;
  readonly loserSeats: readonly SeatIndex[];
  readonly loserCount: number;
  readonly dealerTeamBefore: TeamId;
  readonly nextDealerTeam: TeamId;
  readonly teamLevelsBefore: readonly [RegularRank, RegularRank];
  readonly teamLevelsAfter: readonly [RegularRank, RegularRank];
  readonly levelDelta: number;
  readonly tributeCount: number;
  readonly tributeRecipientSeats: readonly SeatIndex[];
  readonly mustPlayTargetLevelTriggered: boolean;
}

export type DrawRoundOutcome = RoundOutcomeBase & {
  readonly isDraw: true;
  readonly winningTeam: null;
  readonly levelDelta: 0;
  readonly tributeCount: 0;
  readonly tributeRecipientSeats: readonly [];
  readonly mustPlayTargetLevelTriggered: false;
  readonly matchWinner: null;
};

export type DecisiveRoundOutcome = RoundOutcomeBase & {
  readonly isDraw: false;
  readonly winningTeam: TeamId;
  readonly matchWinner: TeamId | null;
};

export type RoundOutcome = DrawRoundOutcome | DecisiveRoundOutcome;

export type GamePhase = 'tribute' | 'return_tribute' | 'playing' | 'round_over' | 'match_over';

export type GameAction =
  | {
      readonly type: 'play';
      readonly seat: SeatIndex;
      readonly cardIds: readonly string[];
    }
  | {
      readonly type: 'pass';
      readonly seat: SeatIndex;
    }
  | {
      readonly type: 'submit_tribute';
      readonly seat: SeatIndex;
      readonly cardId: string;
    }
  | {
      readonly type: 'submit_return_tribute';
      readonly seat: SeatIndex;
      readonly cardId: string;
    }
  | {
      readonly type: 'ask_card_count';
      readonly seat: SeatIndex;
      readonly targetSeat?: SeatIndex;
    }
  | {
      readonly type: 'start_next_round';
      readonly seed?: number;
    };

interface GameStateBase {
  readonly config: ModeConfig;
  readonly options: RuleOptions;
  readonly matchSeed: number;
  readonly roundSeed: number;
  readonly roundNumber: number;
  readonly dealerTeam: TeamId;
  readonly teamLevels: readonly [RegularRank, RegularRank];
  readonly trumpRank: RegularRank;
  readonly hands: readonly (readonly Card[])[];
  readonly finishOrder: readonly SeatIndex[];
  readonly completedTrickCount: number;
  readonly playedCards: readonly Card[];
  readonly roundTributeSwaps: readonly TributeSwap[];
  readonly lastCardCountReports: readonly CardCountReport[];
}

export type TributePhaseState = GameStateBase & {
  readonly phase: 'tribute';
  readonly currentTurnSeat: SeatIndex;
  readonly tribute: CollectingTributeState;
  readonly trick: null;
  readonly lastRoundOutcome: DecisiveRoundOutcome;
  readonly winnerTeam: null;
};

export type ReturnTributePhaseState = GameStateBase & {
  readonly phase: 'return_tribute';
  readonly currentTurnSeat: SeatIndex;
  readonly tribute: ReturningTributeState;
  readonly trick: null;
  readonly lastRoundOutcome: DecisiveRoundOutcome;
  readonly winnerTeam: null;
};

export type PlayingPhaseState = GameStateBase & {
  readonly phase: 'playing';
  readonly currentTurnSeat: SeatIndex;
  readonly tribute: null;
  readonly trick: TrickState | null;
  readonly lastRoundOutcome: RoundOutcome | null;
  readonly winnerTeam: null;
};

export type RoundOverPhaseState = GameStateBase & {
  readonly phase: 'round_over';
  readonly currentTurnSeat: null;
  readonly tribute: null;
  readonly trick: null;
  readonly lastRoundOutcome: RoundOutcome;
  readonly winnerTeam: null;
};

export type MatchOverPhaseState = GameStateBase & {
  readonly phase: 'match_over';
  readonly currentTurnSeat: null;
  readonly tribute: null;
  readonly trick: null;
  readonly lastRoundOutcome: DecisiveRoundOutcome;
  readonly winnerTeam: TeamId;
};

export type GameState =
  | TributePhaseState
  | ReturnTributePhaseState
  | PlayingPhaseState
  | RoundOverPhaseState
  | MatchOverPhaseState;

export interface SeatPublicInfo {
  readonly seat: SeatIndex;
  readonly team: TeamId;
  readonly isSelf: boolean;
  readonly isCurrentTurn: boolean;
  readonly isFinished: boolean;
  readonly finishRank: number | null;
  readonly visibleCardCount: number | null;
  readonly hasPassedCurrentTrick: boolean;
  readonly lastActionInTrick: TrickPlayRecord | null;
}

export interface PublicTributeSwap {
  readonly giverSeat: SeatIndex;
  readonly recipientSeat: SeatIndex;
  readonly tributeCard: Card;
  readonly returnCard: Card | null;
}

export interface PublicCollectingTributeView {
  readonly stage: 'collecting';
  readonly firstFinisherSeat: SeatIndex;
  readonly recipientSeats: readonly SeatIndex[];
  readonly pendingGiverSeats: readonly SeatIndex[];
  readonly submitted: readonly TributeRecord[];
  readonly myRequirement: TributeRequirement | null;
}

export interface PublicReturningTributeView {
  readonly stage: 'returning';
  readonly firstFinisherSeat: SeatIndex;
  readonly recipientSeats: readonly SeatIndex[];
  readonly highestTributeGiverSeat: SeatIndex;
  readonly pendingReturns: readonly PendingReturnTribute[];
  readonly completedSwaps: readonly PublicTributeSwap[];
  readonly myPendingReturn: PendingReturnTribute | null;
}

export type PublicTributeView = PublicCollectingTributeView | PublicReturningTributeView;

interface PlayerViewBase {
  readonly viewerSeat: SeatIndex;
  readonly viewerTeam: TeamId;
  readonly config: ModeConfig;
  readonly options: RuleOptions;
  readonly roundNumber: number;
  readonly dealerTeam: TeamId;
  readonly teamLevels: readonly [RegularRank, RegularRank];
  readonly trumpRank: RegularRank;
  readonly hand: readonly Card[];
  readonly seats: readonly SeatPublicInfo[];
  readonly finishOrder: readonly SeatIndex[];
  readonly completedTrickCount: number;
  readonly playedCards: readonly Card[];
  readonly roundTributeSwaps: readonly PublicTributeSwap[];
  readonly lastCardCountReports: readonly CardCountReport[];
}

export type TributePlayerView = PlayerViewBase & {
  readonly phase: 'tribute';
  readonly currentTurnSeat: SeatIndex;
  readonly tribute: PublicCollectingTributeView;
  readonly trick: null;
  readonly lastRoundOutcome: DecisiveRoundOutcome;
  readonly winnerTeam: null;
};

export type ReturnTributePlayerView = PlayerViewBase & {
  readonly phase: 'return_tribute';
  readonly currentTurnSeat: SeatIndex;
  readonly tribute: PublicReturningTributeView;
  readonly trick: null;
  readonly lastRoundOutcome: DecisiveRoundOutcome;
  readonly winnerTeam: null;
};

export type PlayingPlayerView = PlayerViewBase & {
  readonly phase: 'playing';
  readonly currentTurnSeat: SeatIndex;
  readonly tribute: null;
  readonly trick: TrickState | null;
  readonly lastRoundOutcome: RoundOutcome | null;
  readonly winnerTeam: null;
};

export type RoundOverPlayerView = PlayerViewBase & {
  readonly phase: 'round_over';
  readonly currentTurnSeat: null;
  readonly tribute: null;
  readonly trick: null;
  readonly lastRoundOutcome: RoundOutcome;
  readonly winnerTeam: null;
};

export type MatchOverPlayerView = PlayerViewBase & {
  readonly phase: 'match_over';
  readonly currentTurnSeat: null;
  readonly tribute: null;
  readonly trick: null;
  readonly lastRoundOutcome: DecisiveRoundOutcome;
  readonly winnerTeam: TeamId;
};

export type PlayerView =
  | TributePlayerView
  | ReturnTributePlayerView
  | PlayingPlayerView
  | RoundOverPlayerView
  | MatchOverPlayerView;
