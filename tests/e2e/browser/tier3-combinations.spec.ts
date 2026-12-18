import { test, expect } from './helpers/fixtures';
import {
  playOneHumanTurn,
  readSeatPlayState,
  safeText,
  waitForActionablePhase,
} from './helpers/gameDriver';
import {
  SHANGHAI_TV_RULE_VALUES,
  TRADITIONAL_RULE_VALUES,
  type BrowserCardVisibility,
  type BrowserDifficulty,
  type BrowserFlushTieBreak,
  type BrowserJiefengMode,
  type BrowserMode,
  type BrowserPreset,
  type BrowserSpeedTier,
  type BrowserTargetLevel,
  type BrowserTributeLead,
  type BrowserUpgradeMode,
  type BrowserWildcardMode,
} from './helpers/pom';

interface PairwiseLobbyRow {
  readonly id: string;
  readonly featureTag: string;
  readonly mode: BrowserMode;
  readonly preset: BrowserPreset;
  readonly upgradeMode: BrowserUpgradeMode;
  readonly targetLevel: BrowserTargetLevel;
  readonly wildcardRankMode: BrowserWildcardMode;
  readonly flushTieBreakMode: BrowserFlushTieBreak;
  readonly jiefengMode: BrowserJiefengMode;
  readonly tributeLeadMode: BrowserTributeLead;
  readonly cardCountVisibility: BrowserCardVisibility;
  readonly difficulty: BrowserDifficulty;
  readonly speedTier: BrowserSpeedTier;
  readonly seed: string;
}

