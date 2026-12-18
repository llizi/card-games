import { useEffect, useMemo, useRef, useState } from 'react';
import { decideBotAction } from '../../ai';
import {
  applyAction,
  createMatch,
  getHintPlays,
  sortHand,
  toPlayerView,
  type AiDifficulty,
  type Card,
  type CardCountVisibility,
  type EvaluatedPlay,
  type FlushTieBreakMode,
  type GameState,
  type GuailuziMode,
  type HandSortMode,
  type JiefengMode,
  type PlayerView,
  type RulePresetId,
  type SeatIndex,
  type TargetLevel,
  type TributeLeadMode,
  type UpgradeMode,
  type WildcardRankMode,
} from '../../engine';
import { createPrng } from '../../shared';
import { evaluateSelectionPreview, type SelectionPreview } from '../utils/formatters';
import {
  applyPresetToSettings,
  detectActivePreset,
  extractRuleOptions,
  getBotDelayMs,
  loadLobbySettings,
  parseSeedInput,
  saveLobbySettings,
  type GameSpeed,
  type LobbySettings,
} from '../utils/storage';

export function canSeatSubmitTribute(state: GameState, seat: SeatIndex): boolean {
  return (
    state.phase === 'tribute' &&
    state.tribute.pendingRequirements.some((req) => req.giverSeat === seat)
  );
}

export function canSeatSubmitReturnTribute(state: GameState, seat: SeatIndex): boolean {
  return (
    state.phase === 'return_tribute' &&
    state.tribute.pendingReturns.some((entry) => entry.recipientSeat === seat)
  );
}

export function getNextBotSeatToAct(state: GameState): SeatIndex | null {
  switch (state.phase) {
    case 'playing':
      return state.currentTurnSeat !== 0 ? state.currentTurnSeat : null;
    case 'tribute': {
      if (canSeatSubmitTribute(state, 0)) {
        return null;
      }
      return state.tribute.pendingRequirements.find((req) => req.giverSeat !== 0)?.giverSeat ?? null;
    }
    case 'return_tribute': {
      if (canSeatSubmitReturnTribute(state, 0)) {
        return null;
      }
      return (
        state.tribute.pendingReturns.find((entry) => entry.recipientSeat !== 0)?.recipientSeat ??
        null
      );
    }
    case 'round_over':
    case 'match_over':
      return null;
  }
}

function deriveBotStepSeed(roundSeed: number, step: number, botSeat: SeatIndex): number {
  const base = createPrng(roundSeed).nextInt(0x100000000);
  return (base ^ Math.imul(step, 0x9e3779b9) ^ Math.imul(botSeat + 1, 0x85ebca6b)) >>> 0;
}

export interface GameController {
  readonly lobbySettings: LobbySettings;
  readonly activePreset: RulePresetId | null;
  readonly playerView: PlayerView | null;
  readonly sortedHand: readonly Card[];
  readonly sortBy: HandSortMode;
  readonly selectedCardIds: readonly string[];
  readonly selectionPreview: SelectionPreview | null;
  readonly hintPlays: readonly EvaluatedPlay[];
  readonly actionError: string | null;
  readonly isRulesOpen: boolean;
  readonly selectMode: (mode: GuailuziMode) => void;
  readonly applyPreset: (preset: RulePresetId) => void;
  readonly setTargetLevel: (targetLevel: TargetLevel) => void;
  readonly setUpgradeMode: (upgradeMode: UpgradeMode) => void;
  readonly setWildcardRankMode: (wildcardRankMode: WildcardRankMode) => void;
  readonly setFlushTieBreakMode: (flushTieBreakMode: FlushTieBreakMode) => void;
  readonly setJiefengMode: (jiefengMode: JiefengMode) => void;
  readonly setTributeLeadMode: (tributeLeadMode: TributeLeadMode) => void;
  readonly setCardCountVisibility: (cardCountVisibility: CardCountVisibility) => void;
  readonly setDifficulty: (difficulty: AiDifficulty) => void;
  readonly setSpeed: (speed: GameSpeed) => void;
  readonly setSeedInput: (seedInput: string) => void;
  readonly startGame: () => void;
  readonly restartMatch: () => void;
  readonly backToLobby: () => void;
  readonly startNextRound: () => void;
  readonly toggleCard: (cardId: string) => void;
  readonly clearSelection: () => void;
  readonly toggleSort: () => void;
  readonly applyHint: () => void;
  readonly playSelected: () => void;
  readonly passTurn: () => void;
  readonly submitTribute: () => void;
  readonly submitReturnTribute: () => void;
  readonly askCardCount: () => void;
  readonly openRules: () => void;
  readonly closeRules: () => void;
}

