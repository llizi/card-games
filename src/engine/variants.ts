import { err, ok, type Result, type TeamId } from '../shared';
import type {
  CardCountVisibility,
  ConfigError,
  FlushTieBreakMode,
  GuailuziMode,
  JiefengMode,
  ModeConfig,
  RuleOptions,
  RulePresetId,
  TargetLevel,
  TributeLeadMode,
  UpgradeMode,
  ValidatedMatchConfig,
  WildcardRankMode,
} from './types';

const DAGUAI_SEAT_TEAMS: readonly TeamId[] = Object.freeze([0, 1, 0, 1, 0, 1]);
const ZHONGGUAI_SEAT_TEAMS: readonly TeamId[] = Object.freeze([0, 1, 0, 1]);

export const DAGUAI_CONFIG: ModeConfig = Object.freeze({
  mode: 'daguai',
  displayName: '大怪路子',
  playerCount: 6,
  teamSize: 3,
  deckCount: 3,
  totalCards: 162,
  cardsPerPlayer: 27,
  seatTeams: DAGUAI_SEAT_TEAMS,
  tributeExcludesJokers: false,
});

export const ZHONGGUAI_CONFIG: ModeConfig = Object.freeze({
  mode: 'zhongguai',
  displayName: '中怪路子',
  playerCount: 4,
  teamSize: 2,
  deckCount: 2,
  totalCards: 108,
  cardsPerPlayer: 27,
  seatTeams: ZHONGGUAI_SEAT_TEAMS,
  tributeExcludesJokers: true,
});

export const MODE_CONFIGS: Readonly<Record<GuailuziMode, ModeConfig>> = Object.freeze({
  daguai: DAGUAI_CONFIG,
  zhongguai: ZHONGGUAI_CONFIG,
});

const TRADITIONAL_OPTIONS: RuleOptions = Object.freeze({
  upgradeMode: 'traditional',
  targetLevel: 14,
  mustPlayTargetLevel: true,
  wildcardRankMode: 'strongest',
  flushTieBreakMode: 'lexicographic',
  jiefengMode: 'next_seat',
  tributeLeadMode: 'first_finisher',
  cardCountVisibility: 'strict_10',
});

const SHANGHAI_TV_OPTIONS: RuleOptions = Object.freeze({
  upgradeMode: 'shanghai_tv',
  targetLevel: 5,
  mustPlayTargetLevel: true,
  wildcardRankMode: 'weakest',
  flushTieBreakMode: 'lexicographic',
  jiefengMode: 'next_seat',
  tributeLeadMode: 'first_finisher',
  cardCountVisibility: 'strict_10',
});

export const RULE_PRESETS: Readonly<Record<RulePresetId, RuleOptions>> = Object.freeze({
  traditional: TRADITIONAL_OPTIONS,
  shanghai_tv: SHANGHAI_TV_OPTIONS,
});

export const DEFAULT_RULE_OPTIONS: RuleOptions = RULE_PRESETS.traditional;

