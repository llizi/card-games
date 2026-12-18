import { describe, expect, it } from 'vitest';
import type { RuleOptions } from '../../src/engine/types';
import {
  DAGUAI_CONFIG,
  DEFAULT_RULE_OPTIONS,
  MODE_CONFIGS,
  RULE_PRESETS,
  ZHONGGUAI_CONFIG,
  resolveRuleOptions,
  validateMatchConfig,
} from '../../src/engine/variants';

describe('engine/variants', () => {
  it('defines exact frozen mode configs and structural invariants for daguai and zhongguai', () => {
    expect(DAGUAI_CONFIG).toEqual({
      mode: 'daguai',
      displayName: '大怪路子',
      playerCount: 6,
      teamSize: 3,
      deckCount: 3,
      totalCards: 162,
      cardsPerPlayer: 27,
      seatTeams: [0, 1, 0, 1, 0, 1],
      tributeExcludesJokers: false,
    });

    expect(ZHONGGUAI_CONFIG).toEqual({
      mode: 'zhongguai',
      displayName: '中怪路子',
      playerCount: 4,
      teamSize: 2,
      deckCount: 2,
      totalCards: 108,
      cardsPerPlayer: 27,
      seatTeams: [0, 1, 0, 1],
      tributeExcludesJokers: true,
    });

    expect(MODE_CONFIGS.daguai).toBe(DAGUAI_CONFIG);
    expect(MODE_CONFIGS.zhongguai).toBe(ZHONGGUAI_CONFIG);
    expect(Object.isFrozen(MODE_CONFIGS)).toBe(true);

    for (const config of [DAGUAI_CONFIG, ZHONGGUAI_CONFIG]) {
      expect(Object.isFrozen(config)).toBe(true);
      expect(Object.isFrozen(config.seatTeams)).toBe(true);
      expect(config.playerCount).toBe(config.teamSize * 2);
      expect(config.totalCards).toBe(config.deckCount * 54);
      expect(config.totalCards).toBe(config.playerCount * config.cardsPerPlayer);
      expect(config.seatTeams).toHaveLength(config.playerCount);
      expect(config.seatTeams.filter((team) => team === 0)).toHaveLength(config.teamSize);
      expect(config.seatTeams.filter((team) => team === 1)).toHaveLength(config.teamSize);
    }
  });

  it('defines exact frozen rule presets and default rule options', () => {
    const expectedTraditional: RuleOptions = {
      upgradeMode: 'traditional',
      targetLevel: 14,
      mustPlayTargetLevel: true,
      wildcardRankMode: 'strongest',
      flushTieBreakMode: 'lexicographic',
      jiefengMode: 'next_seat',
      tributeLeadMode: 'first_finisher',
      cardCountVisibility: 'strict_10',
    };

    const expectedShanghaiTv: RuleOptions = {
      upgradeMode: 'shanghai_tv',
      targetLevel: 5,
      mustPlayTargetLevel: true,
      wildcardRankMode: 'weakest',
      flushTieBreakMode: 'lexicographic',
      jiefengMode: 'next_seat',
      tributeLeadMode: 'first_finisher',
      cardCountVisibility: 'strict_10',
    };

    expect(RULE_PRESETS.traditional).toEqual(expectedTraditional);
    expect(RULE_PRESETS.shanghai_tv).toEqual(expectedShanghaiTv);
    expect(DEFAULT_RULE_OPTIONS).toEqual(expectedTraditional);
    expect(Object.isFrozen(RULE_PRESETS)).toBe(true);
    expect(Object.isFrozen(RULE_PRESETS.traditional)).toBe(true);
    expect(Object.isFrozen(RULE_PRESETS.shanghai_tv)).toBe(true);
  });

  it('resolves rule options without mutating presets and ignores explicit undefined overrides', () => {
    const defaultResolved = resolveRuleOptions();
    expect(defaultResolved).toEqual(RULE_PRESETS.traditional);
    expect(defaultResolved).not.toBe(RULE_PRESETS.traditional);

    const tvResolved = resolveRuleOptions(undefined, 'shanghai_tv');
    expect(tvResolved).toEqual(RULE_PRESETS.shanghai_tv);
    expect(tvResolved).not.toBe(RULE_PRESETS.shanghai_tv);

    const overridden = resolveRuleOptions(
      {
        targetLevel: undefined,
        jiefengMode: 'teammate',
        cardCountVisibility: 'always_visible',
      },
      'shanghai_tv',
    );
    expect(overridden).toEqual({
      ...RULE_PRESETS.shanghai_tv,
      jiefengMode: 'teammate',
      cardCountVisibility: 'always_visible',
    });
    expect(RULE_PRESETS.shanghai_tv.jiefengMode).toBe('next_seat');
  });

  it('validates minimal, full, edge-case, and null-prototype configs cleanly', () => {
    const minimalDaguai = validateMatchConfig({ mode: 'daguai', seed: 42 });
    expect(minimalDaguai).toEqual({
      ok: true,
      value: {
        mode: 'daguai',
        config: DAGUAI_CONFIG,
        preset: 'traditional',
        options: RULE_PRESETS.traditional,
        seed: 42,
        dealerTeam: 0,
      },
    });

    const minimalZhongguai = validateMatchConfig({ mode: 'zhongguai', seed: -0, dealerTeam: -0 });
    expect(minimalZhongguai.ok).toBe(true);
    if (minimalZhongguai.ok) {
      expect(minimalZhongguai.value.config).toBe(ZHONGGUAI_CONFIG);
      expect(Object.is(minimalZhongguai.value.seed, 0)).toBe(true);
      expect(Object.is(minimalZhongguai.value.dealerTeam, 0)).toBe(true);
    }

    const fullConfig = validateMatchConfig({
      mode: 'zhongguai',
      preset: 'shanghai_tv',
      dealerTeam: 1,
      seed: -100,
      options: {
        targetLevel: 'single_round',
        mustPlayTargetLevel: true,
        wildcardRankMode: undefined,
        flushTieBreakMode: 'high_card',
        tributeLeadMode: 'highest_tribute_giver',
      },
    });
    expect(fullConfig).toEqual({
      ok: true,
      value: {
        mode: 'zhongguai',
        config: ZHONGGUAI_CONFIG,
        preset: 'shanghai_tv',
        options: {
          ...RULE_PRESETS.shanghai_tv,
          targetLevel: 'single_round',
          mustPlayTargetLevel: true,
          flushTieBreakMode: 'high_card',
          tributeLeadMode: 'highest_tribute_giver',
        },
        seed: -100,
        dealerTeam: 1,
      },
    });

    const singleRoundInherited = validateMatchConfig({
      mode: 'daguai',
      seed: 0x100000000,
      options: { targetLevel: 'single_round' },
    });
    expect(singleRoundInherited.ok).toBe(true);
    if (singleRoundInherited.ok) {
      expect(singleRoundInherited.value.options.targetLevel).toBe('single_round');
      expect(singleRoundInherited.value.options.mustPlayTargetLevel).toBe(true);
    }

    const nullProto = Object.assign(Object.create(null) as Record<string, unknown>, {
      mode: 'daguai',
      seed: 7,
    });
    expect(validateMatchConfig(nullProto).ok).toBe(true);
  });

  it('rejects non-plain-object root inputs without throwing', () => {
    const badInputs: unknown[] = [
      null,
      undefined,
      'daguai',
      123,
      true,
      [],
      new Date(),
      new Map(),
      new Set(),
      /daguai/,
    ];

    for (const bad of badInputs) {
      const result = validateMatchConfig(bad);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_CONFIG');
        expect(result.error.field).toBe('input');
        expect(result.error.message.length).toBeGreaterThan(0);
      }
    }
  });

  it('rejects invalid mode, seed, dealerTeam, and preset fields with specific error codes', () => {
    for (const badMode of [undefined, '', 'guandan', 1, null]) {
      const result = validateMatchConfig({ mode: badMode, seed: 1 });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_MODE');
        expect(result.error.field).toBe('mode');
        expect(result.error.message.length).toBeGreaterThan(0);
      }
    }

    for (const badSeed of [
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1.5,
      '42',
      Number.MAX_SAFE_INTEGER + 1,
      Number.MIN_SAFE_INTEGER - 1,
    ]) {
      const result = validateMatchConfig({ mode: 'daguai', seed: badSeed });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_SEED');
        expect(result.error.field).toBe('seed');
        expect(result.error.message.length).toBeGreaterThan(0);
      }
    }

    for (const badTeam of [2, -1, '0', null, true, 0.5]) {
      const result = validateMatchConfig({ mode: 'daguai', seed: 1, dealerTeam: badTeam });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_DEALER_TEAM');
        expect(result.error.field).toBe('dealerTeam');
      }
    }

    for (const badPreset of ['classic', null, 123, '']) {
      const result = validateMatchConfig({ mode: 'daguai', seed: 1, preset: badPreset });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_PRESET');
        expect(result.error.field).toBe('preset');
      }
    }
  });

  it('rejects invalid options containers, unknown keys, and invalid values for all 8 RuleOptions fields', () => {
    for (const badOptions of [null, [], 'strict', 42, new Date()]) {
      const result = validateMatchConfig({ mode: 'daguai', seed: 1, options: badOptions });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_RULE_OPTION');
        expect(result.error.field).toBe('options');
      }
    }

    const invalidOptionCases: readonly (readonly [string, unknown])[] = [
      ['upgradeMode', 'classic'],
      ['targetLevel', 7],
      ['targetLevel', '14'],
      ['mustPlayTargetLevel', 'yes'],
      ['wildcardRankMode', 'medium'],
      ['flushTieBreakMode', 'suit'],
      ['jiefengMode', 'dealer'],
      ['tributeLeadMode', 'random'],
      ['cardCountVisibility', 'hidden'],
      ['upgrade_mode', 'shanghai_tv'],
      ['unknownOption', undefined],
    ];

    for (const [key, value] of invalidOptionCases) {
      const result = validateMatchConfig({
        mode: 'daguai',
        seed: 1,
        options: { [key]: value },
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_RULE_OPTION');
        expect(result.error.field).toBe(`options.${key}`);
        expect(result.error.message.length).toBeGreaterThan(0);
      }
    }
  });
});