const PAIRWISE_COVERING_ARRAY: readonly PairwiseLobbyRow[] = [
  {
    id: 'T3-01',
    featureTag: 'F02',
    mode: 'zhongguai',
    preset: 'shanghai_tv',
    upgradeMode: 'shanghai_tv',
    targetLevel: '5',
    wildcardRankMode: 'strongest',
    flushTieBreakMode: 'high_card',
    jiefengMode: 'next_seat',
    tributeLeadMode: 'first_finisher',
    cardCountVisibility: 'strict_10',
    difficulty: 'normal',
    speedTier: 'normal',
    seed: '3001',
  },
  {
    id: 'T3-02',
    featureTag: 'F02',
    mode: 'daguai',
    preset: 'traditional',
    upgradeMode: 'traditional',
    targetLevel: '14',
    wildcardRankMode: 'strongest',
    flushTieBreakMode: 'lexicographic',
    jiefengMode: 'teammate',
    tributeLeadMode: 'highest_tribute_giver',
    cardCountVisibility: 'always_visible',
    difficulty: 'easy',
    speedTier: 'fast',
    seed: '3002',
  },
  {
    id: 'T3-03',
    featureTag: 'F10',
    mode: 'zhongguai',
    preset: 'traditional',
    upgradeMode: 'traditional',
    targetLevel: 'single_round',
    wildcardRankMode: 'weakest',
    flushTieBreakMode: 'high_card',
    jiefengMode: 'teammate',
    tributeLeadMode: 'highest_tribute_giver',
    cardCountVisibility: 'strict_10',
    difficulty: 'hard',
    speedTier: 'slow',
    seed: '3003',
  },
  {
    id: 'T3-04',
    featureTag: 'F10',
    mode: 'daguai',
    preset: 'shanghai_tv',
    upgradeMode: 'shanghai_tv',
    targetLevel: 'single_round',
    wildcardRankMode: 'weakest',
    flushTieBreakMode: 'lexicographic',
    jiefengMode: 'next_seat',
    tributeLeadMode: 'first_finisher',
    cardCountVisibility: 'always_visible',
    difficulty: 'hard',
    speedTier: 'fast',
    seed: '3004',
  },
  {
    id: 'T3-05',
    featureTag: 'F11',
    mode: 'daguai',
    preset: 'traditional',
    upgradeMode: 'traditional',
    targetLevel: '5',
    wildcardRankMode: 'weakest',
    flushTieBreakMode: 'lexicographic',
    jiefengMode: 'next_seat',
    tributeLeadMode: 'highest_tribute_giver',
    cardCountVisibility: 'always_visible',
    difficulty: 'normal',
    speedTier: 'normal',
    seed: '3005',
  },
  {
    id: 'T3-06',
    featureTag: 'F11',
    mode: 'zhongguai',
    preset: 'shanghai_tv',
    upgradeMode: 'shanghai_tv',
    targetLevel: '14',
    wildcardRankMode: 'weakest',
    flushTieBreakMode: 'lexicographic',
    jiefengMode: 'next_seat',
    tributeLeadMode: 'first_finisher',
    cardCountVisibility: 'strict_10',
    difficulty: 'easy',
    speedTier: 'slow',
    seed: '3006',
  },
  {
    id: 'T3-07',
    featureTag: 'F13',
    mode: 'daguai',
    preset: 'traditional',
    upgradeMode: 'shanghai_tv',
    targetLevel: 'single_round',
    wildcardRankMode: 'strongest',
    flushTieBreakMode: 'high_card',
    jiefengMode: 'teammate',
    tributeLeadMode: 'first_finisher',
    cardCountVisibility: 'always_visible',
    difficulty: 'normal',
    speedTier: 'slow',
    seed: '3007',
  },
  {
    id: 'T3-08',
    featureTag: 'F14',
    mode: 'daguai',
    preset: 'shanghai_tv',
    upgradeMode: 'traditional',
    targetLevel: '5',
    wildcardRankMode: 'strongest',
    flushTieBreakMode: 'high_card',
    jiefengMode: 'teammate',
    tributeLeadMode: 'highest_tribute_giver',
    cardCountVisibility: 'strict_10',
    difficulty: 'easy',
    speedTier: 'fast',
    seed: '3008',
  },
  {
    id: 'T3-09',
    featureTag: 'F15',
    mode: 'zhongguai',
    preset: 'traditional',
    upgradeMode: 'traditional',
    targetLevel: '14',
    wildcardRankMode: 'strongest',
    flushTieBreakMode: 'high_card',
    jiefengMode: 'teammate',
    tributeLeadMode: 'first_finisher',
    cardCountVisibility: 'always_visible',
    difficulty: 'hard',
    speedTier: 'normal',
    seed: '3009',
  },
  {
    id: 'T3-10',
    featureTag: 'F16',
    mode: 'daguai',
    preset: 'shanghai_tv',
    upgradeMode: 'shanghai_tv',
    targetLevel: 'single_round',
    wildcardRankMode: 'weakest',
    flushTieBreakMode: 'lexicographic',
    jiefengMode: 'next_seat',
    tributeLeadMode: 'highest_tribute_giver',
    cardCountVisibility: 'strict_10',
    difficulty: 'easy',
    speedTier: 'normal',
    seed: '3010',
  },
  {
    id: 'T3-11',
    featureTag: 'F18',
    mode: 'zhongguai',
    preset: 'shanghai_tv',
    upgradeMode: 'traditional',
    targetLevel: '14',
    wildcardRankMode: 'weakest',
    flushTieBreakMode: 'lexicographic',
    jiefengMode: 'next_seat',
    tributeLeadMode: 'first_finisher',
    cardCountVisibility: 'strict_10',
    difficulty: 'normal',
    speedTier: 'fast',
    seed: '3011',
  },
  {
    id: 'T3-12',
    featureTag: 'F18',
    mode: 'zhongguai',
    preset: 'shanghai_tv',
    upgradeMode: 'shanghai_tv',
    targetLevel: '5',
    wildcardRankMode: 'weakest',
    flushTieBreakMode: 'high_card',
    jiefengMode: 'next_seat',
    tributeLeadMode: 'first_finisher',
    cardCountVisibility: 'always_visible',
    difficulty: 'hard',
    speedTier: 'slow',
    seed: '3012',
  },
];

