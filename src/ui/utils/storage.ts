import {
  DEFAULT_RULE_OPTIONS,
  RULE_PRESETS,
  type AiDifficulty,
  type CardCountVisibility,
  type FlushTieBreakMode,
  type GuailuziMode,
  type JiefengMode,
  type RuleOptions,
  type RulePresetId,
  type TargetLevel,
  type TributeLeadMode,
  type UpgradeMode,
  type WildcardRankMode,
} from '../../engine';

export type GameSpeed = 'slow' | 'normal' | 'fast' | 'instant';

export interface SpeedOption {
  readonly value: GameSpeed;
  readonly label: string;
  readonly delayMs: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LobbySettings {
  readonly mode: GuailuziMode;
  readonly upgradeMode: UpgradeMode;
  readonly targetLevel: TargetLevel;
  readonly mustPlayTargetLevel: boolean;
  readonly wildcardRankMode: WildcardRankMode;
  readonly flushTieBreakMode: FlushTieBreakMode;
  readonly jiefengMode: JiefengMode;
  readonly tributeLeadMode: TributeLeadMode;
  readonly cardCountVisibility: CardCountVisibility;
  readonly difficulty: AiDifficulty;
  readonly speed: GameSpeed;
  readonly seedInput: string;
}

export const STORAGE_KEY = 'guailuzi.lobbySettings.v1';
export const DEFAULT_SEED = 2026;

export const GAME_SPEED_OPTIONS: readonly SpeedOption[] = [
  { value: 'slow', label: '慢速', delayMs: 600 },
  { value: 'normal', label: '标准', delayMs: 280 },
  { value: 'fast', label: '快速', delayMs: 50 },
  { value: 'instant', label: '极速', delayMs: 15 },
];

const SPEED_DELAY_MAP: Readonly<Record<GameSpeed, number>> = {
  slow: 600,
  normal: 280,
  fast: 50,
  instant: 15,
};

export const DEFAULT_LOBBY_SETTINGS: LobbySettings = {
  mode: 'daguai',
  upgradeMode: DEFAULT_RULE_OPTIONS.upgradeMode,
  targetLevel: DEFAULT_RULE_OPTIONS.targetLevel,
  mustPlayTargetLevel: DEFAULT_RULE_OPTIONS.mustPlayTargetLevel,
  wildcardRankMode: DEFAULT_RULE_OPTIONS.wildcardRankMode,
  flushTieBreakMode: DEFAULT_RULE_OPTIONS.flushTieBreakMode,
  jiefengMode: DEFAULT_RULE_OPTIONS.jiefengMode,
  tributeLeadMode: DEFAULT_RULE_OPTIONS.tributeLeadMode,
  cardCountVisibility: DEFAULT_RULE_OPTIONS.cardCountVisibility,
  difficulty: 'normal',
  speed: 'normal',
  seedInput: String(DEFAULT_SEED),
};

const INTEGER_SEED_PATTERN = /^[+-]?\d+$/;
const MAX_SEED_INPUT_LENGTH = 64;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOwnField(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function resolveDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      return globalThis.localStorage;
    }
    return null;
  } catch {
    return null;
  }
}

export function parseMode(value: unknown): GuailuziMode | null {
  if (value === 'daguai' || value === 'zhongguai') {
    return value;
  }
  return null;
}

export function parseUpgradeMode(value: unknown): UpgradeMode | null {
  if (value === 'traditional' || value === 'shanghai_tv') {
    return value;
  }
  return null;
}

export function parseTargetLevel(value: unknown): TargetLevel | null {
  if (value === 14 || value === '14') {
    return 14;
  }
  if (value === 5 || value === '5') {
    return 5;
  }
  if (value === 'single_round') {
    return 'single_round';
  }
  return null;
}

export function targetLevelToValue(targetLevel: TargetLevel): string {
  return targetLevel === 'single_round' ? 'single_round' : String(targetLevel);
}

export function parseWildcardRankMode(value: unknown): WildcardRankMode | null {
  if (value === 'strongest' || value === 'weakest') {
    return value;
  }
  return null;
}

