import { describe, expect, it } from 'vitest';
import { decideBotAction } from '../../src/ai';
import {
  RULE_PRESETS,
  applyAction,
  createMatch,
  evaluatePlay,
  sortHand,
  toPlayerView,
  type Card,
  type GamePhase,
  type GameState,
  type JokerCard,
  type RegularCard,
  type RegularRank,
  type SeatIndex,
  type SeatPublicInfo,
  type Suit,
} from '../../src/engine';
import {
  canSeatSubmitReturnTribute,
  canSeatSubmitTribute,
  getNextBotSeatToAct,
} from '../../src/ui/hooks/useGameController';
import {
  evaluateSelectionPreview,
  formatCardShort,
  formatCountReportSummary,
  formatEvaluatedPlay,
  formatFinishRank,
  formatPlayWithSubstitutions,
  formatSeatStatus,
  formatVisibleCardCount,
  formatWildSubstitutions,
} from '../../src/ui/utils/formatters';
import { resolveKeyboardShortcut, type ShortcutContext } from '../../src/ui/utils/shortcuts';
import {
  DEFAULT_LOBBY_SETTINGS,
  DEFAULT_SEED,
  GAME_SPEED_OPTIONS,
  STORAGE_KEY,
  applyPresetToSettings,
  detectActivePreset,
  extractRuleOptions,
  getBotDelayMs,
  isValidSpeed,
  loadLobbySettings,
  parseSeedInput,
  saveLobbySettings,
  type LobbySettings,
  type StorageLike,
} from '../../src/ui/utils/storage';