export function useGameController(): GameController {
  const [lobbySettings, setLobbySettings] = useState<LobbySettings>(loadLobbySettings);
  const [matchState, setMatchState] = useState<GameState | null>(null);
  const [selectedCardIds, setSelectedCardIds] = useState<readonly string[]>([]);
  const [sortBy, setSortBy] = useState<HandSortMode>('rank');
  const [hintIndex, setHintIndex] = useState<number>(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isRulesOpen, setIsRulesOpen] = useState<boolean>(false);

  const lobbySettingsRef = useRef<LobbySettings | null>(null);
  const matchStateRef = useRef<GameState | null>(null);
  const selectedCardIdsRef = useRef<readonly string[]>([]);
  const sessionIdRef = useRef<number>(0);
  const stepCounterRef = useRef<number>(0);
  const botTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearPendingTimer = (): void => {
    if (botTimerRef.current !== null) {
      clearTimeout(botTimerRef.current);
      botTimerRef.current = null;
    }
  };

  const updateLobbySettings = (updater: (prev: LobbySettings) => LobbySettings): void => {
    const current = lobbySettingsRef.current ?? lobbySettings;
    const next = updater(current);
    lobbySettingsRef.current = next;
    saveLobbySettings(next);
    setLobbySettings(next);
  };

  const createFreshMatch = (settings: LobbySettings): GameState => {
    const seed = parseSeedInput(settings.seedInput);
    return createMatch({
      mode: settings.mode,
      options: extractRuleOptions(settings),
      seed,
      dealerTeam: 0,
    });
  };

  const playerView = useMemo((): PlayerView | null => {
    if (matchState === null) {
      return null;
    }
    return toPlayerView(matchState, 0);
  }, [matchState]);

  const sortedHand = useMemo((): readonly Card[] => {
    if (playerView === null) {
      return [];
    }
    return sortHand(playerView.hand, playerView.trumpRank, sortBy);
  }, [playerView, sortBy]);

  const effectiveSelectedIds = useMemo((): readonly string[] => {
    if (playerView === null || selectedCardIds.length === 0) {
      return [];
    }
    const handIds = new Set(playerView.hand.map((card) => card.id));
    return selectedCardIds.filter((id) => handIds.has(id));
  }, [playerView, selectedCardIds]);

  const selectionPreview = useMemo((): SelectionPreview | null => {
    if (playerView === null) {
      return null;
    }
    return evaluateSelectionPreview(playerView, effectiveSelectedIds);
  }, [playerView, effectiveSelectedIds]);

  const hintPlays = useMemo((): readonly EvaluatedPlay[] => {
    if (
      playerView === null ||
      playerView.phase !== 'playing' ||
      playerView.currentTurnSeat !== 0 ||
      playerView.hand.length === 0
    ) {
      return [];
    }
    return getHintPlays(
      playerView.hand,
      playerView.trick?.currentWinningPlay ?? null,
      playerView.trumpRank,
      playerView.options,
    );
  }, [playerView]);

  const activePreset = useMemo(() => detectActivePreset(lobbySettings), [lobbySettings]);

  useEffect(() => {
    if (matchState === null) {
      return undefined;
    }

    const botSeat = getNextBotSeatToAct(matchState);
    if (botSeat === null) {
      return undefined;
    }

    const expectedSessionId = sessionIdRef.current;
    const delayMs = getBotDelayMs(lobbySettings.speed);
    const difficulty = lobbySettings.difficulty;

    const timerId = setTimeout(() => {
      botTimerRef.current = null;
      if (sessionIdRef.current !== expectedSessionId) {
        return;
      }

      const current = matchStateRef.current;
      if (current === null) {
        return;
      }

      const activeBot = getNextBotSeatToAct(current);
      if (activeBot !== botSeat) {
        return;
      }

      const botView = toPlayerView(current, botSeat);
      stepCounterRef.current += 1;
      const botSeed = deriveBotStepSeed(current.roundSeed, stepCounterRef.current, botSeat);
      const botAction = decideBotAction(botView, difficulty, botSeed);
      const result = applyAction(current, botAction);

      if (!result.ok) {
        return;
      }

      const nextState = result.value;
      matchStateRef.current = nextState;
      setMatchState(nextState);

      if (nextState.phase !== current.phase || nextState.roundNumber !== current.roundNumber) {
        selectedCardIdsRef.current = [];
        setSelectedCardIds([]);
        setHintIndex(0);
        setActionError(null);
      } else if (nextState.phase === 'playing' && nextState.currentTurnSeat === 0) {
        setHintIndex(0);
      }
    }, delayMs);

    botTimerRef.current = timerId;

    return () => {
      clearTimeout(timerId);
      if (botTimerRef.current === timerId) {
        botTimerRef.current = null;
      }
    };
  }, [matchState, lobbySettings.speed, lobbySettings.difficulty]);

  const selectMode = (mode: GuailuziMode): void => {
    updateLobbySettings((prev) => ({ ...prev, mode }));
  };

  const applyPreset = (preset: RulePresetId): void => {
    updateLobbySettings((prev) => applyPresetToSettings(prev, preset));
  };

  const setTargetLevel = (targetLevel: TargetLevel): void => {
    updateLobbySettings((prev) => ({ ...prev, targetLevel }));
  };

  const setUpgradeMode = (upgradeMode: UpgradeMode): void => {
    updateLobbySettings((prev) => ({ ...prev, upgradeMode }));
  };

  const setWildcardRankMode = (wildcardRankMode: WildcardRankMode): void => {
    updateLobbySettings((prev) => ({ ...prev, wildcardRankMode }));
  };

  const setFlushTieBreakMode = (flushTieBreakMode: FlushTieBreakMode): void => {
    updateLobbySettings((prev) => ({ ...prev, flushTieBreakMode }));
  };

  const setJiefengMode = (jiefengMode: JiefengMode): void => {
    updateLobbySettings((prev) => ({ ...prev, jiefengMode }));
  };

  const setTributeLeadMode = (tributeLeadMode: TributeLeadMode): void => {
    updateLobbySettings((prev) => ({ ...prev, tributeLeadMode }));
  };

  const setCardCountVisibility = (cardCountVisibility: CardCountVisibility): void => {
    updateLobbySettings((prev) => ({ ...prev, cardCountVisibility }));
  };

  const setDifficulty = (difficulty: AiDifficulty): void => {
    updateLobbySettings((prev) => ({ ...prev, difficulty }));
  };

  const setSpeed = (speed: GameSpeed): void => {
    updateLobbySettings((prev) => ({ ...prev, speed }));
  };

  const setSeedInput = (seedInput: string): void => {
    updateLobbySettings((prev) => ({ ...prev, seedInput }));
  };

  const startGame = (): void => {
    if (matchStateRef.current !== null) {
      return;
    }
    clearPendingTimer();
    sessionIdRef.current += 1;
    stepCounterRef.current = 0;

    const settings = lobbySettingsRef.current ?? lobbySettings;
    saveLobbySettings(settings);
    const initialMatch = createFreshMatch(settings);

    matchStateRef.current = initialMatch;
    selectedCardIdsRef.current = [];
    setMatchState(initialMatch);
    setSelectedCardIds([]);
    setSortBy('rank');
    setHintIndex(0);
    setActionError(null);
    setIsRulesOpen(false);
  };

  const restartMatch = (): void => {
    clearPendingTimer();
    sessionIdRef.current += 1;
    stepCounterRef.current = 0;

    const settings = lobbySettingsRef.current ?? lobbySettings;
    const freshMatch = createFreshMatch(settings);

    matchStateRef.current = freshMatch;
    selectedCardIdsRef.current = [];
    setMatchState(freshMatch);
    setSelectedCardIds([]);
    setSortBy('rank');
    setHintIndex(0);
    setActionError(null);
    setIsRulesOpen(false);
  };

  const backToLobby = (): void => {
    clearPendingTimer();
    sessionIdRef.current += 1;
    stepCounterRef.current = 0;

    matchStateRef.current = null;
    selectedCardIdsRef.current = [];
    setMatchState(null);
    setSelectedCardIds([]);
    setHintIndex(0);
    setActionError(null);
    setIsRulesOpen(false);
  };

  const startNextRound = (): void => {
    const current = matchStateRef.current;
    if (current === null || current.phase !== 'round_over') {
      return;
    }

    const result = applyAction(current, { type: 'start_next_round' });
    if (!result.ok) {
      setActionError(result.error.message);
      return;
    }

    clearPendingTimer();
    sessionIdRef.current += 1;
    matchStateRef.current = result.value;
    selectedCardIdsRef.current = [];
    setMatchState(result.value);
    setSelectedCardIds([]);
    setHintIndex(0);
    setActionError(null);
  };

  const toggleCard = (cardId: string): void => {
    const current = matchStateRef.current;
    if (current === null) {
      return;
    }
    const handIds = new Set((current.hands[0] ?? []).map((card) => card.id));
    if (!handIds.has(cardId)) {
      return;
    }

    if (current.phase === 'tribute' || current.phase === 'return_tribute') {
      if (!canSeatSubmitTribute(current, 0) && !canSeatSubmitReturnTribute(current, 0)) {
        return;
      }
      const prev = selectedCardIdsRef.current.filter((id) => handIds.has(id));
      const next = prev.length === 1 && prev[0] === cardId ? [] : [cardId];
      selectedCardIdsRef.current = next;
      setSelectedCardIds(next);
      setActionError(null);
      return;
    }

    if (current.phase === 'playing') {
      const prev = selectedCardIdsRef.current.filter((id) => handIds.has(id));
      const next = prev.includes(cardId)
        ? prev.filter((id) => id !== cardId)
        : [...prev, cardId];
      selectedCardIdsRef.current = next;
      setSelectedCardIds(next);
      setHintIndex(0);
      setActionError(null);
    }
  };

  const clearSelection = (): void => {
    selectedCardIdsRef.current = [];
    setSelectedCardIds([]);
    setHintIndex(0);
    setActionError(null);
  };

  const toggleSort = (): void => {
    setSortBy((prev) => (prev === 'rank' ? 'suit' : 'rank'));
  };

  const applyHint = (): void => {
    const current = matchStateRef.current;
    if (current === null || current.phase !== 'playing' || current.currentTurnSeat !== 0) {
      return;
    }
    if (hintPlays.length === 0) {
      selectedCardIdsRef.current = [];
      setSelectedCardIds([]);
      return;
    }
    const chosen = hintPlays[hintIndex % hintPlays.length];
    if (chosen === undefined) {
      return;
    }
    const nextIds = chosen.cards.map((card) => card.id);
    selectedCardIdsRef.current = nextIds;
    setSelectedCardIds(nextIds);
    setHintIndex((prev) => (prev + 1) % hintPlays.length);
    setActionError(null);
  };

  const playSelected = (): void => {
    const current = matchStateRef.current;
    if (current === null || current.phase !== 'playing' || current.currentTurnSeat !== 0) {
      return;
    }
    const handIds = new Set((current.hands[0] ?? []).map((card) => card.id));
    const currentSelected = selectedCardIdsRef.current.filter((id) => handIds.has(id));
    if (currentSelected.length === 0) {
      setActionError('请先选择要出的牌');
      return;
    }

    const result = applyAction(current, {
      type: 'play',
      seat: 0,
      cardIds: currentSelected,
    });

    if (!result.ok) {
      setActionError(result.error.message);
      return;
    }

    matchStateRef.current = result.value;
    selectedCardIdsRef.current = [];
    setMatchState(result.value);
    setSelectedCardIds([]);
    setHintIndex(0);
    setActionError(null);
  };

  const passTurn = (): void => {
    const current = matchStateRef.current;
    if (
      current === null ||
      current.phase !== 'playing' ||
      current.currentTurnSeat !== 0 ||
      current.trick === null
    ) {
      return;
    }

    const result = applyAction(current, { type: 'pass', seat: 0 });
    if (!result.ok) {
      setActionError(result.error.message);
      return;
    }

    matchStateRef.current = result.value;
    selectedCardIdsRef.current = [];
    setMatchState(result.value);
    setSelectedCardIds([]);
    setHintIndex(0);
    setActionError(null);
  };

  const submitTribute = (): void => {
    const current = matchStateRef.current;
    if (current === null || !canSeatSubmitTribute(current, 0)) {
      return;
    }
    const handIds = new Set((current.hands[0] ?? []).map((card) => card.id));
    const currentSelected = selectedCardIdsRef.current.filter((id) => handIds.has(id));
    const cardId = currentSelected.length === 1 ? currentSelected[0] : undefined;
    if (cardId === undefined) {
      setActionError('请选择 1 张符合规则的牌进贡');
      return;
    }

    const result = applyAction(current, {
      type: 'submit_tribute',
      seat: 0,
      cardId,
    });
    if (!result.ok) {
      setActionError(result.error.message);
      return;
    }

    matchStateRef.current = result.value;
    selectedCardIdsRef.current = [];
    setMatchState(result.value);
    setSelectedCardIds([]);
    setHintIndex(0);
    setActionError(null);
  };

  const submitReturnTribute = (): void => {
    const current = matchStateRef.current;
    if (current === null || !canSeatSubmitReturnTribute(current, 0)) {
      return;
    }
    const handIds = new Set((current.hands[0] ?? []).map((card) => card.id));
    const currentSelected = selectedCardIdsRef.current.filter((id) => handIds.has(id));
    const cardId = currentSelected.length === 1 ? currentSelected[0] : undefined;
    if (cardId === undefined) {
      setActionError('请从手牌选择 1 张牌还贡');
      return;
    }

    const result = applyAction(current, {
      type: 'submit_return_tribute',
      seat: 0,
      cardId,
    });
    if (!result.ok) {
      setActionError(result.error.message);
      return;
    }

    matchStateRef.current = result.value;
    selectedCardIdsRef.current = [];
    setMatchState(result.value);
    setSelectedCardIds([]);
    setHintIndex(0);
    setActionError(null);
  };

  const askCardCount = (): void => {
    const current = matchStateRef.current;
    if (current === null || current.phase !== 'playing') {
      return;
    }
    const result = applyAction(current, { type: 'ask_card_count', seat: 0 });
    if (!result.ok) {
      setActionError(result.error.message);
      return;
    }

    matchStateRef.current = result.value;
    setMatchState(result.value);
    setActionError(null);
  };

  const openRules = (): void => {
    setIsRulesOpen(true);
  };

  const closeRules = (): void => {
    setIsRulesOpen(false);
  };

  return {
    lobbySettings,
    activePreset,
    playerView,
    sortedHand,
    sortBy,
    selectedCardIds: effectiveSelectedIds,
    selectionPreview,
    hintPlays,
    actionError,
    isRulesOpen,
    selectMode,
    applyPreset,
    setTargetLevel,
    setUpgradeMode,
    setWildcardRankMode,
    setFlushTieBreakMode,
    setJiefengMode,
    setTributeLeadMode,
    setCardCountVisibility,
    setDifficulty,
    setSpeed,
    setSeedInput,
    startGame,
    restartMatch,
    backToLobby,
    startNextRound,
    toggleCard,
    clearSelection,
    toggleSort,
    applyHint,
    playSelected,
    passTurn,
    submitTribute,
    submitReturnTribute,
    askCardCount,
    openRules,
    closeRules,
  };
}