export function parseFlushTieBreakMode(value: unknown): FlushTieBreakMode | null {
  if (value === 'lexicographic' || value === 'high_card') {
    return value;
  }
  return null;
}

export function parseJiefengMode(value: unknown): JiefengMode | null {
  if (value === 'next_seat' || value === 'teammate') {
    return value;
  }
  return null;
}

export function parseTributeLeadMode(value: unknown): TributeLeadMode | null {
  if (value === 'first_finisher' || value === 'highest_tribute_giver') {
    return value;
  }
  return null;
}

export function parseCardCountVisibility(value: unknown): CardCountVisibility | null {
  if (value === 'strict_10' || value === 'always_visible') {
    return value;
  }
  return null;
}

export function parseDifficulty(value: unknown): AiDifficulty | null {
  if (value === 'easy' || value === 'normal' || value === 'hard') {
    return value;
  }
  return null;
}

export function parseSpeed(value: unknown): GameSpeed | null {
  if (value === 'slow' || value === 'normal' || value === 'fast' || value === 'instant') {
    return value;
  }
  return null;
}

export function isValidSpeed(value: unknown): value is GameSpeed {
  return parseSpeed(value) !== null;
}

export function getBotDelayMs(speed: unknown): number {
  const parsed = parseSpeed(speed);
  if (parsed === null) {
    return SPEED_DELAY_MAP.normal;
  }
  return SPEED_DELAY_MAP[parsed];
}

export function parseSeedInput(raw: string, fallbackSeed: number = DEFAULT_SEED): number {
  const safeFallback = Number.isSafeInteger(fallbackSeed)
    ? fallbackSeed === 0
      ? 0
      : fallbackSeed
    : DEFAULT_SEED;
  const trimmed = raw.trim();
  if (!INTEGER_SEED_PATTERN.test(trimmed)) {
    return safeFallback;
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) {
    return safeFallback;
  }
  return parsed === 0 ? 0 : parsed;
}

export function applyPresetToSettings(
  settings: LobbySettings,
  preset: RulePresetId,
): LobbySettings {
  const presetRules = RULE_PRESETS[preset];
  return {
    ...settings,
    upgradeMode: presetRules.upgradeMode,
    targetLevel: presetRules.targetLevel,
    mustPlayTargetLevel: presetRules.mustPlayTargetLevel,
    wildcardRankMode: presetRules.wildcardRankMode,
    flushTieBreakMode: presetRules.flushTieBreakMode,
    jiefengMode: presetRules.jiefengMode,
    tributeLeadMode: presetRules.tributeLeadMode,
    cardCountVisibility: presetRules.cardCountVisibility,
  };
}

function matchesPresetRules(settings: LobbySettings, preset: RuleOptions): boolean {
  return (
    settings.upgradeMode === preset.upgradeMode &&
    settings.targetLevel === preset.targetLevel &&
    settings.mustPlayTargetLevel === preset.mustPlayTargetLevel &&
    settings.wildcardRankMode === preset.wildcardRankMode &&
    settings.flushTieBreakMode === preset.flushTieBreakMode &&
    settings.jiefengMode === preset.jiefengMode &&
    settings.tributeLeadMode === preset.tributeLeadMode &&
    settings.cardCountVisibility === preset.cardCountVisibility
  );
}

export function detectActivePreset(settings: LobbySettings): RulePresetId | null {
  if (matchesPresetRules(settings, RULE_PRESETS.traditional)) {
    return 'traditional';
  }
  if (matchesPresetRules(settings, RULE_PRESETS.shanghai_tv)) {
    return 'shanghai_tv';
  }
  return null;
}

export function extractRuleOptions(settings: LobbySettings): RuleOptions {
  return {
    upgradeMode: settings.upgradeMode,
    targetLevel: settings.targetLevel,
    mustPlayTargetLevel: settings.mustPlayTargetLevel,
    wildcardRankMode: settings.wildcardRankMode,
    flushTieBreakMode: settings.flushTieBreakMode,
    jiefengMode: settings.jiefengMode,
    tributeLeadMode: settings.tributeLeadMode,
    cardCountVisibility: settings.cardCountVisibility,
  };
}