function createMemoryStorage(initial?: Record<string, string>): StorageLike & {
  readonly data: Map<string, string>;
} {
  const data = new Map<string, string>(initial !== undefined ? Object.entries(initial) : []);
  return {
    data,
    getItem(key: string): string | null {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
  };
}

function makeRegular(suit: Suit, rank: RegularRank, deckIndex = 0): RegularCard {
  return {
    id: `d${deckIndex}-${suit}-${rank}`,
    kind: 'regular',
    suit,
    rank,
    deckIndex,
  };
}

function makeJoker(joker: 'small' | 'big', deckIndex = 0): JokerCard {
  return {
    id: `d${deckIndex}-joker-${joker}`,
    kind: 'joker',
    joker,
    deckIndex,
  };
}

function mustEvaluate(cards: readonly Card[], trumpRank: RegularRank) {
  const res = evaluatePlay(cards, trumpRank);
  expect(res.ok).toBe(true);
  if (!res.ok) {
    throw new Error(`Expected valid evaluation, got ${res.error}`);
  }
  return res.value;
}

function playToFirstTributePhase(mode: 'daguai' | 'zhongguai', seedStart: number): GameState {
  for (let offset = 0; offset < 25; offset += 1) {
    let state = createMatch({
      mode,
      options: { targetLevel: 5, mustPlayTargetLevel: true },
      seed: seedStart + offset,
      dealerTeam: 0,
    });
    let guard = 0;
    while (state.phase === 'playing' && guard < 1500) {
      guard += 1;
      const seat = state.currentTurnSeat;
      const view = toPlayerView(state, seat);
      const action = decideBotAction(view, 'normal', seedStart + offset * 1000 + guard);
      const next = applyAction(state, action);
      expect(next.ok).toBe(true);
      if (!next.ok) {
        break;
      }
      state = next.value;
    }
    if (state.phase === 'round_over' && !state.lastRoundOutcome.isDraw) {
      const nextRound = applyAction(state, { type: 'start_next_round' });
      expect(nextRound.ok).toBe(true);
      if (nextRound.ok && nextRound.value.phase === 'tribute') {
        return nextRound.value;
      }
    }
  }
  throw new Error(`Failed to reach tribute phase for ${mode}`);
}

function advanceTributesToReturnPhase(tributeState: GameState): GameState {
  let state: GameState = tributeState;
  while (state.phase === 'tribute') {
    const nextGiver = state.tribute.pendingRequirements[0]?.giverSeat;
    if (nextGiver === undefined) {
      break;
    }
    const action = decideBotAction(toPlayerView(state, nextGiver), 'normal', 9001 + nextGiver);
    const res = applyAction(state, action);
    expect(res.ok).toBe(true);
    if (!res.ok) {
      break;
    }
    state = res.value;
  }
  return state;
}

function findMultiPendingTributeStateForSeat0(): GameState {
  for (let offset = 0; offset < 60; offset += 1) {
    const tributeState = playToFirstTributePhase('daguai', 7100 + offset * 3);
    if (
      tributeState.phase === 'tribute' &&
      tributeState.tribute.pendingRequirements.length >= 2 &&
      tributeState.tribute.pendingRequirements.some((req) => req.giverSeat === 0)
    ) {
      return tributeState;
    }
  }
  throw new Error('Failed to find multi-loser tribute state including Seat 0');
}

function findMultiPendingReturnStateForSeat0(): GameState {
  for (let offset = 0; offset < 60; offset += 1) {
    const tributeState = playToFirstTributePhase('daguai', 8100 + offset * 3);
    if (tributeState.phase !== 'tribute' || tributeState.tribute.pendingRequirements.length < 2) {
      continue;
    }
    const returnState = advanceTributesToReturnPhase(tributeState);
    if (
      returnState.phase === 'return_tribute' &&
      returnState.tribute.pendingReturns.length >= 2 &&
      returnState.tribute.pendingReturns.some((entry) => entry.recipientSeat === 0)
    ) {
      return returnState;
    }
  }
  throw new Error('Failed to find multi-recipient return_tribute state including Seat 0');
}

describe('UI storage & settings persistence', () => {
  it('loads canonical defaults when storage is empty or missing', () => {
    const emptyStorage = createMemoryStorage();
    expect(loadLobbySettings(emptyStorage)).toEqual(DEFAULT_LOBBY_SETTINGS);
    expect(loadLobbySettings(null)).toEqual(DEFAULT_LOBBY_SETTINGS);
    expect(DEFAULT_LOBBY_SETTINGS.mode).toBe('daguai');
    expect(DEFAULT_LOBBY_SETTINGS.upgradeMode).toBe(RULE_PRESETS.traditional.upgradeMode);
    expect(DEFAULT_LOBBY_SETTINGS.targetLevel).toBe(RULE_PRESETS.traditional.targetLevel);
    expect(DEFAULT_LOBBY_SETTINGS.mustPlayTargetLevel).toBe(true);
  });

  it('round-trips complete customized lobby settings cleanly', () => {
    const storage = createMemoryStorage();
    const custom: LobbySettings = {
      mode: 'zhongguai',
      upgradeMode: 'shanghai_tv',
      targetLevel: 'single_round',
      mustPlayTargetLevel: true,
      wildcardRankMode: 'weakest',
      flushTieBreakMode: 'high_card',
      jiefengMode: 'teammate',
      tributeLeadMode: 'highest_tribute_giver',
      cardCountVisibility: 'always_visible',
      difficulty: 'hard',
      speed: 'instant',
      seedInput: '-42',
    };

    expect(saveLobbySettings(custom, storage)).toBe(true);
    expect(loadLobbySettings(storage)).toEqual(custom);
  });

  it('applies presets without mutating mode, difficulty, speed, or seed', () => {
    const base: LobbySettings = {
      ...DEFAULT_LOBBY_SETTINGS,
      mode: 'zhongguai',
      difficulty: 'hard',
      speed: 'fast',
      seedInput: '999',
    };
    const tv = applyPresetToSettings(base, 'shanghai_tv');
    expect(tv.mode).toBe('zhongguai');
    expect(tv.difficulty).toBe('hard');
    expect(tv.speed).toBe('fast');
    expect(tv.seedInput).toBe('999');
    expect(tv.upgradeMode).toBe('shanghai_tv');
    expect(tv.targetLevel).toBe(5);
    expect(tv.wildcardRankMode).toBe('weakest');
    expect(detectActivePreset(tv)).toBe('shanghai_tv');

    const customized: LobbySettings = { ...tv, jiefengMode: 'teammate' };
    expect(detectActivePreset(customized)).toBeNull();

    const restored = applyPresetToSettings(customized, 'traditional');
    expect(detectActivePreset(restored)).toBe('traditional');
    expect(restored.jiefengMode).toBe('next_seat');
    expect(restored.targetLevel).toBe(14);
  });

  it('recovers safely from corrupted JSON, wrong payload types, and unknown enums', () => {
    for (const raw of ['{broken-json:[invalid', 'null', '[]', '42', '"string"', '   ']) {
      const storage = createMemoryStorage({ [STORAGE_KEY]: raw });
      expect(loadLobbySettings(storage)).toEqual(DEFAULT_LOBBY_SETTINGS);
    }

    const schemaBad = createMemoryStorage({
      [STORAGE_KEY]: JSON.stringify({
        mode: 'bogus',
        upgradeMode: 123,
        targetLevel: '999',
        wildcardRankMode: null,
        flushTieBreakMode: 'unknown',
        jiefengMode: false,
        tributeLeadMode: {},
        cardCountVisibility: 'leak',
        difficulty: 'godmode',
        speed: 'warp',
        seedInput: 42,
      }),
    });
    expect(loadLobbySettings(schemaBad)).toEqual(DEFAULT_LOBBY_SETTINGS);
  });

  it('prevents prototype pollution while preserving valid sibling fields', () => {
    const payload =
      '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted2":true}},"mode":"zhongguai","speed":"fast"}';
    const storage = createMemoryStorage({ [STORAGE_KEY]: payload });
    const loaded = loadLobbySettings(storage);

    expect(loaded.mode).toBe('zhongguai');
    expect(loaded.speed).toBe('fast');
    expect('polluted' in {}).toBe(false);
    expect('polluted2' in {}).toBe(false);
  });

  it('handles throwing storage backends safely without uncaught errors', () => {
    const brokenStorage: StorageLike = {
      getItem(): string | null {
        throw new Error('SecurityError');
      },
      setItem(): void {
        throw new Error('QuotaExceededError');
      },
    };
    expect(loadLobbySettings(brokenStorage)).toEqual(DEFAULT_LOBBY_SETTINGS);
    expect(saveLobbySettings(DEFAULT_LOBBY_SETTINGS, brokenStorage)).toBe(false);
  });

  it('checks mustPlayTargetLevel in preset detection and normalizes poisoned storage to true', () => {
    expect(detectActivePreset({ ...DEFAULT_LOBBY_SETTINGS, mustPlayTargetLevel: false })).toBeNull();
    expect(
      detectActivePreset({
        ...applyPresetToSettings(DEFAULT_LOBBY_SETTINGS, 'shanghai_tv'),
        mustPlayTargetLevel: false,
      }),
    ).toBeNull();

    const topLevelPoisoned = createMemoryStorage({
      [STORAGE_KEY]: JSON.stringify({ ...DEFAULT_LOBBY_SETTINGS, mustPlayTargetLevel: false }),
    });
    const loadedTop = loadLobbySettings(topLevelPoisoned);
    expect(loadedTop.mustPlayTargetLevel).toBe(true);
    expect(extractRuleOptions(loadedTop).mustPlayTargetLevel).toBe(true);
    expect(detectActivePreset(loadedTop)).toBe('traditional');

    const nestedPoisoned = createMemoryStorage({
      [STORAGE_KEY]: JSON.stringify({ options: { mustPlayTargetLevel: false } }),
    });
    const loadedNested = loadLobbySettings(nestedPoisoned);
    expect(loadedNested.mustPlayTargetLevel).toBe(true);
    expect(extractRuleOptions(loadedNested).mustPlayTargetLevel).toBe(true);
  });
});

describe('Seed parsing & speed helpers', () => {
  it('parses valid integer seeds including zero, negatives, whitespace, and safe integer bounds', () => {
    expect(Object.is(parseSeedInput('0'), 0)).toBe(true);
    expect(Object.is(parseSeedInput('-0'), 0)).toBe(true);
    expect(parseSeedInput('-42')).toBe(-42);
    expect(parseSeedInput('  20260505  ')).toBe(20260505);
    expect(parseSeedInput(String(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER);
    expect(parseSeedInput(String(Number.MIN_SAFE_INTEGER))).toBe(Number.MIN_SAFE_INTEGER);
  });

  it('falls back deterministically on empty, malformed, non-integer, or overflowing seeds', () => {
    for (const invalid of [
      '',
      '   ',
      'abc!@#',
      '3.14',
      '1e5',
      '9007199254740992',
      '-9007199254740992',
      '99999999999999999999',
    ]) {
      expect(parseSeedInput(invalid)).toBe(DEFAULT_SEED);
      expect(parseSeedInput(invalid, 777)).toBe(777);
      expect(Number.isSafeInteger(parseSeedInput(invalid))).toBe(true);
    }
  });

  it('orders speed tiers slow to fast with strictly decreasing delays and safe fallback', () => {
    expect(GAME_SPEED_OPTIONS.map((opt) => opt.value)).toEqual([
      'slow',
      'normal',
      'fast',
      'instant',
    ]);
    const delays = GAME_SPEED_OPTIONS.map((opt) => opt.delayMs);
    expect(delays[0]).toBeGreaterThan(delays[1] ?? 0);
    expect(delays[1]).toBeGreaterThan(delays[2] ?? 0);
    expect(delays[2]).toBeGreaterThan(delays[3] ?? 0);
    expect(delays[3]).toBeLessThanOrEqual(60);

    expect(isValidSpeed('instant')).toBe(true);
    expect(isValidSpeed('invalid')).toBe(false);
    expect(getBotDelayMs('instant')).toBe(15);
    expect(getBotDelayMs('unknown')).toBe(280);
  });
});

describe('Formatters for patterns, wildcards, card counts, and seat statuses', () => {
  it('formats all 4 roads and all 6 five-card tiers cleanly', () => {
    const single = mustEvaluate([makeRegular('spades', 14)], 2);
    expect(formatEvaluatedPlay(single)).toBe('1路 单张 A');

    const pair = mustEvaluate([makeRegular('spades', 13, 0), makeRegular('hearts', 13, 1)], 2);
    expect(formatEvaluatedPlay(pair)).toBe('2路 对子 K');

    const triple = mustEvaluate(
      [makeRegular('spades', 9, 0), makeRegular('hearts', 9, 1), makeRegular('clubs', 9, 2)],
      2,
    );
    expect(formatEvaluatedPlay(triple)).toBe('3路 三张 9');

    const straight = mustEvaluate(
      [
        makeRegular('spades', 14, 0),
        makeRegular('hearts', 2, 0),
        makeRegular('clubs', 3, 0),
        makeRegular('diamonds', 4, 0),
        makeRegular('spades', 5, 0),
      ],
      2,
    );
    expect(formatEvaluatedPlay(straight)).toBe('5路 杂顺 (A-5)');

    const flush = mustEvaluate(
      [
        makeRegular('hearts', 3, 0),
        makeRegular('hearts', 5, 0),
        makeRegular('hearts', 8, 0),
        makeRegular('hearts', 11, 0),
        makeRegular('hearts', 14, 0),
      ],
      2,
    );
    expect(formatEvaluatedPlay(flush)).toBe('5路 同花');

    const fullHouse = mustEvaluate(
      [
        makeRegular('spades', 7, 0),
        makeRegular('hearts', 7, 0),
        makeRegular('clubs', 7, 0),
        makeRegular('diamonds', 4, 0),
        makeRegular('spades', 4, 0),
      ],
      2,
    );
    expect(formatEvaluatedPlay(fullHouse)).toBe('5路 葫芦');

    const bomb = mustEvaluate(
      [
        makeRegular('spades', 10, 0),
        makeRegular('hearts', 10, 0),
        makeRegular('clubs', 10, 0),
        makeRegular('diamonds', 10, 0),
        makeRegular('spades', 3, 0),
      ],
      2,
    );
    expect(formatEvaluatedPlay(bomb)).toBe('5路 炸弹(四带一)');

    const straightFlush = mustEvaluate(
      [
        makeRegular('spades', 10, 0),
        makeRegular('spades', 11, 0),
        makeRegular('spades', 12, 0),
        makeRegular('spades', 13, 0),
        makeRegular('spades', 14, 0),
      ],
      2,
    );
    expect(formatEvaluatedPlay(straightFlush)).toBe('5路 同花顺 (10-A)');

    const fiveOfAKind = mustEvaluate(
      [
        makeRegular('spades', 6, 0),
        makeRegular('hearts', 6, 0),
        makeRegular('clubs', 6, 0),
        makeRegular('diamonds', 6, 0),
        makeRegular('spades', 6, 1),
      ],
      2,
    );
    expect(formatEvaluatedPlay(fiveOfAKind)).toBe('5路 五同');
  });

  it('formats asymmetric wildcard substitutions with exact targets', () => {
    const jokerPair = mustEvaluate([makeJoker('big', 0), makeJoker('small', 0)], 2);
    expect(formatWildSubstitutions(jokerPair)).toEqual(['大怪→小怪']);
    expect(formatPlayWithSubstitutions(jokerPair)).toBe('2路 对子 小怪 · 大怪→小怪');

    const wildRegularPair = mustEvaluate([makeJoker('big', 0), makeRegular('spades', 14, 0)], 2);
    expect(formatWildSubstitutions(wildRegularPair)).toEqual(['大怪→A']);

    const wildStraightFlush = mustEvaluate(
      [
        makeRegular('spades', 10, 0),
        makeRegular('spades', 11, 0),
        makeRegular('spades', 12, 0),
        makeJoker('big', 0),
        makeRegular('spades', 14, 0),
      ],
      2,
    );
    expect(formatWildSubstitutions(wildStraightFlush)).toEqual(['大怪→♠K']);
    expect(formatPlayWithSubstitutions(wildStraightFlush)).toContain('5路 同花顺 (10-A)');
    expect(formatPlayWithSubstitutions(wildStraightFlush)).toContain('大怪→♠K');
  });

  it('formats visible card counts without leaking 11..27 under strict_10', () => {
    const masked = formatVisibleCardCount(null);
    expect(masked).toMatch(/10\+|不报|>\s*10/);
    expect(masked).not.toMatch(/\b(?:1[1-9]|2[0-7])\b/);

    expect(formatVisibleCardCount(27)).toBe('剩 27 张');
    expect(formatVisibleCardCount(10)).toBe('剩 10 张');
    expect(formatVisibleCardCount(0)).toBe('剩 0 张');

    const reportText = formatCountReportSummary([
      { askerSeat: 0, targetSeat: 1, reportedCount: null, isTenOrLess: false },
      { askerSeat: 0, targetSeat: 2, reportedCount: 8, isTenOrLess: true },
    ]);
    expect(reportText).toContain('1号位：不报 (10+)');
    expect(reportText).toContain('2号位：剩 8 张');
    expect(reportText).not.toMatch(/\b(?:1[1-9]|2[0-7])\b/);
  });

  it('formats finish ranks and seat status strings safely', () => {
    expect(formatFinishRank(1, 6)).toBe('头家');
    expect(formatFinishRank(4, 6)).toBe('四家');
    expect(formatFinishRank(6, 6)).toBe('末家');
    expect(formatFinishRank(4, 4)).toBe('末家');

    const baseSeat: SeatPublicInfo = {
      seat: 1,
      team: 1,
      isSelf: false,
      isCurrentTurn: false,
      isFinished: false,
      finishRank: null,
      visibleCardCount: null,
      hasPassedCurrentTrick: false,
      lastActionInTrick: null,
    };

    const passedStatus = formatSeatStatus({ ...baseSeat, hasPassedCurrentTrick: true }, 6);
    expect(passedStatus).toBe('不出');
    expect(passedStatus).not.toMatch(/思考|等待|回合|轮到/);

    expect(formatSeatStatus({ ...baseSeat, isCurrentTurn: true }, 6)).toBe('思考中');
    expect(formatSeatStatus({ ...baseSeat, isSelf: true, isCurrentTurn: true }, 6)).toBe('轮到你');
    expect(formatSeatStatus({ ...baseSeat, finishRank: 1, isFinished: true }, 6)).toBe('头家');
    expect(formatCardShort(makeJoker('big'))).toBe('大怪');
    expect(formatCardShort(makeRegular('hearts', 10))).toBe('♥10');
  });
});

describe('Selection preview evaluation on real engine states', () => {
  it('diagnoses idle, illegal counts, invalid patterns, and legal leads accurately', () => {
    const state = createMatch({ mode: 'daguai', seed: 2026, dealerTeam: 0 });
    const view = toPlayerView(state, 0);

    const idle = evaluateSelectionPreview(view, []);
    expect(idle.status).toBe('idle');
    expect(idle.canSubmit).toBe(false);
    expect(idle.text.length).toBeGreaterThan(0);

    const fourCards = view.hand.slice(0, 4).map((card) => card.id);
    const invalidFour = evaluateSelectionPreview(view, fourCards);
    expect(invalidFour.status).toBe('invalid');
    expect(invalidFour.canSubmit).toBe(false);
    expect(invalidFour.text).toContain('4');

    const sixCards = view.hand.slice(0, 6).map((card) => card.id);
    const invalidSix = evaluateSelectionPreview(view, sixCards);
    expect(invalidSix.status).toBe('invalid');
    expect(invalidSix.canSubmit).toBe(false);
    expect(invalidSix.text).toContain('6');

    const firstRegular = view.hand.find((card) => card.kind === 'regular');
    const diffRegular = view.hand.find(
      (card) => card.kind === 'regular' && firstRegular?.kind === 'regular' && card.rank !== firstRegular.rank,
    );
    expect(firstRegular).toBeDefined();
    expect(diffRegular).toBeDefined();
    if (firstRegular !== undefined && diffRegular !== undefined) {
      const mismatchedPair = evaluateSelectionPreview(view, [firstRegular.id, diffRegular.id]);
      expect(mismatchedPair.status).toBe('invalid');
      expect(mismatchedPair.canSubmit).toBe(false);

      const legalSingle = evaluateSelectionPreview(view, [firstRegular.id]);
      expect(legalSingle.status).toBe('valid');
      expect(legalSingle.canSubmit).toBe(true);
      expect(legalSingle.play?.road).toBe(1);
    }
  });

  it('rejects road mismatch and weaker plays on follow turns while allowing stronger beating plays', () => {
    const baseState = createMatch({ mode: 'zhongguai', seed: 3001, dealerTeam: 0 });
    const sortedSeat0 = sortHand(baseState.hands[0] ?? [], baseState.trumpRank, 'rank');
    const weakestLead = sortedSeat0[sortedSeat0.length - 1];
    const strongestLead = sortedSeat0[0];
    expect(weakestLead).toBeDefined();
    expect(strongestLead).toBeDefined();
    if (weakestLead === undefined || strongestLead === undefined) {
      return;
    }

    const afterWeakLead = applyAction(baseState, {
      type: 'play',
      seat: 0,
      cardIds: [weakestLead.id],
    });
    expect(afterWeakLead.ok).toBe(true);
    if (!afterWeakLead.ok) {
      return;
    }

    const seat1BeatView = toPlayerView(afterWeakLead.value, 1);
    expect(seat1BeatView.phase).toBe('playing');
    if (seat1BeatView.phase !== 'playing' || seat1BeatView.trick === null) {
      return;
    }

    const rankCounts = new Map<number, RegularCard[]>();
    for (const card of seat1BeatView.hand) {
      if (card.kind === 'regular') {
        const list = rankCounts.get(card.rank) ?? [];
        list.push(card);
        rankCounts.set(card.rank, list);
      }
    }
    const pairCards = Array.from(rankCounts.values()).find((list) => list.length >= 2);
    expect(pairCards).toBeDefined();
    if (pairCards !== undefined && pairCards[0] !== undefined && pairCards[1] !== undefined) {
      const crossRoad = evaluateSelectionPreview(seat1BeatView, [pairCards[0].id, pairCards[1].id]);
      expect(crossRoad.status).toBe('invalid');
      expect(crossRoad.canSubmit).toBe(false);
      expect(crossRoad.text).toContain('牌路不符');
    }

    const sortedSeat1ForBeat = sortHand(seat1BeatView.hand, seat1BeatView.trumpRank, 'rank');
    const seat1Strongest = sortedSeat1ForBeat[0];
    expect(seat1Strongest).toBeDefined();
    if (seat1Strongest !== undefined) {
      const strongSingle = evaluateSelectionPreview(seat1BeatView, [seat1Strongest.id]);
      expect(strongSingle.status).toBe('valid');
      expect(strongSingle.canSubmit).toBe(true);
      expect(
        applyAction(afterWeakLead.value, {
          type: 'play',
          seat: 1,
          cardIds: [seat1Strongest.id],
        }).ok,
      ).toBe(true);
    }

    const afterStrongLead = applyAction(baseState, {
      type: 'play',
      seat: 0,
      cardIds: [strongestLead.id],
    });
    expect(afterStrongLead.ok).toBe(true);
    if (!afterStrongLead.ok) {
      return;
    }

    const seat1WeakerView = toPlayerView(afterStrongLead.value, 1);
    const sortedSeat1ForWeak = sortHand(seat1WeakerView.hand, seat1WeakerView.trumpRank, 'rank');
    const seat1Weakest = sortedSeat1ForWeak[sortedSeat1ForWeak.length - 1];
    expect(seat1Weakest).toBeDefined();
    if (seat1Weakest !== undefined) {
      const weakerSingle = evaluateSelectionPreview(seat1WeakerView, [seat1Weakest.id]);
      expect(weakerSingle.status).toBe('invalid');
      expect(weakerSingle.canSubmit).toBe(false);
      expect(weakerSingle.text).toContain('牌力不足');
      expect(
        applyAction(afterStrongLead.value, {
          type: 'play',
          seat: 1,
          cardIds: [seat1Weakest.id],
        }).ok,
      ).toBe(false);
    }
  });

  it('rejects mixed and solo unknown card IDs across playing, tribute, and return_tribute phases', () => {
    const playingState = createMatch({ mode: 'daguai', seed: 2026, dealerTeam: 0 });
    const playingView = toPlayerView(playingState, 0);
    const validPlayCard = playingView.hand[0];
    expect(validPlayCard).toBeDefined();
    if (validPlayCard !== undefined) {
      const mixedPlay = evaluateSelectionPreview(playingView, [
        validPlayCard.id,
        '__nonexistent_card_id__',
      ]);
      expect(mixedPlay.status).toBe('invalid');
      expect(mixedPlay.canSubmit).toBe(false);
      expect(mixedPlay.text).toBe('所选牌不在手牌中');
      expect(
        applyAction(playingState, {
          type: 'play',
          seat: 0,
          cardIds: [validPlayCard.id, '__nonexistent_card_id__'],
        }).ok,
      ).toBe(false);

      const soloBogusPlay = evaluateSelectionPreview(playingView, ['__nonexistent_card_id__']);
      expect(soloBogusPlay.status).toBe('invalid');
      expect(soloBogusPlay.canSubmit).toBe(false);
      expect(soloBogusPlay.text).toBe('所选牌不在手牌中');
    }

    const tributeState = playToFirstTributePhase('zhongguai', 5000);
    expect(tributeState.phase).toBe('tribute');
    if (tributeState.phase === 'tribute') {
      const giverSeat = tributeState.tribute.pendingRequirements[0]?.giverSeat;
      expect(giverSeat).toBeDefined();
      if (giverSeat !== undefined) {
        const giverView = toPlayerView(tributeState, giverSeat);
        if (giverView.phase === 'tribute' && giverView.tribute.myRequirement !== null) {
          const eligibleId = giverView.tribute.myRequirement.eligibleCardIds[0];
          expect(eligibleId).toBeDefined();
          if (eligibleId !== undefined) {
            const mixedTribute = evaluateSelectionPreview(giverView, [
              eligibleId,
              '__nonexistent_card_id__',
            ]);
            expect(mixedTribute.status).toBe('tribute_invalid');
            expect(mixedTribute.canSubmit).toBe(false);
            expect(mixedTribute.text).toBe('所选牌不在手牌中');
          }
          const soloBogusTribute = evaluateSelectionPreview(giverView, ['__nonexistent_card_id__']);
          expect(soloBogusTribute.status).toBe('tribute_invalid');
          expect(soloBogusTribute.canSubmit).toBe(false);
          expect(soloBogusTribute.text).toBe('所选牌不在手牌中');
        }
      }

      const zhongguaiSeats: readonly SeatIndex[] = [0, 1, 2, 3];
      const spectatorSeat = zhongguaiSeats.find(
        (seat) => !tributeState.tribute.pendingRequirements.some((req) => req.giverSeat === seat),
      );
      expect(spectatorSeat).toBeDefined();
      if (spectatorSeat !== undefined) {
        const spectatorView = toPlayerView(tributeState, spectatorSeat);
        const spectatorPreview = evaluateSelectionPreview(spectatorView, [
          '__nonexistent_card_id__',
        ]);
        expect(spectatorPreview.status).toBe('waiting');
        expect(spectatorPreview.canSubmit).toBe(false);
      }

      const returnState = advanceTributesToReturnPhase(tributeState);
      expect(returnState.phase).toBe('return_tribute');
      if (returnState.phase === 'return_tribute') {
        const recipientSeat = returnState.tribute.pendingReturns[0]?.recipientSeat;
        expect(recipientSeat).toBeDefined();
        if (recipientSeat !== undefined) {
          const recipientView = toPlayerView(returnState, recipientSeat);
          const anyCard = recipientView.hand[0];
          expect(anyCard).toBeDefined();
          if (anyCard !== undefined) {
            const mixedReturn = evaluateSelectionPreview(recipientView, [
              anyCard.id,
              '__nonexistent_card_id__',
            ]);
            expect(mixedReturn.status).toBe('tribute_invalid');
            expect(mixedReturn.canSubmit).toBe(false);
            expect(mixedReturn.text).toBe('所选牌不在手牌中');
          }
          const soloBogusReturn = evaluateSelectionPreview(recipientView, [
            '__nonexistent_card_id__',
          ]);
          expect(soloBogusReturn.status).toBe('tribute_invalid');
          expect(soloBogusReturn.canSubmit).toBe(false);
          expect(soloBogusReturn.text).toBe('所选牌不在手牌中');
        }

        const returnSpectatorSeat = zhongguaiSeats.find(
          (seat) =>
            !returnState.tribute.pendingReturns.some((entry) => entry.recipientSeat === seat),
        );
        expect(returnSpectatorSeat).toBeDefined();
        if (returnSpectatorSeat !== undefined) {
          const spectatorView = toPlayerView(returnState, returnSpectatorSeat);
          const spectatorPreview = evaluateSelectionPreview(spectatorView, [
            '__nonexistent_card_id__',
          ]);
          expect(spectatorPreview.status).toBe('waiting');
          expect(spectatorPreview.canSubmit).toBe(false);
        }
      }
    }
  });

  it('validates tribute/return-tribute preview and pauses bots strictly when Seat 0 owes action', () => {
    const tributeState = playToFirstTributePhase('zhongguai', 5000);
    expect(tributeState.phase).toBe('tribute');
    if (tributeState.phase !== 'tribute') {
      return;
    }

    const giverSeat = tributeState.tribute.pendingRequirements[0]?.giverSeat;
    expect(giverSeat).toBeDefined();
    if (giverSeat === undefined) {
      return;
    }

    const giverView = toPlayerView(tributeState, giverSeat);
    expect(giverView.phase).toBe('tribute');
    if (giverView.phase === 'tribute' && giverView.tribute.myRequirement !== null) {
      const eligibleId = giverView.tribute.myRequirement.eligibleCardIds[0];
      expect(eligibleId).toBeDefined();
      if (eligibleId !== undefined) {
        const validPreview = evaluateSelectionPreview(giverView, [eligibleId]);
        expect(validPreview.status).toBe('tribute_valid');
        expect(validPreview.canSubmit).toBe(true);
      }

      const jokerInHand = giverView.hand.find((card) => card.kind === 'joker');
      if (jokerInHand !== undefined) {
        const jokerPreview = evaluateSelectionPreview(giverView, [jokerInHand.id]);
        expect(jokerPreview.status).toBe('tribute_invalid');
        expect(jokerPreview.canSubmit).toBe(false);
        expect(jokerPreview.text).toContain('贡将不贡怪');
      }
    }

    const seat0Owes = tributeState.tribute.pendingRequirements.some((req) => req.giverSeat === 0);
    const scheduledBot = getNextBotSeatToAct(tributeState);
    if (seat0Owes) {
      expect(scheduledBot).toBeNull();
    } else {
      expect(scheduledBot).not.toBeNull();
      expect(scheduledBot).not.toBe(0);
    }

    let returningState: GameState = tributeState;
    while (returningState.phase === 'tribute') {
      const nextGiver = returningState.tribute.pendingRequirements[0]?.giverSeat;
      if (nextGiver === undefined) {
        break;
      }
      const action = decideBotAction(toPlayerView(returningState, nextGiver), 'normal', 9001 + nextGiver);
      const res = applyAction(returningState, action);
      expect(res.ok).toBe(true);
      if (!res.ok) {
        break;
      }
      returningState = res.value;
    }

    expect(returningState.phase).toBe('return_tribute');
    if (returningState.phase === 'return_tribute') {
      const recipientSeat: SeatIndex | undefined =
        returningState.tribute.pendingReturns[0]?.recipientSeat;
      expect(recipientSeat).toBeDefined();
      if (recipientSeat !== undefined) {
        const recipientView = toPlayerView(returningState, recipientSeat);
        const anyCard = recipientView.hand[0];
        expect(anyCard).toBeDefined();
        if (anyCard !== undefined) {
          const retPreview = evaluateSelectionPreview(recipientView, [anyCard.id]);
          expect(retPreview.status).toBe('tribute_valid');
          expect(retPreview.canSubmit).toBe(true);
        }
      }

      const seat0OwesReturn = returningState.tribute.pendingReturns.some(
        (entry) => entry.recipientSeat === 0,
      );
      if (seat0OwesReturn) {
        expect(getNextBotSeatToAct(returningState)).toBeNull();
      } else {
        expect(getNextBotSeatToAct(returningState)).not.toBeNull();
      }
    }
  });

  it('guards Seat 0 tribute and return-tribute ownership across multi-seat transitions', () => {
    const playingState = createMatch({ mode: 'daguai', seed: 2026, dealerTeam: 0 });
    expect(canSeatSubmitTribute(playingState, 0)).toBe(false);
    expect(canSeatSubmitReturnTribute(playingState, 0)).toBe(false);

    const multiTributeState = findMultiPendingTributeStateForSeat0();
    expect(multiTributeState.phase).toBe('tribute');
    if (multiTributeState.phase === 'tribute') {
      expect(canSeatSubmitTribute(multiTributeState, 0)).toBe(true);
      expect(canSeatSubmitReturnTribute(multiTributeState, 0)).toBe(false);
      expect(getNextBotSeatToAct(multiTributeState)).toBeNull();

      const otherGiver = multiTributeState.tribute.pendingRequirements.find(
        (req) => req.giverSeat !== 0,
      )?.giverSeat;
      expect(otherGiver).toBeDefined();

      const seat0View = toPlayerView(multiTributeState, 0);
      if (seat0View.phase === 'tribute' && seat0View.tribute.myRequirement !== null) {
        const eligibleId = seat0View.tribute.myRequirement.eligibleCardIds[0];
        expect(eligibleId).toBeDefined();
        if (eligibleId !== undefined && otherGiver !== undefined) {
          const afterSeat0 = applyAction(multiTributeState, {
            type: 'submit_tribute',
            seat: 0,
            cardId: eligibleId,
          });
          expect(afterSeat0.ok).toBe(true);
          if (afterSeat0.ok) {
            expect(afterSeat0.value.phase).toBe('tribute');
            expect(canSeatSubmitTribute(afterSeat0.value, 0)).toBe(false);
            expect(canSeatSubmitTribute(afterSeat0.value, otherGiver)).toBe(true);
            expect(getNextBotSeatToAct(afterSeat0.value)).toBe(otherGiver);
          }
        }
      }
    }

    const multiReturnState = findMultiPendingReturnStateForSeat0();
    expect(multiReturnState.phase).toBe('return_tribute');
    if (multiReturnState.phase === 'return_tribute') {
      expect(canSeatSubmitReturnTribute(multiReturnState, 0)).toBe(true);
      expect(canSeatSubmitTribute(multiReturnState, 0)).toBe(false);
      expect(getNextBotSeatToAct(multiReturnState)).toBeNull();

      const otherRecipient = multiReturnState.tribute.pendingReturns.find(
        (entry) => entry.recipientSeat !== 0,
      )?.recipientSeat;
      expect(otherRecipient).toBeDefined();

      const seat0View = toPlayerView(multiReturnState, 0);
      const returnCard = seat0View.hand[0];
      expect(returnCard).toBeDefined();
      if (returnCard !== undefined && otherRecipient !== undefined) {
        const afterSeat0 = applyAction(multiReturnState, {
          type: 'submit_return_tribute',
          seat: 0,
          cardId: returnCard.id,
        });
        expect(afterSeat0.ok).toBe(true);
        if (afterSeat0.ok) {
          expect(afterSeat0.value.phase).toBe('return_tribute');
          expect(canSeatSubmitReturnTribute(afterSeat0.value, 0)).toBe(false);
          expect(canSeatSubmitReturnTribute(afterSeat0.value, otherRecipient)).toBe(true);
          expect(getNextBotSeatToAct(afterSeat0.value)).toBe(otherRecipient);
        }
      }
    }
  });
});

describe('Keyboard shortcut resolver', () => {
  const baseContext: ShortcutContext = {
    phase: 'playing',
    isRulesOpen: false,
    canPlay: true,
    canPass: true,
    canHint: true,
    canClear: true,
    canSort: true,
    canSubmitTribute: false,
    canSubmitReturnTribute: false,
  };

  const makeKey = (key: string, overrides?: Partial<{
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    repeat: boolean;
    targetTagName: string | null;
    targetIsContentEditable: boolean;
  }>) => ({
    key,
    ctrlKey: overrides?.ctrlKey ?? false,
    metaKey: overrides?.metaKey ?? false,
    altKey: overrides?.altKey ?? false,
    repeat: overrides?.repeat ?? false,
    targetTagName: overrides?.targetTagName ?? null,
    targetIsContentEditable: overrides?.targetIsContentEditable ?? false,
  });

  it('maps core table shortcuts accurately when enabled', () => {
    expect(resolveKeyboardShortcut(makeKey('Enter'), baseContext)).toBe('play');
    expect(resolveKeyboardShortcut(makeKey('Escape'), baseContext)).toBe('clear');
    expect(resolveKeyboardShortcut(makeKey('h'), baseContext)).toBe('hint');
    expect(resolveKeyboardShortcut(makeKey('H'), baseContext)).toBe('hint');
    expect(resolveKeyboardShortcut(makeKey('p'), baseContext)).toBe('pass');
    expect(resolveKeyboardShortcut(makeKey('s'), baseContext)).toBe('sort');
  });

  it('guards editable targets, modifier keys, repeat events, focused buttons, and open modals', () => {
    expect(
      resolveKeyboardShortcut(makeKey('h', { targetTagName: 'INPUT' }), baseContext),
    ).toBeNull();
    expect(
      resolveKeyboardShortcut(makeKey('p', { targetTagName: 'SELECT' }), baseContext),
    ).toBeNull();
    expect(
      resolveKeyboardShortcut(makeKey('s', { targetIsContentEditable: true }), baseContext),
    ).toBeNull();
    expect(resolveKeyboardShortcut(makeKey('Enter', { targetTagName: 'BUTTON' }), baseContext)).toBeNull();
    expect(resolveKeyboardShortcut(makeKey('h', { ctrlKey: true }), baseContext)).toBeNull();
    expect(resolveKeyboardShortcut(makeKey('h', { repeat: true }), baseContext)).toBeNull();

    const rulesOpenCtx: ShortcutContext = { ...baseContext, isRulesOpen: true };
    expect(resolveKeyboardShortcut(makeKey('Escape'), rulesOpenCtx)).toBe('close_rules');
    expect(resolveKeyboardShortcut(makeKey('h'), rulesOpenCtx)).toBeNull();

    expect(
      resolveKeyboardShortcut(makeKey('Enter'), { ...baseContext, phase: 'round_over' }),
    ).toBeNull();
    expect(
      resolveKeyboardShortcut(makeKey('Enter'), {
        ...baseContext,
        phase: 'tribute',
        canPlay: false,
        canSubmitTribute: true,
      }),
    ).toBe('submit_tribute');
    expect(
      resolveKeyboardShortcut(makeKey('Enter'), {
        ...baseContext,
        phase: 'return_tribute',
        canPlay: false,
        canSubmitReturnTribute: true,
      }),
    ).toBe('submit_return_tribute');
  });

  it('ignores h and p shortcuts outside the playing phase even if flags are true', () => {
    const nonPlayingPhases: readonly GamePhase[] = ['tribute', 'return_tribute'];
    for (const phase of nonPlayingPhases) {
      const ctx: ShortcutContext = {
        ...baseContext,
        phase,
        canHint: true,
        canPass: true,
        canSort: true,
      };
      expect(resolveKeyboardShortcut(makeKey('h'), ctx)).toBeNull();
      expect(resolveKeyboardShortcut(makeKey('H'), ctx)).toBeNull();
      expect(resolveKeyboardShortcut(makeKey('p'), ctx)).toBeNull();
      expect(resolveKeyboardShortcut(makeKey('P'), ctx)).toBeNull();
      expect(resolveKeyboardShortcut(makeKey('s'), ctx)).toBe('sort');
    }
  });
});
