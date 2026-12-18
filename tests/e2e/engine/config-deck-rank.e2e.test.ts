import { describe, expect, it } from 'vitest';
import * as EngineBarrel from '../../../src/engine';
import {
  DAGUAI_CONFIG,
  DEFAULT_RULE_OPTIONS,
  MODE_CONFIGS,
  REGULAR_RANKS,
  RULE_PRESETS,
  SUITS,
  ZHONGGUAI_CONFIG,
  cardEffectiveRank,
  compareEffectiveRanks,
  createDeck,
  createMatch,
  dealHands,
  effectiveRankPower,
  enumerateLeadPlays,
  evaluateAllInterpretations,
  evaluatePlay,
  findBeatingPlays,
  formatRankLabel,
  getHintPlays,
  naturalRank,
  nextLevelRank,
  resolveRuleOptions,
  sortHand,
  toPlayerView,
  validateMatchConfig,
  type Card,
  type EffectiveRank,
  type GuailuziMode,
  type HandSortMode,
  type RegularRank,
  type RuleOptions,
  type RulePresetId,
  type Suit,
  type TargetLevel,
  type TeamId,
} from '../../../src/engine';
import { createPrng, err, ok, shuffleWithRng, type Result } from '../../../src/shared';
import {
  assertCardConservation,
  expectErr,
  expectOk,
  makeJokerCard,
  makeRegularCard,
  requireDefined,
  withForbiddenMathRandom,
} from './helpers';

const EXPECTED_FROZEN_OBJECT_EXPORTS: readonly string[] = [
  'DAGUAI_CONFIG',
  'DEFAULT_RULE_OPTIONS',
  'MODE_CONFIGS',
  'REGULAR_RANKS',
  'RULE_PRESETS',
  'SUITS',
  'ZHONGGUAI_CONFIG',
];

const EXPECTED_FUNCTION_EXPORTS: readonly string[] = [
  'advanceTeamLevels',
  'applyAction',
  'applyReturnTribute',
  'applyTribute',
  'canBeat',
  'cardEffectiveRank',
  'checkMatchVictory',
  'compareEffectiveRanks',
  'comparePlays',
  'computeRoundOutcome',
  'computeTributePlan',
  'createDeck',
  'createMatch',
  'dealHands',
  'effectiveRankPower',
  'enumerateLeadPlays',
  'evaluateAllInterpretations',
  'evaluatePlay',
  'findBeatingPlays',
  'findCompletedTeam',
  'formatRankLabel',
  'getEligibleTributeCards',
  'getHintPlays',
  'naturalRank',
  'nextLevelRank',
  'resolveRuleOptions',
  'sortHand',
  'toPlayerView',
  'validateMatchConfig',
];

const ALL_EFFECTIVE_RANKS: readonly EffectiveRank[] = [
  2,
  3,
  4,
  5,
  6,
  7,
  8,
  9,
  10,
  11,
  12,
  13,
  14,
  'small_joker',
  'big_joker',
];