test.describe('Tier 3 — Pairwise Combinatorial & Cross-Feature Interactions (Browser E2E)', () => {
  for (const row of PAIRWISE_COVERING_ARRAY) {
    test(
      `${row.id} [${row.featureTag}]: Pairwise Lobby & Live Turn (${row.mode} / ${row.preset} / ${row.targetLevel} / ${row.wildcardRankMode} / ${row.flushTieBreakMode} / ${row.jiefengMode} / ${row.tributeLeadMode} / ${row.cardCountVisibility} / ${row.difficulty} / ${row.speedTier})`,
      async ({ app }) => {
        test.setTimeout(45_000);
        const seatCount = row.mode === 'daguai' ? 6 : 4;

        await app.gotoLobby();
        await app.configureLobby(row);

        await expect(app.selectUpgradeMode).toHaveValue(row.upgradeMode);
        await expect(app.selectTargetLevel).toHaveValue(row.targetLevel);
        await expect(app.selectWildcardMode).toHaveValue(row.wildcardRankMode);
        await expect(app.selectFlushTiebreak).toHaveValue(row.flushTieBreakMode);
        await expect(app.selectJiefengMode).toHaveValue(row.jiefengMode);
        await expect(app.selectTributeLead).toHaveValue(row.tributeLeadMode);
        await expect(app.selectCardVisibility).toHaveValue(row.cardCountVisibility);
        await expect(app.selectDifficulty).toHaveValue(row.difficulty);

        await app.startMatch();
        await app.assertSeatTopology(seatCount);
        await expect(app.roundNumber).toContainText('1');
        await expect(app.team0Level).toContainText('2');
        await expect(app.team1Level).toContainText('2');
        await expect(app.currentTrump).toContainText('2');
        await app.assertOpponentCountVisibility(seatCount, row.cardCountVisibility);

        const phase = await waitForActionablePhase(app);
        expect(phase).toBe('human_turn');

        const seat1PlayBefore = await readSeatPlayState(app, 1);
        const seat1CountBefore = await safeText(app.seatCount(1));
        const seat1StatusBefore = await safeText(app.seatStatus(1));
        const downstreamBefore: {
          readonly seatIndex: number;
          readonly playSignature: string;
          readonly countText: string;
        }[] = [];
        for (let seatIndex = 2; seatIndex < seatCount; seatIndex += 1) {
          downstreamBefore.push({
            seatIndex,
            playSignature: (await readSeatPlayState(app, seatIndex)).signature,
            countText: await safeText(app.seatCount(seatIndex)),
          });
        }

        const outcome = await playOneHumanTurn(app, seatCount);
        expect(outcome).toBe('played');
        expect(await app.humanCards.count()).toBeLessThan(27);

        await expect
          .poll(
            async () => {
              if (await app.matchOverModal.isVisible()) {
                return 'match_over';
              }
              if (await app.roundSummaryModal.isVisible()) {
                return 'round_over';
              }
              if ((await app.btnHint.isEnabled()) || (await app.btnPass.isEnabled())) {
                return 'turn_returned';
              }

              const seat1PlayNow = await readSeatPlayState(app, 1);
              if (seat1PlayNow.nonEmpty && seat1PlayNow.signature !== seat1PlayBefore.signature) {
                return 'seat1_played';
              }

              const seat1CountNow = await safeText(app.seatCount(1));
              if (seat1CountNow !== seat1CountBefore) {
                return 'seat1_count_changed';
              }

              const seat1StatusNow = await safeText(app.seatStatus(1));
              if (
                seat1StatusNow !== seat1StatusBefore &&
                /不出|过|pass|出完|头家|二家|三家/i.test(seat1StatusNow) &&
                !/思考|等待|回合|轮到/.test(seat1StatusNow)
              ) {
                return 'seat1_status_acted';
              }

              for (const prior of downstreamBefore) {
                const downstreamPlayNow = await readSeatPlayState(app, prior.seatIndex);
                if (
                  downstreamPlayNow.nonEmpty &&
                  downstreamPlayNow.signature !== prior.playSignature
                ) {
                  return 'downstream_played';
                }
                const downstreamCountNow = await safeText(app.seatCount(prior.seatIndex));
                if (downstreamCountNow !== prior.countText) {
                  return 'downstream_count_changed';
                }
              }

              return 'waiting';
            },
            {
              timeout: 20_000,
              message: `Expected real bot progression after opening human play in ${row.id}`,
            },
          )
          .not.toBe('waiting');
      },
    );
  }

  test('T3-13 [F20]: Preset overrides custom toggles, custom overrides persist over reload into live 4-seat game', async ({
    app,
    page,
  }) => {
    await app.gotoLobby();

    await app.presetTraditional.click();
    await app.assertRuleSelectValues(TRADITIONAL_RULE_VALUES);

    await app.presetShanghaiTv.click();
    await app.assertRuleSelectValues(SHANGHAI_TV_RULE_VALUES);

    await app.configureLobby({
      mode: 'zhongguai',
      targetLevel: 'single_round',
      flushTieBreakMode: 'high_card',
      jiefengMode: 'teammate',
      tributeLeadMode: 'highest_tribute_giver',
      cardCountVisibility: 'always_visible',
      difficulty: 'hard',
      speedTier: 'fast',
    });

    await expect(app.selectUpgradeMode).toHaveValue('shanghai_tv');
    await expect(app.selectWildcardMode).toHaveValue('weakest');
    await expect(app.selectTargetLevel).toHaveValue('single_round');
    await expect(app.selectFlushTiebreak).toHaveValue('high_card');
    await expect(app.selectJiefengMode).toHaveValue('teammate');
    await expect(app.selectTributeLead).toHaveValue('highest_tribute_giver');
    await expect(app.selectCardVisibility).toHaveValue('always_visible');
    await expect(app.selectDifficulty).toHaveValue('hard');

    await page.reload();
    await expect(app.lobbyScreen).toBeVisible();

    await expect(app.selectUpgradeMode).toHaveValue('shanghai_tv');
    await expect(app.selectWildcardMode).toHaveValue('weakest');
    await expect(app.selectTargetLevel).toHaveValue('single_round');
    await expect(app.selectFlushTiebreak).toHaveValue('high_card');
    await expect(app.selectJiefengMode).toHaveValue('teammate');
    await expect(app.selectTributeLead).toHaveValue('highest_tribute_giver');
    await expect(app.selectCardVisibility).toHaveValue('always_visible');
    await expect(app.selectDifficulty).toHaveValue('hard');

    await app.startMatch();
    await app.assertSeatTopology(4);
    await app.assertOpponentCountVisibility(4, 'always_visible');

    await app.btnBackLobby.click();
    await expect(app.lobbyScreen).toBeVisible();
    await app.presetTraditional.click();
    await app.assertRuleSelectValues(TRADITIONAL_RULE_VALUES);
  });

  test('T3-14 [F21]: In-game select-speed adjustment and rules-modal mid-turn preserve selection without stalling AI', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      targetLevel: 'single_round',
      speedTier: 'fast',
      seed: '3114',
    });

    const phase = await waitForActionablePhase(app);
    expect(phase).toBe('human_turn');

    await app.btnHint.click();
    const selectedIdsBefore = (await app.getHumanHandCards())
      .filter((card) => card.selected)
      .map((card) => card.cardId);
    expect(selectedIdsBefore.length).toBeGreaterThanOrEqual(1);
    await expect(app.btnPlay).toBeEnabled();

    const slowVal = await app.selectSpeedTier('game', 'slow');
    const fastVal = await app.selectSpeedTier('game', 'fast');
    expect(slowVal).not.toBe(fastVal);

    await app.btnRules.click();
    await expect(app.rulesModal).toBeVisible();
    expect(((await app.rulesModal.textContent()) ?? '').trim().length).toBeGreaterThan(20);
    await app.btnCloseRules.click();
    await expect(app.rulesModal).not.toBeVisible();

    const selectedIdsAfter = (await app.getHumanHandCards())
      .filter((card) => card.selected)
      .map((card) => card.cardId);
    expect(selectedIdsAfter).toEqual(selectedIdsBefore);
    await expect(app.btnPlay).toBeEnabled();

    await app.btnPlay.click();
    await expect(app.humanCards).toHaveCount(27 - selectedIdsBefore.length);

    const nextPhase = await waitForActionablePhase(app);
    expect(['human_turn', 'round_over', 'match_over']).toContain(nextPhase);
  });

  test('T3-15 [F02]: Full mode-switch round-trip (daguai -> back-lobby -> zhongguai -> restart-match)', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '3115',
    });

    await app.assertSeatTopology(6);
    await waitForActionablePhase(app);
    const daguaiOutcome = await playOneHumanTurn(app, 6);
    expect(daguaiOutcome).toBe('played');
    expect(await app.humanCards.count()).toBeLessThan(27);

    await app.btnBackLobby.click();
    await expect(app.lobbyScreen).toBeVisible();
    await expect(app.gameScreen).not.toBeVisible();

    await app.startMatch({
      mode: 'zhongguai',
      preset: 'shanghai_tv',
      speedTier: 'fast',
      seed: '3115',
    });

    await app.assertSeatTopology(4);
    await expect(app.roundNumber).toContainText('1');
    await waitForActionablePhase(app);
    const zhongguaiOutcome = await playOneHumanTurn(app, 4);
    expect(zhongguaiOutcome).toBe('played');
    expect(await app.humanCards.count()).toBeLessThan(27);

    await app.btnRestartMatch.click();
    await expect(app.gameScreen).toBeVisible();
    await app.assertSeatTopology(4);
    await expect(app.humanCards).toHaveCount(27);
    await expect(app.roundNumber).toContainText('1');
    await expect(app.team0Level).toContainText('2');
    await expect(app.team1Level).toContainText('2');

    await waitForActionablePhase(app);
    const restartedOutcome = await playOneHumanTurn(app, 4);
    expect(restartedOutcome).toBe('played');
    expect(await app.humanCards.count()).toBeLessThan(27);
  });

  test('T3-16 [F04]: btn-sort combined with btn-hint, btn-clear, and btn-play conserves multiset and plays cleanly', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '3116',
    });

    const phase = await waitForActionablePhase(app);
    expect(phase).toBe('human_turn');

    const sigBefore = await app.readHandSignature();
    expect(sigBefore.orderedTestIds.length).toBe(27);

    await app.btnHint.click();
    expect(await app.selectedHumanCards.count()).toBeGreaterThanOrEqual(1);
    await expect(app.btnPlay).toBeEnabled();

    await app.btnSort.click();
    const sigAfterSort = await app.readHandSignature();
    expect(sigAfterSort.orderedTestIds.length).toBe(27);
    expect(sigAfterSort.canonicalMultiset).toEqual(sigBefore.canonicalMultiset);
    expect(sigAfterSort.orderedTestIds).not.toEqual(sigBefore.orderedTestIds);

    await app.clearSelection();
    await expect(app.selectedHumanCards).toHaveCount(0);
    if (await app.btnPlay.isEnabled()) {
      await app.assertIllegalPlayRejected(27);
    } else {
      await expect(app.btnPlay).toBeDisabled();
    }

    await app.btnHint.click();
    const selectedAfterRehint = await app.selectedHumanCards.count();
    expect([1, 2, 3, 5]).toContain(selectedAfterRehint);
    await expect(app.btnPlay).toBeEnabled();

    await app.btnPlay.click();
    await expect(app.humanCards).toHaveCount(27 - selectedAfterRehint);

    const remainingBeforeSort = await app.readHandSignature();
    await app.btnSort.click();
    const remainingAfterSort = await app.readHandSignature();
    expect(remainingAfterSort.canonicalMultiset).toEqual(remainingBeforeSort.canonicalMultiset);
    expect(remainingAfterSort.orderedTestIds.length).toBe(27 - selectedAfterRehint);
  });

  test('T3-17 [F17]: always_visible vs strict_10 paired with btn-ask-count and opening plays across both modes', async ({
    app,
  }) => {
    const combinations = [
      { mode: 'daguai', seatCount: 6, visibility: 'strict_10', seed: '3117' },
      { mode: 'daguai', seatCount: 6, visibility: 'always_visible', seed: '3117' },
      { mode: 'zhongguai', seatCount: 4, visibility: 'strict_10', seed: '3118' },
      { mode: 'zhongguai', seatCount: 4, visibility: 'always_visible', seed: '3118' },
    ] as const;

    await app.gotoLobby();

    for (const combo of combinations) {
      await app.startMatch({
        mode: combo.mode,
        preset: 'traditional',
        cardCountVisibility: combo.visibility,
        speedTier: 'fast',
        seed: combo.seed,
      });

      await app.assertSeatTopology(combo.seatCount);
      await app.assertOpponentCountVisibility(combo.seatCount, combo.visibility);

      const phase = await waitForActionablePhase(app);
      expect(phase).toBe('human_turn');

      await app.btnAskCount.click();
      await app.assertOpponentCountVisibility(combo.seatCount, combo.visibility);

      const outcome = await playOneHumanTurn(app, combo.seatCount);
      expect(outcome).toBe('played');
      expect(await app.humanCards.count()).toBeLessThan(27);

      await app.btnBackLobby.click();
      await expect(app.lobbyScreen).toBeVisible();
    }
  });
});