export function resolveRuleOptions(
  overrides?: Partial<RuleOptions>,
  preset: RulePresetId = 'traditional',
): RuleOptions {
  const base = RULE_PRESETS[preset];
  if (overrides === undefined) {
    return { ...base };
  }
  return {
    upgradeMode: overrides.upgradeMode ?? base.upgradeMode,
    targetLevel: overrides.targetLevel ?? base.targetLevel,
    mustPlayTargetLevel: overrides.mustPlayTargetLevel ?? base.mustPlayTargetLevel,
    wildcardRankMode: overrides.wildcardRankMode ?? base.wildcardRankMode,
    flushTieBreakMode: overrides.flushTieBreakMode ?? base.flushTieBreakMode,
    jiefengMode: overrides.jiefengMode ?? base.jiefengMode,
    tributeLeadMode: overrides.tributeLeadMode ?? base.tributeLeadMode,
    cardCountVisibility: overrides.cardCountVisibility ?? base.cardCountVisibility,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isGuailuziMode(value: unknown): value is GuailuziMode {
  return value === 'daguai' || value === 'zhongguai';
}

function isRulePresetId(value: unknown): value is RulePresetId {
  return value === 'traditional' || value === 'shanghai_tv';
}

function isUpgradeMode(value: unknown): value is UpgradeMode {
  return value === 'traditional' || value === 'shanghai_tv';
}

function isTargetLevel(value: unknown): value is TargetLevel {
  return value === 14 || value === 5 || value === 'single_round';
}

function isWildcardRankMode(value: unknown): value is WildcardRankMode {
  return value === 'strongest' || value === 'weakest';
}

function isFlushTieBreakMode(value: unknown): value is FlushTieBreakMode {
  return value === 'lexicographic' || value === 'high_card';
}

function isJiefengMode(value: unknown): value is JiefengMode {
  return value === 'next_seat' || value === 'teammate';
}

function isTributeLeadMode(value: unknown): value is TributeLeadMode {
  return value === 'first_finisher' || value === 'highest_tribute_giver';
}

function isCardCountVisibility(value: unknown): value is CardCountVisibility {
  return value === 'strict_10' || value === 'always_visible';
}

function validateRuleOptionOverrides(
  rawOptions: Record<string, unknown>,
): Result<Partial<RuleOptions>, ConfigError> {
  const overrides: { -readonly [K in keyof RuleOptions]?: RuleOptions[K] } = {};

  for (const key of Object.keys(rawOptions)) {
    const value = rawOptions[key];
    switch (key) {
      case 'upgradeMode':
        if (value !== undefined) {
          if (!isUpgradeMode(value)) {
            return err({
              code: 'INVALID_RULE_OPTION',
              field: 'options.upgradeMode',
              message: '升级规则必须是 traditional 或 shanghai_tv',
            });
          }
          overrides.upgradeMode = value;
        }
        break;
      case 'targetLevel':
        if (value !== undefined) {
          if (!isTargetLevel(value)) {
            return err({
              code: 'INVALID_RULE_OPTION',
              field: 'options.targetLevel',
              message: '目标级数必须是 14、5 或 single_round',
            });
          }
          overrides.targetLevel = value;
        }
        break;
      case 'mustPlayTargetLevel':
        if (value !== undefined) {
          if (typeof value !== 'boolean') {
            return err({
              code: 'INVALID_RULE_OPTION',
              field: 'options.mustPlayTargetLevel',
              message: '必打目标级数选项必须是布尔值',
            });
          }
          overrides.mustPlayTargetLevel = value;
        }
        break;
      case 'wildcardRankMode':
        if (value !== undefined) {
          if (!isWildcardRankMode(value)) {
            return err({
              code: 'INVALID_RULE_OPTION',
              field: 'options.wildcardRankMode',
              message: '配牌大小规则必须是 strongest 或 weakest',
            });
          }
          overrides.wildcardRankMode = value;
        }
        break;
      case 'flushTieBreakMode':
        if (value !== undefined) {
          if (!isFlushTieBreakMode(value)) {
            return err({
              code: 'INVALID_RULE_OPTION',
              field: 'options.flushTieBreakMode',
              message: '同花比大小规则必须是 lexicographic 或 high_card',
            });
          }
          overrides.flushTieBreakMode = value;
        }
        break;
      case 'jiefengMode':
        if (value !== undefined) {
          if (!isJiefengMode(value)) {
            return err({
              code: 'INVALID_RULE_OPTION',
              field: 'options.jiefengMode',
              message: '接风规则必须是 next_seat 或 teammate',
            });
          }
          overrides.jiefengMode = value;
        }
        break;
      case 'tributeLeadMode':
        if (value !== undefined) {
          if (!isTributeLeadMode(value)) {
            return err({
              code: 'INVALID_RULE_OPTION',
              field: 'options.tributeLeadMode',
              message: '进贡后先出规则必须是 first_finisher 或 highest_tribute_giver',
            });
          }
          overrides.tributeLeadMode = value;
        }
        break;
      case 'cardCountVisibility':
        if (value !== undefined) {
          if (!isCardCountVisibility(value)) {
            return err({
              code: 'INVALID_RULE_OPTION',
              field: 'options.cardCountVisibility',
              message: '报牌显示规则必须是 strict_10 或 always_visible',
            });
          }
          overrides.cardCountVisibility = value;
        }
        break;
      default:
        return err({
          code: 'INVALID_RULE_OPTION',
          field: `options.${key}`,
          message: `未知的规则选项: ${key}`,
        });
    }
  }

  return ok(overrides);
}

export function validateMatchConfig(input: unknown): Result<ValidatedMatchConfig, ConfigError> {
  if (!isPlainObject(input)) {
    return err({
      code: 'INVALID_CONFIG',
      field: 'input',
      message: '对局配置必须是普通对象',
    });
  }

  const rawMode = input.mode;
  if (!isGuailuziMode(rawMode)) {
    return err({
      code: 'INVALID_MODE',
      field: 'mode',
      message: '无效的游戏模式，仅支持大怪路子或中怪路子',
    });
  }

  const rawSeed = input.seed;
  if (typeof rawSeed !== 'number' || !Number.isSafeInteger(rawSeed)) {
    return err({
      code: 'INVALID_SEED',
      field: 'seed',
      message: '随机种子必须是有限安全整数',
    });
  }
  const seed = rawSeed === 0 ? 0 : rawSeed;

  const rawDealerTeam = input.dealerTeam;
  let dealerTeam: TeamId = 0;
  if (rawDealerTeam !== undefined) {
    if (rawDealerTeam !== 0 && rawDealerTeam !== 1) {
      return err({
        code: 'INVALID_DEALER_TEAM',
        field: 'dealerTeam',
        message: '初始庄家队伍必须是 0 或 1',
      });
    }
    dealerTeam = rawDealerTeam === 0 ? 0 : 1;
  }

  const rawPreset = input.preset;
  let preset: RulePresetId = 'traditional';
  if (rawPreset !== undefined) {
    if (!isRulePresetId(rawPreset)) {
      return err({
        code: 'INVALID_PRESET',
        field: 'preset',
        message: '无效的规则预设，仅支持 traditional 或 shanghai_tv',
      });
    }
    preset = rawPreset;
  }

  const rawOptions = input.options;
  let options: RuleOptions;
  if (rawOptions === undefined) {
    options = resolveRuleOptions(undefined, preset);
  } else {
    if (!isPlainObject(rawOptions)) {
      return err({
        code: 'INVALID_RULE_OPTION',
        field: 'options',
        message: '规则选项必须是普通对象',
      });
    }
    const overridesResult = validateRuleOptionOverrides(rawOptions);
    if (!overridesResult.ok) {
      return overridesResult;
    }
    options = resolveRuleOptions(overridesResult.value, preset);
  }

  return ok({
    mode: rawMode,
    config: MODE_CONFIGS[rawMode],
    preset,
    options,
    seed,
    dealerTeam,
  });
}