function sanitizeLobbySettings(parsed: unknown): LobbySettings {
  if (!isRecord(parsed)) {
    return { ...DEFAULT_LOBBY_SETTINGS };
  }

  const rawOptions = readOwnField(parsed, 'options');
  const optionsRecord = isRecord(rawOptions) ? rawOptions : null;
  const pickOption = (key: string): unknown => {
    const topLevel = readOwnField(parsed, key);
    if (topLevel !== undefined) {
      return topLevel;
    }
    return optionsRecord !== null ? readOwnField(optionsRecord, key) : undefined;
  };

  const mode = parseMode(readOwnField(parsed, 'mode')) ?? DEFAULT_LOBBY_SETTINGS.mode;
  const upgradeMode =
    parseUpgradeMode(pickOption('upgradeMode')) ?? DEFAULT_LOBBY_SETTINGS.upgradeMode;
  const targetLevel =
    parseTargetLevel(pickOption('targetLevel')) ?? DEFAULT_LOBBY_SETTINGS.targetLevel;
  const mustPlayTargetLevel = true;
  const wildcardRankMode =
    parseWildcardRankMode(pickOption('wildcardRankMode')) ??
    DEFAULT_LOBBY_SETTINGS.wildcardRankMode;
  const flushTieBreakMode =
    parseFlushTieBreakMode(pickOption('flushTieBreakMode')) ??
    DEFAULT_LOBBY_SETTINGS.flushTieBreakMode;
  const jiefengMode =
    parseJiefengMode(pickOption('jiefengMode')) ?? DEFAULT_LOBBY_SETTINGS.jiefengMode;
  const tributeLeadMode =
    parseTributeLeadMode(pickOption('tributeLeadMode')) ?? DEFAULT_LOBBY_SETTINGS.tributeLeadMode;
  const cardCountVisibility =
    parseCardCountVisibility(pickOption('cardCountVisibility')) ??
    DEFAULT_LOBBY_SETTINGS.cardCountVisibility;
  const difficulty =
    parseDifficulty(readOwnField(parsed, 'difficulty')) ?? DEFAULT_LOBBY_SETTINGS.difficulty;
  const speed = parseSpeed(readOwnField(parsed, 'speed')) ?? DEFAULT_LOBBY_SETTINGS.speed;
  const rawSeed = readOwnField(parsed, 'seedInput');
  const seedInput =
    typeof rawSeed === 'string' && rawSeed.length <= MAX_SEED_INPUT_LENGTH
      ? rawSeed
      : DEFAULT_LOBBY_SETTINGS.seedInput;

  return {
    mode,
    upgradeMode,
    targetLevel,
    mustPlayTargetLevel,
    wildcardRankMode,
    flushTieBreakMode,
    jiefengMode,
    tributeLeadMode,
    cardCountVisibility,
    difficulty,
    speed,
    seedInput,
  };
}

export function loadLobbySettings(storage?: StorageLike | null): LobbySettings {
  const targetStorage = storage === undefined ? resolveDefaultStorage() : storage;
  if (targetStorage === null) {
    return { ...DEFAULT_LOBBY_SETTINGS };
  }

  try {
    const raw = targetStorage.getItem(STORAGE_KEY);
    if (raw === null || raw.trim().length === 0) {
      return { ...DEFAULT_LOBBY_SETTINGS };
    }
    const parsed: unknown = JSON.parse(raw);
    return sanitizeLobbySettings(parsed);
  } catch {
    return { ...DEFAULT_LOBBY_SETTINGS };
  }
}

export function saveLobbySettings(
  settings: LobbySettings,
  storage?: StorageLike | null,
): boolean {
  const targetStorage = storage === undefined ? resolveDefaultStorage() : storage;
  if (targetStorage === null) {
    return false;
  }

  try {
    targetStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}