describe('E2E Engine — F01..F04: Config, Multi-Deck Shoe, PRNG & Dynamic Trump Rank', () => {
  describe('F01: Public Barrel Completeness, Strict Tooling & Purity Invariants', () => {
    it('[T1][F01] src/engine public barrel exports all 36 runtime symbols with exact typeof', () => {
      const runtimeMap: Readonly<Record<string, unknown>> = EngineBarrel;
      const exportedKeys = Object.keys(runtimeMap).sort();
      const expectedKeys = [
        ...EXPECTED_FROZEN_OBJECT_EXPORTS,
        ...EXPECTED_FUNCTION_EXPORTS,
      ].sort();

      expect(exportedKeys).toEqual(expectedKeys);
      expect(exportedKeys.length).toBe(36);

      for (const name of EXPECTED_FROZEN_OBJECT_EXPORTS) {
        expect(typeof runtimeMap[name], `export ${name}`).toBe('object');
        expect(runtimeMap[name], `export ${name} non-null`).not.toBeNull();
      }
      for (const name of EXPECTED_FUNCTION_EXPORTS) {
        expect(typeof runtimeMap[name], `export ${name}`).toBe('function');
      }
    });

    it('[T1][F01] src/shared public barrel exports ok, err, createPrng, shuffleWithRng with discriminated Result envelopes', () => {
      expect(typeof ok).toBe('function');
      expect(typeof err).toBe('function');
      expect(typeof createPrng).toBe('function');
      expect(typeof shuffleWithRng).toBe('function');

      const success: Result<number, string> = ok(42);
      const failure: Result<number, string> = err('BAD_INPUT');

      expect(success).toEqual({ ok: true, value: 42 });
      expect(failure).toEqual({ ok: false, error: 'BAD_INPUT' });
      expect(expectOk(success)).toBe(42);
      expect(expectErr(failure)).toBe('BAD_INPUT');
    });

    it('[T1][F01] pure domain runtime executes cleanly in Node without DOM or browser globals', () => {
      const windowGlobal: unknown = Reflect.get(globalThis, 'window');
      const documentGlobal: unknown = Reflect.get(globalThis, 'document');
      const localStorageGlobal: unknown = Reflect.get(globalThis, 'localStorage');

      expect(windowGlobal).toBeUndefined();
      expect(documentGlobal).toBeUndefined();
      expect(localStorageGlobal).toBeUndefined();

      const hands = dealHands('daguai', 2026);
      const seat0 = requireDefined(hands[0], 'seat0');
      const sorted = sortHand(seat0, 2, 'rank');
      const leads = enumerateLeadPlays(sorted, 2);
      const state = createMatch({ mode: 'zhongguai', seed: 2026 });
      const view = toPlayerView(state, 0);

      expect(sorted.length).toBe(27);
      expect(leads.length).toBeGreaterThan(0);
      expect(view.hand.length).toBe(27);
    });

    it('[T1][F01] zero Math.random calls occur across public shared and engine entrypoints', () => {
      withForbiddenMathRandom(() => {
        const rng = createPrng(98765);
        expect(rng.next()).toBeGreaterThanOrEqual(0);
        expect(rng.nextInt(10)).toBeLessThan(10);
        expect(shuffleWithRng([1, 2, 3, 4], rng).length).toBe(4);

        const validated = expectOk(validateMatchConfig({ mode: 'daguai', seed: 1234 }));
        expect(validated.seed).toBe(1234);

        const deck = createDeck('daguai');
        expect(deck.length).toBe(162);

        const hands = dealHands('daguai', 1234);
        const firstHand = requireDefined(hands[0], 'firstHand');
        const sorted = sortHand(firstHand, 5, 'rank');
        const leads = enumerateLeadPlays(sorted, 5);
        const target = requireDefined(leads[leads.length - 1], 'lastLead');
        const beating = findBeatingPlays(sorted, target, 5);
        const hints = getHintPlays(sorted, target, 5);

        expect(beating.length).toBe(hints.length);

        const state = createMatch({ mode: 'daguai', seed: 1234 });
        assertCardConservation(state, 'F01 no-math-random');
      });
    });

    it('[T2][F01] exported constant registries are frozen and reject runtime mutation via Reflect.set', () => {
      const frozenTargets: readonly object[] = [
        MODE_CONFIGS,
        DAGUAI_CONFIG,
        ZHONGGUAI_CONFIG,
        DAGUAI_CONFIG.seatTeams,
        ZHONGGUAI_CONFIG.seatTeams,
        RULE_PRESETS,
        RULE_PRESETS.traditional,
        RULE_PRESETS.shanghai_tv,
        DEFAULT_RULE_OPTIONS,
        SUITS,
        REGULAR_RANKS,
      ];

      for (const target of frozenTargets) {
        expect(Object.isFrozen(target)).toBe(true);
      }

      expect(Reflect.set(DAGUAI_CONFIG, 'playerCount', 99)).toBe(false);
      expect(Reflect.set(ZHONGGUAI_CONFIG, 'deckCount', 99)).toBe(false);
      expect(Reflect.set(DAGUAI_CONFIG.seatTeams, 0, 1)).toBe(false);
      expect(Reflect.set(MODE_CONFIGS, 'daguai', ZHONGGUAI_CONFIG)).toBe(false);
      expect(Reflect.set(RULE_PRESETS.traditional, 'upgradeMode', 'shanghai_tv')).toBe(false);
      expect(Reflect.set(DEFAULT_RULE_OPTIONS, 'targetLevel', 5)).toBe(false);
      expect(Reflect.set(SUITS, 0, 'invalid')).toBe(false);
      expect(Reflect.set(REGULAR_RANKS, 0, 99)).toBe(false);
      expect(DAGUAI_CONFIG.playerCount).toBe(6);
      expect(SUITS[0]).toBe('spades');
      expect(REGULAR_RANKS[0]).toBe(2);
    });

    it('[T2][F01] pure collection functions never mutate frozen caller input arrays', () => {
      const nums = Object.freeze([10, 20, 30, 40, 50]);
      const shuffled = shuffleWithRng(nums, createPrng(77));
      expect(nums).toEqual([10, 20, 30, 40, 50]);
      expect(shuffled.length).toBe(5);

      const cards: readonly Card[] = Object.freeze([
        makeRegularCard('hearts', 5, 0),
        makeRegularCard('spades', 5, 0),
        makeRegularCard('clubs', 9, 0),
        makeRegularCard('diamonds', 9, 0),
        makeJokerCard('small', 0),
      ]);
      const snapshotIds = cards.map((card) => card.id);

      const sorted = sortHand(cards, 2, 'rank');
      const evaluated = evaluatePlay(cards, 2);
      const interpretations = evaluateAllInterpretations(cards, 2);
      const leads = enumerateLeadPlays(cards, 2);
      const singleTarget = expectOk(evaluatePlay([makeRegularCard('clubs', 3, 1)], 2));
      const beaters = findBeatingPlays(cards, singleTarget, 2);
      const hints = getHintPlays(cards, singleTarget, 2);

      expect(cards.map((card) => card.id)).toEqual(snapshotIds);
      expect(sorted.length).toBe(5);
      expect(evaluated.ok).toBe(true);
      expect(interpretations.length).toBeGreaterThanOrEqual(1);
      expect(leads.length).toBeGreaterThan(0);
      expect(beaters.length).toBeGreaterThan(0);
      expect(hints.length).toBe(beaters.length);
    });

    it('[T2][F01] ok and err preserve boundary falsy and nullish payloads with strict discriminant fidelity', () => {
      const okUndefined = ok(undefined);
      const okNull = ok(null);
      const okZero = ok(0);
      const okNegZero = ok(-0);
      const okFalse = ok(false);
      const okEmpty = ok('');

      expect(okUndefined.ok).toBe(true);
      expect(okUndefined.value).toBeUndefined();
      expect(okNull.ok).toBe(true);
      expect(okNull.value).toBeNull();
      expect(okZero.ok).toBe(true);
      expect(Object.is(okZero.value, 0)).toBe(true);
      expect(okNegZero.ok).toBe(true);
      expect(Object.is(okNegZero.value, -0)).toBe(true);
      expect(okFalse.ok).toBe(true);
      expect(okFalse.value).toBe(false);
      expect(okEmpty.ok).toBe(true);
      expect(okEmpty.value).toBe('');

      const errUndefined = err(undefined);
      const errNull = err(null);
      const errZero = err(0);
      const errFalse = err(false);
      const errEmpty = err('');

      expect(errUndefined.ok).toBe(false);
      expect(errUndefined.error).toBeUndefined();
      expect(errNull.ok).toBe(false);
      expect(errNull.error).toBeNull();
      expect(errZero.ok).toBe(false);
      expect(errZero.error).toBe(0);
      expect(errFalse.ok).toBe(false);
      expect(errFalse.error).toBe(false);
      expect(errEmpty.ok).toBe(false);
      expect(errEmpty.error).toBe('');
    });

    it('[T2][F01] factory and query APIs allocate fresh non-aliased collections on every call', () => {
      const deckA = createDeck('zhongguai');
      const deckB = createDeck('zhongguai');
      expect(deckA).not.toBe(deckB);
      expect(deckA).toEqual(deckB);

      const handsA = dealHands('zhongguai', 55);
      const handsB = dealHands('zhongguai', 55);
      expect(handsA).not.toBe(handsB);
      expect(handsA[0]).not.toBe(handsB[0]);
      expect(handsA).toEqual(handsB);

      const optsA = resolveRuleOptions({ targetLevel: 5 }, 'traditional');
      const optsB = resolveRuleOptions({ targetLevel: 5 }, 'traditional');
      expect(optsA).not.toBe(optsB);
      expect(optsA).toEqual(optsB);

      const input = [1, 2, 3, 4];
      const shufA = shuffleWithRng(input, createPrng(9));
      const shufB = shuffleWithRng(input, createPrng(9));
      expect(shufA).not.toBe(shufB);
      expect(shufA).not.toBe(input);
      expect(shufA).toEqual(shufB);

      const seat0 = requireDefined(handsA[0], 'seat0');
      const sortA = sortHand(seat0, 2, 'rank');
      const sortB = sortHand(seat0, 2, 'rank');
      expect(sortA).not.toBe(sortB);
      expect(sortA).not.toBe(seat0);
      expect(sortA).toEqual(sortB);
    });

    it('[T3][F01] cross-barrel pure deterministic pipeline reproduces identical outputs across interleaved runs with zero state bleed', () => {
      const runPipeline = (mode: GuailuziMode, seed: number, trump: RegularRank) => {
        const cfg = expectOk(
          validateMatchConfig({
            mode,
            seed,
            preset: 'shanghai_tv',
            options: { targetLevel: 5, flushTieBreakMode: 'high_card' },
          }),
        );
        const hands = dealHands(cfg.mode, cfg.seed);
        const sorted = sortHand(requireDefined(hands[0], 'seat0'), trump, 'rank');
        const leads = enumerateLeadPlays(sorted, trump, cfg.options);
        const topLead = requireDefined(leads[0], 'topLead');
        const reEvaluated = expectOk(evaluatePlay(topLead.cards, trump, cfg.options));
        const match = createMatch({
          mode: cfg.mode,
          seed: cfg.seed,
          preset: cfg.preset,
          options: cfg.options,
          dealerTeam: cfg.dealerTeam,
        });
        const view = toPlayerView(match, 0);
        return { cfg, sortedIds: sorted.map((c) => c.id), reEvaluated, viewHandIds: view.hand.map((c) => c.id) };
      };

      const daguaiFirst = runPipeline('daguai', 8801, 7);
      const zhongguaiInterleaved = runPipeline('zhongguai', 9902, 11);
      const daguaiSecond = runPipeline('daguai', 8801, 7);
      const zhongguaiSecond = runPipeline('zhongguai', 9902, 11);

      expect(daguaiFirst).toEqual(daguaiSecond);
      expect(zhongguaiInterleaved).toEqual(zhongguaiSecond);
      expect(daguaiFirst.sortedIds).not.toEqual(zhongguaiInterleaved.sortedIds);
    });
  });

  describe('F02: Mode Selection & Ruleset Config', () => {
    it('[T1][F02] DAGUAI_CONFIG and MODE_CONFIGS.daguai define exact 6P/3v3/3-deck/162-card/27-per-player layout', () => {
      expect(MODE_CONFIGS.daguai).toBe(DAGUAI_CONFIG);
      expect(DAGUAI_CONFIG.mode).toBe('daguai');
      expect(DAGUAI_CONFIG.displayName).toBe('大怪路子');
      expect(DAGUAI_CONFIG.playerCount).toBe(6);
      expect(DAGUAI_CONFIG.teamSize).toBe(3);
      expect(DAGUAI_CONFIG.deckCount).toBe(3);
      expect(DAGUAI_CONFIG.totalCards).toBe(162);
      expect(DAGUAI_CONFIG.cardsPerPlayer).toBe(27);
      expect(DAGUAI_CONFIG.seatTeams).toEqual([0, 1, 0, 1, 0, 1]);
      expect(DAGUAI_CONFIG.tributeExcludesJokers).toBe(false);
    });

    it('[T1][F02] ZHONGGUAI_CONFIG and MODE_CONFIGS.zhongguai define exact 4P/2v2/2-deck/108-card/27-per-player layout', () => {
      expect(MODE_CONFIGS.zhongguai).toBe(ZHONGGUAI_CONFIG);
      expect(ZHONGGUAI_CONFIG.mode).toBe('zhongguai');
      expect(ZHONGGUAI_CONFIG.displayName).toBe('中怪路子');
      expect(ZHONGGUAI_CONFIG.playerCount).toBe(4);
      expect(ZHONGGUAI_CONFIG.teamSize).toBe(2);
      expect(ZHONGGUAI_CONFIG.deckCount).toBe(2);
      expect(ZHONGGUAI_CONFIG.totalCards).toBe(108);
      expect(ZHONGGUAI_CONFIG.cardsPerPlayer).toBe(27);
      expect(ZHONGGUAI_CONFIG.seatTeams).toEqual([0, 1, 0, 1]);
      expect(ZHONGGUAI_CONFIG.tributeExcludesJokers).toBe(true);
    });

    it('[T1][F02] RULE_PRESETS.traditional, RULE_PRESETS.shanghai_tv, and DEFAULT_RULE_OPTIONS match all 8 regional rule defaults', () => {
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
    });

    it('[T1][F02] resolveRuleOptions applies partial overrides over traditional or shanghai_tv without mutating presets', () => {
      const traditionalSnapshot = { ...RULE_PRESETS.traditional };
      const shanghaiSnapshot = { ...RULE_PRESETS.shanghai_tv };

      const fromDefault = resolveRuleOptions({
        jiefengMode: 'teammate',
        cardCountVisibility: 'always_visible',
      });
      expect(fromDefault.upgradeMode).toBe('traditional');
      expect(fromDefault.targetLevel).toBe(14);
      expect(fromDefault.jiefengMode).toBe('teammate');
      expect(fromDefault.cardCountVisibility).toBe('always_visible');

      const fromShanghai = resolveRuleOptions(
        {
          targetLevel: 'single_round',
          tributeLeadMode: 'highest_tribute_giver',
        },
        'shanghai_tv',
      );
      expect(fromShanghai.upgradeMode).toBe('shanghai_tv');
      expect(fromShanghai.wildcardRankMode).toBe('weakest');
      expect(fromShanghai.targetLevel).toBe('single_round');
      expect(fromShanghai.tributeLeadMode).toBe('highest_tribute_giver');

      expect(RULE_PRESETS.traditional).toEqual(traditionalSnapshot);
      expect(RULE_PRESETS.shanghai_tv).toEqual(shanghaiSnapshot);
    });

    it('[T1][F02] validateMatchConfig accepts nominal configs for both modes and defaults preset and dealerTeam', () => {
      const daguaiDefault = expectOk(validateMatchConfig({ mode: 'daguai', seed: 101 }));
      expect(daguaiDefault.mode).toBe('daguai');
      expect(daguaiDefault.config).toBe(DAGUAI_CONFIG);
      expect(daguaiDefault.preset).toBe('traditional');
      expect(daguaiDefault.dealerTeam).toBe(0);
      expect(daguaiDefault.options).toEqual(RULE_PRESETS.traditional);
      expect(daguaiDefault.seed).toBe(101);

      const zhongguaiCustom = expectOk(
        validateMatchConfig({
          mode: 'zhongguai',
          seed: -42,
          preset: 'shanghai_tv',
          dealerTeam: 1,
          options: { flushTieBreakMode: 'high_card', mustPlayTargetLevel: false },
        }),
      );
      expect(zhongguaiCustom.mode).toBe('zhongguai');
      expect(zhongguaiCustom.config).toBe(ZHONGGUAI_CONFIG);
      expect(zhongguaiCustom.preset).toBe('shanghai_tv');
      expect(zhongguaiCustom.dealerTeam).toBe(1);
      expect(zhongguaiCustom.seed).toBe(-42);
      expect(zhongguaiCustom.options.upgradeMode).toBe('shanghai_tv');
      expect(zhongguaiCustom.options.flushTieBreakMode).toBe('high_card');
      expect(zhongguaiCustom.options.mustPlayTargetLevel).toBe(false);
    });

    it('[T2][F02] validateMatchConfig rejects non-plain-object inputs with INVALID_CONFIG on field input', () => {
      class CustomConfigBox {
        readonly mode = 'daguai';
        readonly seed = 1;
      }
      const badInputs: readonly unknown[] = [
        null,
        undefined,
        42,
        'daguai',
        true,
        [],
        new Date(),
        new Map(),
        new CustomConfigBox(),
      ];

      for (const bad of badInputs) {
        const error = expectErr(validateMatchConfig(bad), 'non-plain input');
        expect(error.code).toBe('INVALID_CONFIG');
        expect(error.field).toBe('input');
        expect(error.message.length).toBeGreaterThan(0);
      }
    });

    it('[T2][F02] validateMatchConfig rejects invalid mode values with INVALID_MODE', () => {
      const badModes: readonly unknown[] = [undefined, null, '', 'guandan', 'DAGUAI', 6, {}];
      for (const badMode of badModes) {
        const error = expectErr(validateMatchConfig({ mode: badMode, seed: 1 }), 'bad mode');
        expect(error.code).toBe('INVALID_MODE');
        expect(error.field).toBe('mode');
        expect(error.message.length).toBeGreaterThan(0);
      }
    });

    it('[T2][F02] validateMatchConfig rejects non-safe-integer seeds and normalizes -0 while accepting safe integer boundaries', () => {
      const badSeeds: readonly unknown[] = [
        undefined,
        null,
        1.5,
        -0.1,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        Number.MAX_SAFE_INTEGER + 1,
        Number.MIN_SAFE_INTEGER - 1,
        '100',
      ];
      for (const badSeed of badSeeds) {
        const error = expectErr(validateMatchConfig({ mode: 'daguai', seed: badSeed }), 'bad seed');
        expect(error.code).toBe('INVALID_SEED');
        expect(error.field).toBe('seed');
      }

      const negZero = expectOk(validateMatchConfig({ mode: 'daguai', seed: -0 }));
      expect(Object.is(negZero.seed, 0)).toBe(true);

      const zero = expectOk(validateMatchConfig({ mode: 'daguai', seed: 0 }));
      expect(Object.is(zero.seed, 0)).toBe(true);

      const minSafe = expectOk(
        validateMatchConfig({ mode: 'zhongguai', seed: Number.MIN_SAFE_INTEGER }),
      );
      expect(minSafe.seed).toBe(Number.MIN_SAFE_INTEGER);

      const maxSafe = expectOk(
        validateMatchConfig({ mode: 'zhongguai', seed: Number.MAX_SAFE_INTEGER }),
      );
      expect(maxSafe.seed).toBe(Number.MAX_SAFE_INTEGER);
    });

    it('[T2][F02] validateMatchConfig rejects invalid dealerTeam and invalid preset with exact error codes', () => {
      const badDealers: readonly unknown[] = [-1, 2, 0.5, '0', null, Number.NaN];
      for (const dealerTeam of badDealers) {
        const error = expectErr(
          validateMatchConfig({ mode: 'daguai', seed: 1, dealerTeam }),
          'bad dealerTeam',
        );
        expect(error.code).toBe('INVALID_DEALER_TEAM');
        expect(error.field).toBe('dealerTeam');
      }

      const badPresets: readonly unknown[] = ['', 'classic', 'shanghai-tv', null, 0];
      for (const preset of badPresets) {
        const error = expectErr(
          validateMatchConfig({ mode: 'daguai', seed: 1, preset }),
          'bad preset',
        );
        expect(error.code).toBe('INVALID_PRESET');
        expect(error.field).toBe('preset');
      }
    });

    it('[T2][F02] validateMatchConfig rejects non-plain options and invalid values for every one of the 8 RuleOptions keys', () => {
      const nonPlainOptions: readonly unknown[] = [null, [], 'traditional', 123, new Date()];
      for (const badOpts of nonPlainOptions) {
        const error = expectErr(
          validateMatchConfig({ mode: 'daguai', seed: 1, options: badOpts }),
          'non-plain options',
        );
        expect(error.code).toBe('INVALID_RULE_OPTION');
        expect(error.field).toBe('options');
      }

      const invalidOptionCases: readonly (readonly [string, unknown])[] = [
        ['upgradeMode', 'fast'],
        ['targetLevel', 10],
        ['mustPlayTargetLevel', 'true'],
        ['wildcardRankMode', 'median'],
        ['flushTieBreakMode', 'suit'],
        ['jiefengMode', 'random'],
        ['tributeLeadMode', 'dealer'],
        ['cardCountVisibility', 'hidden'],
      ];

      for (const [key, badValue] of invalidOptionCases) {
        const opts: Record<string, unknown> = { [key]: badValue };
        const error = expectErr(
          validateMatchConfig({ mode: 'daguai', seed: 1, options: opts }),
          `bad option ${key}`,
        );
        expect(error.code).toBe('INVALID_RULE_OPTION');
        expect(error.field).toBe(`options.${key}`);
      }
    });

    it('[T2][F02] validateMatchConfig rejects unknown and __proto__ option keys, accepts null-prototype objects, and falls back on undefined option fields', () => {
      const unknownErr = expectErr(
        validateMatchConfig({ mode: 'daguai', seed: 1, options: { extraRule: true } }),
      );
      expect(unknownErr.code).toBe('INVALID_RULE_OPTION');
      expect(unknownErr.field).toBe('options.extraRule');

      const protoOptions: unknown = JSON.parse('{"__proto__":{"polluted":true}}');
      const protoErr = expectErr(
        validateMatchConfig({ mode: 'daguai', seed: 1, options: protoOptions }),
      );
      expect(protoErr.code).toBe('INVALID_RULE_OPTION');
      expect(protoErr.field).toBe('options.__proto__');

      const nullProtoInput: unknown = Object.create(null);
      if (typeof nullProtoInput === 'object' && nullProtoInput !== null) {
        const nullProtoOpts: unknown = Object.create(null);
        if (typeof nullProtoOpts === 'object' && nullProtoOpts !== null) {
          Reflect.set(nullProtoOpts, 'targetLevel', 5);
          Reflect.set(nullProtoOpts, 'jiefengMode', undefined);
        }
        Reflect.set(nullProtoInput, 'mode', 'zhongguai');
        Reflect.set(nullProtoInput, 'seed', 77);
        Reflect.set(nullProtoInput, 'preset', 'shanghai_tv');
        Reflect.set(nullProtoInput, 'options', nullProtoOpts);
      }

      const validated = expectOk(validateMatchConfig(nullProtoInput));
      expect(validated.mode).toBe('zhongguai');
      expect(validated.seed).toBe(77);
      expect(validated.options.targetLevel).toBe(5);
      expect(validated.options.jiefengMode).toBe(RULE_PRESETS.shanghai_tv.jiefengMode);
    });

    it('[T3][F02] pairwise mode x preset x dealerTeam x targetLevel validation aligns with createMatch initialization', () => {
      const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
      const presets: readonly RulePresetId[] = ['traditional', 'shanghai_tv'];
      const dealers: readonly TeamId[] = [0, 1];
      const targets: readonly TargetLevel[] = [14, 5, 'single_round'];

      let seed = 300;
      for (const mode of modes) {
        for (const preset of presets) {
          for (const dealerTeam of dealers) {
            for (const targetLevel of targets) {
              seed += 1;
              const validated = expectOk(
                validateMatchConfig({
                  mode,
                  seed,
                  preset,
                  dealerTeam,
                  options: { targetLevel },
                }),
              );
              const match = createMatch({
                mode: validated.mode,
                seed: validated.seed,
                preset: validated.preset,
                dealerTeam: validated.dealerTeam,
                options: validated.options,
              });
              expect(match.config).toBe(MODE_CONFIGS[mode]);
              expect(match.dealerTeam).toBe(dealerTeam);
              expect(match.currentTurnSeat).toBe(dealerTeam === 0 ? 0 : 1);
              expect(match.options.targetLevel).toBe(targetLevel);
              expect(match.options.upgradeMode).toBe(RULE_PRESETS[preset].upgradeMode);
              expect(match.hands.length).toBe(MODE_CONFIGS[mode].playerCount);
              assertCardConservation(match, `T3-F02 ${mode} ${preset} d=${dealerTeam}`);
            }
          }
        }
      }
    });

    it('[T3][F02] layered preset plus partial overrides preserve non-overridden fields identically in resolveRuleOptions and validateMatchConfig', () => {
      const overridesList: readonly Partial<RuleOptions>[] = [
        { wildcardRankMode: 'strongest' },
        { flushTieBreakMode: 'high_card', jiefengMode: 'teammate' },
        { tributeLeadMode: 'highest_tribute_giver', cardCountVisibility: 'always_visible' },
        { upgradeMode: 'traditional', mustPlayTargetLevel: false },
      ];
      const presets: readonly RulePresetId[] = ['traditional', 'shanghai_tv'];

      for (const preset of presets) {
        for (const overrides of overridesList) {
          const resolved = resolveRuleOptions(overrides, preset);
          const validated = expectOk(
            validateMatchConfig({ mode: 'daguai', seed: 512, preset, options: overrides }),
          );
          expect(validated.options).toEqual(resolved);
        }
      }
    });
  });

  describe('F03: Multi-Deck Shoe, Seeded PRNG & Equal Deal', () => {
    it('[T1][F03] createPrng generates identical deterministic next and nextInt sequences for matching seeds with strict instance isolation', () => {
      const a = createPrng(20261218);
      const b = createPrng(20261218);
      const c = createPrng(20261219);

      const seqA: number[] = [];
      const seqB: number[] = [];
      const seqC: number[] = [];

      for (let i = 0; i < 30; i += 1) {
        const va = a.next();
        const vc = c.next();
        expect(va).toBeGreaterThanOrEqual(0);
        expect(va).toBeLessThan(1);
        seqA.push(va);
        seqC.push(vc);
      }
      for (let i = 0; i < 30; i += 1) {
        seqB.push(b.next());
      }

      expect(seqA).toEqual(seqB);
      expect(seqA).not.toEqual(seqC);

      for (let i = 0; i < 20; i += 1) {
        const ia = a.nextInt(54);
        const ib = b.nextInt(54);
        expect(ia).toBe(ib);
        expect(Number.isInteger(ia)).toBe(true);
        expect(ia).toBeGreaterThanOrEqual(0);
        expect(ia).toBeLessThan(54);
      }
    });

    it('[T1][F03] createDeck builds exact 162-card daguai and 108-card zhongguai shoes with unique CSS-safe IDs and exact copy counts', () => {
      const modes: readonly (readonly [GuailuziMode, number, number])[] = [
        ['daguai', 3, 162],
        ['zhongguai', 2, 108],
      ];

      for (const [mode, deckCount, totalCards] of modes) {
        const deck = createDeck(mode);
        expect(deck.length).toBe(totalCards);

        const idSet = new Set<string>();
        const keyCounts = new Map<string, number>();

        for (const card of deck) {
          expect(idSet.has(card.id)).toBe(false);
          idSet.add(card.id);
          expect(card.deckIndex).toBeGreaterThanOrEqual(0);
          expect(card.deckIndex).toBeLessThan(deckCount);

          if (card.kind === 'regular') {
            expect(card.id).toBe(`d${card.deckIndex}-${card.suit}-${card.rank}`);
            const key = `${card.suit}-${card.rank}`;
            keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
          } else {
            expect(card.id).toBe(`d${card.deckIndex}-joker-${card.joker}`);
            const key = `joker-${card.joker}`;
            keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
          }
        }

        expect(keyCounts.size).toBe(54);
        for (const count of keyCounts.values()) {
          expect(count).toBe(deckCount);
        }
      }
    });

    it('[T1][F03] dealHands deals exact 6x27 and 4x27 hands with zero bottom cards and exact ID bijection with createDeck', () => {
      const cases: readonly (readonly [GuailuziMode, number, number])[] = [
        ['daguai', 6, 162],
        ['zhongguai', 4, 108],
      ];

      for (const [mode, players, totalCards] of cases) {
        const hands = dealHands(mode, 707);
        expect(hands.length).toBe(players);

        const dealtIds = new Set<string>();
        for (const hand of hands) {
          expect(hand.length).toBe(27);
          for (const card of hand) {
            expect(dealtIds.has(card.id)).toBe(false);
            dealtIds.add(card.id);
          }
        }

        const deckIds = new Set(createDeck(mode).map((card) => card.id));
        expect(dealtIds.size).toBe(totalCards);
        expect(dealtIds).toEqual(deckIds);
      }
    });

    it('[T1][F03] dealHands is deterministic per (mode, seed), diverges across seeds, and genuinely shuffles away from unshuffled slices', () => {
      const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
      for (const mode of modes) {
        const deal1 = dealHands(mode, 4242);
        const deal2 = dealHands(mode, 4242);
        const dealOther = dealHands(mode, 4243);
        const unshuffledFirst27 = createDeck(mode)
          .slice(0, 27)
          .map((card) => card.id);

        expect(deal1).toEqual(deal2);
        expect(deal1.map((h) => h.map((c) => c.id))).not.toEqual(
          dealOther.map((h) => h.map((c) => c.id)),
        );
        expect(requireDefined(deal1[0], 'seat0').map((c) => c.id)).not.toEqual(unshuffledFirst27);
      }
    });

    it('[T2][F03] createPrng normalizes boundary and exotic seeds deterministically with finite [0, 1) outputs', () => {
      const sample = (seed: number): readonly number[] => {
        const rng = createPrng(seed);
        return [rng.next(), rng.next(), rng.next(), rng.next(), rng.next()];
      };

      const sZero = sample(0);
      const sNegZero = sample(-0);
      const sNegOne = sample(-1);
      const sUintMax = sample(0xffffffff);
      const sTwo32 = sample(0x100000000);
      const sFloatA = sample(0.1);
      const sFloatB = sample(0.9);
      const sMaxSafe = sample(Number.MAX_SAFE_INTEGER);
      const sMinSafe = sample(Number.MIN_SAFE_INTEGER);
      const sNan = sample(Number.NaN);
      const sPosInf = sample(Number.POSITIVE_INFINITY);
      const sNegInf = sample(Number.NEGATIVE_INFINITY);

      expect(sZero).toEqual(sNegZero);
      expect(sNegOne).not.toEqual(sUintMax);
      expect(sZero).not.toEqual(sTwo32);
      expect(sFloatA).not.toEqual(sFloatB);
      expect(sPosInf).not.toEqual(sNegInf);
      expect(sNan).toEqual(sample(Number.NaN));

      const allSamples = [
        sZero,
        sNegOne,
        sUintMax,
        sTwo32,
        sFloatA,
        sFloatB,
        sMaxSafe,
        sMinSafe,
        sNan,
        sPosInf,
        sNegInf,
      ];
      for (const seq of allSamples) {
        for (const value of seq) {
          expect(Number.isFinite(value)).toBe(true);
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThan(1);
        }
      }
    });

    it('[T2][F03] rng.nextInt accepts exact boundary bounds 1 and 2^32 and throws RangeError on invalid bounds', () => {
      const rng = createPrng(1337);
      for (let i = 0; i < 10; i += 1) {
        expect(rng.nextInt(1)).toBe(0);
      }

      const largeVal = rng.nextInt(0x100000000);
      expect(Number.isInteger(largeVal)).toBe(true);
      expect(largeVal).toBeGreaterThanOrEqual(0);
      expect(largeVal).toBeLessThan(0x100000000);

      const badBounds: readonly number[] = [
        0,
        -1,
        0.5,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        0x100000001,
      ];
      for (const bound of badBounds) {
        expect(() => rng.nextInt(bound)).toThrow(RangeError);
      }
    });

    it('[T2][F03] shuffleWithRng handles edge arrays purely and covers all 6 permutations of [0, 1, 2]', () => {
      expect(shuffleWithRng([], createPrng(1))).toEqual([]);
      expect(shuffleWithRng(['only'], createPrng(1))).toEqual(['only']);

      const duplicates = [1, 1, 2, 2];
      const shufDup = shuffleWithRng(duplicates, createPrng(2));
      expect(shufDup.slice().sort((a, b) => a - b)).toEqual([1, 1, 2, 2]);

      const withUndefined: readonly (number | undefined)[] = [undefined, 1, undefined, 2];
      const shufUndef = shuffleWithRng(withUndefined, createPrng(3));
      expect(shufUndef.length).toBe(4);
      expect(shufUndef.filter((v) => v === undefined).length).toBe(2);

      const seenPermutations = new Set<string>();
      for (let seed = 1; seed <= 80; seed += 1) {
        const perm = shuffleWithRng([0, 1, 2], createPrng(seed));
        seenPermutations.add(perm.join(','));
      }
      expect(seenPermutations.size).toBe(6);
    });

    it('[T2][F03] createPrng maintains uniform distribution across 10000 next draws and unbiased nextInt(6) across 12000 draws', () => {
      const rng = createPrng(20260001);
      const deciles = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      let sum = 0;

      for (let i = 0; i < 10_000; i += 1) {
        const value = rng.next();
        sum += value;
        const bucket = Math.min(9, Math.floor(value * 10));
        const prev = requireDefined(deciles[bucket], `decile ${bucket}`);
        deciles[bucket] = prev + 1;
      }

      const mean = sum / 10_000;
      expect(mean).toBeGreaterThanOrEqual(0.47);
      expect(mean).toBeLessThanOrEqual(0.53);
      for (const count of deciles) {
        expect(count).toBeGreaterThan(800);
      }

      const buckets = [0, 0, 0, 0, 0, 0];
      for (let i = 0; i < 12_000; i += 1) {
        const face = rng.nextInt(6);
        const prev = requireDefined(buckets[face], `bucket ${face}`);
        buckets[face] = prev + 1;
      }
      for (const count of buckets) {
        expect(count).toBeGreaterThanOrEqual(1900);
        expect(count).toBeLessThanOrEqual(2100);
      }
    });

    it('[T2][F03] dealHands conserves exact multi-deck multiplicity across extreme boundary seeds', () => {
      const boundarySeeds: readonly number[] = [
        0,
        -0,
        -1,
        Number.MIN_SAFE_INTEGER,
        Number.MAX_SAFE_INTEGER,
      ];
      const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];

      for (const mode of modes) {
        const expectedIds = new Set(createDeck(mode).map((c) => c.id));
        for (const seed of boundarySeeds) {
          const hands = dealHands(mode, seed);
          const dealt = new Set<string>();
          for (const hand of hands) {
            expect(hand.length).toBe(27);
            for (const card of hand) {
              dealt.add(card.id);
            }
          }
          expect(dealt).toEqual(expectedIds);
        }
        expect(dealHands(mode, 0)).toEqual(dealHands(mode, -0));
      }
    });

    it('[T2][F03] SUITS and REGULAR_RANKS align exhaustively with every regular card in createDeck across all deckIndex layers', () => {
      expect(SUITS).toEqual(['spades', 'hearts', 'clubs', 'diamonds']);
      expect(REGULAR_RANKS).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);

      const modes: readonly (readonly [GuailuziMode, number])[] = [
        ['daguai', 3],
        ['zhongguai', 2],
      ];

      for (const [mode, deckCount] of modes) {
        const deck = createDeck(mode);
        const regularIds = new Set(
          deck.filter((card) => card.kind === 'regular').map((card) => card.id),
        );
        expect(regularIds.size).toBe(deckCount * SUITS.length * REGULAR_RANKS.length);

        for (let deckIndex = 0; deckIndex < deckCount; deckIndex += 1) {
          for (const suit of SUITS) {
            for (const rank of REGULAR_RANKS) {
              expect(regularIds.has(`d${deckIndex}-${suit}-${rank}`)).toBe(true);
            }
          }
        }
      }
    });

    it('[T3][F03] cross-mode seed and deal consistency aligns dealHands per-seat multisets with createMatch hands', () => {
      const sharedSeed = 20260777;
      const daguaiHands = dealHands('daguai', sharedSeed);
      const zhongguaiHands = dealHands('zhongguai', sharedSeed);
      const daguaiMatch = createMatch({ mode: 'daguai', seed: sharedSeed });
      const zhongguaiMatch = createMatch({ mode: 'zhongguai', seed: sharedSeed });

      expect(daguaiHands.length).toBe(6);
      expect(zhongguaiHands.length).toBe(4);

      for (let seat = 0; seat < 6; seat += 1) {
        const dealtIds = requireDefined(daguaiHands[seat], `daguai dealt ${seat}`)
          .map((c) => c.id)
          .sort();
        const matchIds = requireDefined(daguaiMatch.hands[seat], `daguai match ${seat}`)
          .map((c) => c.id)
          .sort();
        expect(matchIds).toEqual(dealtIds);
      }

      for (let seat = 0; seat < 4; seat += 1) {
        const dealtIds = requireDefined(zhongguaiHands[seat], `zhongguai dealt ${seat}`)
          .map((c) => c.id)
          .sort();
        const matchIds = requireDefined(zhongguaiMatch.hands[seat], `zhongguai match ${seat}`)
          .map((c) => c.id)
          .sort();
        expect(matchIds).toEqual(dealtIds);
      }
    });
  });

  describe('F04: Dynamic Trump Rank Ordering & Hand Sorting', () => {
    it('[T1][F04] cardEffectiveRank and naturalRank map all 52 regular cards and both jokers accurately', () => {
      for (const suit of SUITS) {
        for (const rank of REGULAR_RANKS) {
          const card = makeRegularCard(suit, rank, 0);
          expect(cardEffectiveRank(card)).toBe(rank);
          expect(naturalRank(card)).toBe(rank);
        }
      }

      const small = makeJokerCard('small', 0);
      const big = makeJokerCard('big', 0);
      expect(cardEffectiveRank(small)).toBe('small_joker');
      expect(naturalRank(small)).toBeNull();
      expect(cardEffectiveRank(big)).toBe('big_joker');
      expect(naturalRank(big)).toBeNull();
    });

    it('[T1][F04] effectiveRankPower and compareEffectiveRanks establish exact total order 0..14 for every trumpRank 2..14', () => {
      for (const trump of REGULAR_RANKS) {
        const powers = new Set<number>();
        for (const rank of ALL_EFFECTIVE_RANKS) {
          const power = effectiveRankPower(rank, trump);
          expect(power).toBeGreaterThanOrEqual(0);
          expect(power).toBeLessThanOrEqual(14);
          powers.add(power);
        }
        expect(powers.size).toBe(15);
        expect(effectiveRankPower(trump, trump)).toBe(12);
        expect(effectiveRankPower('small_joker', trump)).toBe(13);
        expect(effectiveRankPower('big_joker', trump)).toBe(14);

        const nonTrumps = REGULAR_RANKS.filter((r) => r !== trump);
        for (let i = 0; i < nonTrumps.length - 1; i += 1) {
          const low = requireDefined(nonTrumps[i], 'low');
          const high = requireDefined(nonTrumps[i + 1], 'high');
          expect(effectiveRankPower(low, trump)).toBeLessThan(effectiveRankPower(high, trump));
          expect(compareEffectiveRanks(low, high, trump)).toBe(-1);
          expect(compareEffectiveRanks(high, low, trump)).toBe(1);
        }

        const highestNonTrump = requireDefined(nonTrumps[nonTrumps.length - 1], 'highestNonTrump');
        expect(effectiveRankPower(highestNonTrump, trump)).toBe(11);
        expect(compareEffectiveRanks(trump, highestNonTrump, trump)).toBe(1);
        expect(compareEffectiveRanks('small_joker', trump, trump)).toBe(1);
        expect(compareEffectiveRanks('big_joker', 'small_joker', trump)).toBe(1);
        expect(compareEffectiveRanks(trump, trump, trump)).toBe(0);
      }
    });

    it('[T1][F04] sortHand rank mode orders descending by dynamic trump power with suit, deckIndex, and id tie-breakers', () => {
      const cards: readonly Card[] = [
        makeRegularCard('diamonds', 7, 1),
        makeRegularCard('spades', 14, 0),
        makeRegularCard('clubs', 7, 0),
        makeRegularCard('hearts', 7, 0),
        makeRegularCard('spades', 7, 0),
        makeRegularCard('diamonds', 7, 0),
        makeJokerCard('small', 1),
        makeJokerCard('big', 0),
        makeJokerCard('small', 0),
        makeRegularCard('spades', 2, 0),
      ];

      const sorted = sortHand(cards, 7, 'rank');
      expect(sorted.map((c) => c.id)).toEqual([
        'd0-joker-big',
        'd0-joker-small',
        'd1-joker-small',
        'd0-spades-7',
        'd0-hearts-7',
        'd0-clubs-7',
        'd0-diamonds-7',
        'd1-diamonds-7',
        'd0-spades-14',
        'd0-spades-2',
      ]);
    });

    it('[T1][F04] sortHand suit mode orders jokers first then spades->hearts->clubs->diamonds with trump elevated inside each suit', () => {
      const cards: readonly Card[] = [
        makeRegularCard('diamonds', 14, 0),
        makeRegularCard('diamonds', 5, 0),
        makeRegularCard('clubs', 13, 0),
        makeRegularCard('hearts', 5, 0),
        makeRegularCard('hearts', 14, 0),
        makeRegularCard('spades', 3, 0),
        makeRegularCard('spades', 5, 0),
        makeRegularCard('spades', 14, 0),
        makeJokerCard('small', 0),
        makeJokerCard('big', 0),
      ];

      const sorted = sortHand(cards, 5, 'suit');
      expect(sorted.map((c) => c.id)).toEqual([
        'd0-joker-big',
        'd0-joker-small',
        'd0-spades-5',
        'd0-spades-14',
        'd0-spades-3',
        'd0-hearts-5',
        'd0-hearts-14',
        'd0-clubs-13',
        'd0-diamonds-5',
        'd0-diamonds-14',
      ]);
    });

    it('[T1][F04] formatRankLabel formats all 15 effective ranks and nextLevelRank advances nominal levels', () => {
      const expectedLabels: readonly (readonly [EffectiveRank, string])[] = [
        [2, '2'],
        [3, '3'],
        [4, '4'],
        [5, '5'],
        [6, '6'],
        [7, '7'],
        [8, '8'],
        [9, '9'],
        [10, '10'],
        [11, 'J'],
        [12, 'Q'],
        [13, 'K'],
        [14, 'A'],
        ['small_joker', '小怪'],
        ['big_joker', '大怪'],
      ];

      for (const [rank, label] of expectedLabels) {
        expect(formatRankLabel(rank)).toBe(label);
      }

      expect(nextLevelRank(2, 1, 14, true)).toBe(3);
      expect(nextLevelRank(2, 3, 14, true)).toBe(5);
      expect(nextLevelRank(12, 2, 14, true)).toBe(14);
      expect(nextLevelRank(2, 2, 5, true)).toBe(4);
    });

    it('[T2][F04] extreme trump boundaries: trumpRank 2 elevates 2 above A with 3 lowest, trumpRank 14 elevates A above K with 2 lowest', () => {
      expect(effectiveRankPower(2, 2)).toBe(12);
      expect(effectiveRankPower(14, 2)).toBe(11);
      expect(effectiveRankPower(3, 2)).toBe(0);
      expect(compareEffectiveRanks(2, 14, 2)).toBe(1);
      expect(compareEffectiveRanks(3, 4, 2)).toBe(-1);

      expect(effectiveRankPower(14, 14)).toBe(12);
      expect(effectiveRankPower(13, 14)).toBe(11);
      expect(effectiveRankPower(2, 14)).toBe(0);
      expect(compareEffectiveRanks(14, 13, 14)).toBe(1);
      expect(compareEffectiveRanks(2, 3, 14)).toBe(-1);
    });

    it('[T2][F04] sortHand handles empty hand, 1-card hand, id tie-break on colliding cards, and strict idempotence', () => {
      expect(sortHand([], 2, 'rank')).toEqual([]);
      expect(sortHand([], 2, 'suit')).toEqual([]);

      const single = [makeRegularCard('hearts', 9, 0)];
      expect(sortHand(single, 2, 'rank')).toEqual(single);

      const colliding: readonly Card[] = [
        makeRegularCard('spades', 8, 0, 'custom-z'),
        makeRegularCard('spades', 8, 0, 'custom-a'),
        makeRegularCard('spades', 8, 0, 'custom-m'),
      ];
      expect(sortHand(colliding, 2, 'rank').map((c) => c.id)).toEqual([
        'custom-a',
        'custom-m',
        'custom-z',
      ]);

      const hand = requireDefined(dealHands('daguai', 314)[0], 'seat0');
      const modes: readonly HandSortMode[] = ['rank', 'suit'];
      for (const mode of modes) {
        const once = sortHand(hand, 10, mode);
        const twice = sortHand(once, 10, mode);
        expect(twice).toEqual(once);
      }
    });

    it('[T2][F04] nextLevelRank clamps overshoot under mustPlayTargetLevel true and skips target under mustPlayTargetLevel false', () => {
      expect(nextLevelRank(13, 2, 14, true)).toBe(14);
      expect(nextLevelRank(13, 3, 14, true)).toBe(14);
      expect(nextLevelRank(4, 3, 5, true)).toBe(5);
      expect(nextLevelRank(5, 1, 5, true)).toBe(5);
      expect(nextLevelRank(14, 2, 14, true)).toBe(14);

      expect(nextLevelRank(4, 2, 5, false)).toBe(6);
      expect(nextLevelRank(13, 3, 14, false)).toBe(14);
    });

    it('[T2][F04] nextLevelRank preserves current rank on non-advancing, invalid, single_round, or current-above-target inputs', () => {
      expect(nextLevelRank(6, 0, 14, true)).toBe(6);
      expect(nextLevelRank(6, -2, 14, true)).toBe(6);
      expect(nextLevelRank(6, 0.5, 14, true)).toBe(6);
      expect(nextLevelRank(6, Number.NaN, 14, true)).toBe(6);
      expect(nextLevelRank(6, Number.POSITIVE_INFINITY, 14, true)).toBe(6);
      expect(nextLevelRank(6, Number.NEGATIVE_INFINITY, 14, true)).toBe(6);
      expect(nextLevelRank(6, 3, 'single_round', true)).toBe(6);
      expect(nextLevelRank(7, 1, 5, true)).toBe(7);
      expect(nextLevelRank(7, 2, 5, true)).toBe(7);
    });

    it('[T2][F04] suit-independence invariant holds across all trumpRanks 2..14 and all 13 regular ranks', () => {
      for (const trump of REGULAR_RANKS) {
        for (const rank of REGULAR_RANKS) {
          const cardsBySuit: readonly Card[] = SUITS.map((suit: Suit) =>
            makeRegularCard(suit, rank, 0),
          );
          const first = requireDefined(cardsBySuit[0], 'spades card');
          const firstRank = cardEffectiveRank(first);
          const firstPower = effectiveRankPower(firstRank, trump);

          for (const card of cardsBySuit) {
            const eff = cardEffectiveRank(card);
            expect(effectiveRankPower(eff, trump)).toBe(firstPower);
            expect(compareEffectiveRanks(eff, firstRank, trump)).toBe(0);
          }
        }
      }
    });

    it('[T3][F04] dynamic trumpRank x sortBy x evaluatePlay interaction conserves 27-card dealt hands and aligns single-card powers', () => {
      const modes: readonly GuailuziMode[] = ['daguai', 'zhongguai'];
      const trumps: readonly RegularRank[] = [2, 7, 14];

      for (const mode of modes) {
        const hand = requireDefined(dealHands(mode, 20264)[0], `${mode} seat0`);
        const originalIdSet = new Set(hand.map((c) => c.id));

        for (const trump of trumps) {
          const byRank = sortHand(hand, trump, 'rank');
          const bySuit = sortHand(byRank, trump, 'suit');
          const backToRank = sortHand(bySuit, trump, 'rank');

          expect(byRank.length).toBe(27);
          expect(new Set(byRank.map((c) => c.id))).toEqual(originalIdSet);
          expect(new Set(bySuit.map((c) => c.id))).toEqual(originalIdSet);
          expect(backToRank).toEqual(byRank);

          let prevPower = 15;
          for (const card of byRank) {
            const single = expectOk(evaluatePlay([card], trump));
            expect(single.road).toBe(1);
            if (single.road === 1) {
              expect(single.power).toBe(effectiveRankPower(cardEffectiveRank(card), trump));
              expect(single.power).toBeLessThanOrEqual(prevPower);
              prevPower = single.power;
            }
          }
        }
      }
    });
  });
});
