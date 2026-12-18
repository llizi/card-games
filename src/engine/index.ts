export type { Err, Ok, Result, SeatIndex, TeamId } from '../shared';

export type {
  ActionError,
  ActionErrorCode,
  AiDifficulty,
  Card,
  CardCountReport,
  CardCountVisibility,
  CollectingTributeState,
  CompareRuleOptions,
  ConfigError,
  ConfigErrorCode,
  CreateMatchParams,
  DecisiveRoundOutcome,
  DrawRoundOutcome,
  EffectiveRank,
  EvalRuleOptions,
  EvaluatedPlay,
  FiveCardCategory,
  FiveCardPlay,
  FiveCardTier,
  FlushTieBreakMode,
  GameAction,
  GamePhase,
  GameState,
  GuailuziMode,
  HandSortMode,
  JiefengMode,
  JokerCard,
  MatchOverPhaseState,
  MatchOverPlayerView,
  ModeConfig,
  PairPlay,
  PendingReturnTribute,
  PlayEvalErrorCode,
  PlayerView,
  PlayingPhaseState,
  PlayingPlayerView,
  PublicCollectingTributeView,
  PublicReturningTributeView,
  PublicTributeSwap,
  PublicTributeView,
  RegularCard,
  RegularRank,
  ReturnTributePhaseState,
  ReturnTributePlayerView,
  ReturningTributeState,
  RoadLength,
  RoundOutcome,
  RoundOverPhaseState,
  RoundOverPlayerView,
  RuleOptions,
  RulePresetId,
  SeatPublicInfo,
  SinglePlay,
  Suit,
  TargetLevel,
  TributeLeadMode,
  TributePhaseState,
  TributePlayerView,
  TributeRecord,
  TributeRequirement,
  TributeState,
  TributeSwap,
  TrickPlayRecord,
  TrickState,
  TriplePlay,
  UpgradeMode,
  ValidatedMatchConfig,
  WildSubstitution,
  WildcardRankMode,
} from './types';

export {
  DAGUAI_CONFIG,
  DEFAULT_RULE_OPTIONS,
  MODE_CONFIGS,
  RULE_PRESETS,
  ZHONGGUAI_CONFIG,
  resolveRuleOptions,
  validateMatchConfig,
} from './variants';

export { REGULAR_RANKS, SUITS, createDeck, dealHands } from './deck';

export {
  cardEffectiveRank,
  compareEffectiveRanks,
  effectiveRankPower,
  formatRankLabel,
  naturalRank,
  nextLevelRank,
  sortHand,
} from './rank';

export { canBeat, comparePlays, evaluateAllInterpretations, evaluatePlay } from './evaluator';

export { enumerateLeadPlays, findBeatingPlays, getHintPlays } from './legalPlays';

export type {
  AdvanceTeamLevelsResult,
  CheckMatchVictoryParams,
  ComputeRoundOutcomeParams,
  ScoringRuleOptions,
  TeamLevels,
} from './scoring';

export {
  advanceTeamLevels,
  checkMatchVictory,
  computeRoundOutcome,
  findCompletedTeam,
} from './scoring';

export {
  applyReturnTribute,
  applyTribute,
  computeTributePlan,
  getEligibleTributeCards,
} from './tribute';

export { applyAction, createMatch, toPlayerView } from './machine';
