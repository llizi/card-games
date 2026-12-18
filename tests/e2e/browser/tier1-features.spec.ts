import { test, expect } from './helpers/fixtures';
import {
  passOneHumanTurn,
  playOneHumanTurn,
  waitForActionablePhase,
} from './helpers/gameDriver';
import {
  assertDefined,
  findLowestRegularNonTrumpCard,
  findNaturalPair,
  SHANGHAI_TV_RULE_VALUES,
  TRADITIONAL_RULE_VALUES,
  type BrowserDifficulty,
} from './helpers/pom';

test.describe('Tier 1 — Core Functional Features (Browser E2E)', () => {
  test('T1-01 [F20]: Lobby renders complete control surface with traditional defaults', async ({
    app,
  }) => {
    await app.gotoLobby();

    await expect(app.modeDaguai).toBeVisible();
    await expect(app.modeZhongguai).toBeVisible();
    await expect(app.presetTraditional).toBeVisible();
    await expect(app.presetShanghaiTv).toBeVisible();
    await expect(app.selectTargetLevel).toBeVisible();
    await expect(app.selectUpgradeMode).toBeVisible();
    await expect(app.selectWildcardMode).toBeVisible();
    await expect(app.selectFlushTiebreak).toBeVisible();
    await expect(app.selectJiefengMode).toBeVisible();
    await expect(app.selectTributeLead).toBeVisible();
    await expect(app.selectCardVisibility).toBeVisible();
    await expect(app.selectDifficulty).toBeVisible();
    await expect(app.lobbySelectSpeed).toBeVisible();
    await expect(app.inputSeed).toBeVisible();
    await expect(app.btnStartGame).toBeVisible();
    await expect(app.btnStartGame).toBeEnabled();

    await app.assertRuleSelectValues(TRADITIONAL_RULE_VALUES);
  });

  test('T1-02 [F20]: Presets update linked regional rule selects accurately', async ({ app }) => {
    await app.gotoLobby();

    await app.presetShanghaiTv.click();
    await app.assertRuleSelectValues(SHANGHAI_TV_RULE_VALUES);

    await app.presetTraditional.click();
    await app.assertRuleSelectValues(TRADITIONAL_RULE_VALUES);
  });

  test('T1-03 [F20]: All 7 regional rule toggles accept and retain every valid option', async ({
    app,
  }) => {
    await app.gotoLobby();

    await app.selectUpgradeMode.selectOption('shanghai_tv');
    await expect(app.selectUpgradeMode).toHaveValue('shanghai_tv');
    await app.selectUpgradeMode.selectOption('traditional');
    await expect(app.selectUpgradeMode).toHaveValue('traditional');

    await app.selectTargetLevel.selectOption('5');
    await expect(app.selectTargetLevel).toHaveValue('5');
    await app.selectTargetLevel.selectOption('single_round');
    await expect(app.selectTargetLevel).toHaveValue('single_round');
    await app.selectTargetLevel.selectOption('14');
    await expect(app.selectTargetLevel).toHaveValue('14');

    await app.selectWildcardMode.selectOption('weakest');
    await expect(app.selectWildcardMode).toHaveValue('weakest');
    await app.selectWildcardMode.selectOption('strongest');
    await expect(app.selectWildcardMode).toHaveValue('strongest');

    await app.selectFlushTiebreak.selectOption('high_card');
    await expect(app.selectFlushTiebreak).toHaveValue('high_card');
    await app.selectFlushTiebreak.selectOption('lexicographic');
    await expect(app.selectFlushTiebreak).toHaveValue('lexicographic');

    await app.selectJiefengMode.selectOption('teammate');
    await expect(app.selectJiefengMode).toHaveValue('teammate');
    await app.selectJiefengMode.selectOption('next_seat');
    await expect(app.selectJiefengMode).toHaveValue('next_seat');

    await app.selectTributeLead.selectOption('highest_tribute_giver');
    await expect(app.selectTributeLead).toHaveValue('highest_tribute_giver');
    await app.selectTributeLead.selectOption('first_finisher');
    await expect(app.selectTributeLead).toHaveValue('first_finisher');

    await app.selectCardVisibility.selectOption('always_visible');
    await expect(app.selectCardVisibility).toHaveValue('always_visible');
    await app.selectCardVisibility.selectOption('strict_10');
    await expect(app.selectCardVisibility).toHaveValue('strict_10');
  });

  test('T1-04 [F20]: AI difficulty and Lobby game speed controls accept all tiers', async ({
    app,
  }) => {
    await app.gotoLobby();

    const difficulties: readonly BrowserDifficulty[] = ['easy', 'normal', 'hard'];
    for (const difficulty of difficulties) {
      await app.selectDifficulty.selectOption(difficulty);
      await expect(app.selectDifficulty).toHaveValue(difficulty);
    }

    const slowValue = await app.selectSpeedTier('lobby', 'slow');
    const normalValue = await app.selectSpeedTier('lobby', 'normal');
    const fastValue = await app.selectSpeedTier('lobby', 'fast');

    expect(slowValue.length).toBeGreaterThan(0);
    expect(normalValue.length).toBeGreaterThan(0);
    expect(fastValue.length).toBeGreaterThan(0);
    expect(slowValue).not.toBe(fastValue);
  });

  test('T1-05 [F20]: Lobby settings persist across page reload via localStorage', async ({
    app,
    page,
  }) => {
    await app.gotoLobby();

    await app.configureLobby({
      mode: 'zhongguai',
      preset: 'shanghai_tv',
      flushTieBreakMode: 'high_card',
      jiefengMode: 'teammate',
      tributeLeadMode: 'highest_tribute_giver',
      cardCountVisibility: 'always_visible',
      difficulty: 'hard',
      speedTier: 'fast',
    });

    const chosenSpeed = await app.lobbySelectSpeed.inputValue();
    expect(chosenSpeed.length).toBeGreaterThan(0);

    const storageCount = await page.evaluate(() => window.localStorage.length);
    expect(storageCount).toBeGreaterThan(0);

    await page.reload();
    await expect(app.lobbyScreen).toBeVisible();

    await expect(app.selectUpgradeMode).toHaveValue('shanghai_tv');
    await expect(app.selectTargetLevel).toHaveValue('5');
    await expect(app.selectWildcardMode).toHaveValue('weakest');
    await expect(app.selectFlushTiebreak).toHaveValue('high_card');
    await expect(app.selectJiefengMode).toHaveValue('teammate');
    await expect(app.selectTributeLead).toHaveValue('highest_tribute_giver');
    await expect(app.selectCardVisibility).toHaveValue('always_visible');
    await expect(app.selectDifficulty).toHaveValue('hard');
    await expect(app.lobbySelectSpeed).toHaveValue(chosenSpeed);

    await app.startMatch();
    await app.assertSeatTopology(4);
    await app.assertOpponentCountVisibility(4, 'always_visible');
  });

  test('T1-06 [F21]: Game table renders complete score header HUD, table center, and controls', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '1106',
    });

    await expect(app.scoreHeader).toBeVisible();
    await expect(app.team0Level).toContainText('2');
    await expect(app.team1Level).toContainText('2');
    await expect(app.currentTrump).toContainText('2');
    await expect(app.dealerTeam).not.toHaveText(/^\s*$/);
    await expect(app.roundNumber).toContainText('1');

    await expect(app.btnRules).toBeVisible();
    await expect(app.btnBackLobby).toBeVisible();
    await expect(app.btnRestartMatch).toBeVisible();
    await expect(app.gameSelectSpeed).toBeVisible();

    await expect(app.tableCenter).toBeVisible();
    await expect(app.humanHand).toBeVisible();
    await expect(app.btnPlay).toBeVisible();
    await expect(app.btnPass).toBeVisible();
    await expect(app.btnHint).toBeVisible();
    await expect(app.btnClear).toBeVisible();
    await expect(app.btnSort).toBeVisible();
    await expect(app.btnAskCount).toBeVisible();

    const cards = await app.getHumanHandCards();
    expect(cards.length).toBe(27);
    expect(new Set(cards.map((card) => card.cardId)).size).toBe(27);
    expect(cards.every((card) => !card.selected)).toBe(true);
  });

  test('T1-07 [F21]: Card selection toggles data-selected, updates selection-preview, and btn-clear resets', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '1107',
    });

    await waitForActionablePhase(app);

    const cards = await app.getHumanHandCards();
    const first = cards[0];
    const second = cards[1];
    assertDefined(first, 'Expected first card in 27-card hand');
    assertDefined(second, 'Expected second card in 27-card hand');

    const selectedFirst = await app.toggleCardById(first.cardId);
    expect(selectedFirst).toBe(true);
    await expect(app.selectedHumanCards).toHaveCount(1);
    await expect(app.selectionPreview).toBeVisible();
    await expect(app.selectionPreview).not.toHaveText(/^\s*$/);

    const selectedSecond = await app.toggleCardById(second.cardId);
    expect(selectedSecond).toBe(true);
    await expect(app.selectedHumanCards).toHaveCount(2);

    const deselectedSecond = await app.toggleCardById(second.cardId);
    expect(deselectedSecond).toBe(false);
    await expect(app.selectedHumanCards).toHaveCount(1);

    await app.btnClear.click();
    await expect(app.selectedHumanCards).toHaveCount(0);
  });

  test('T1-08 [F21]: btn-sort toggles hand order while conserving exact 27-card multiset', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '1108',
    });

    const initialSignature = await app.readHandSignature();
    expect(initialSignature.orderedTestIds.length).toBe(27);

    await app.btnSort.click();
    const toggledSignature = await app.readHandSignature();
    expect(toggledSignature.orderedTestIds.length).toBe(27);
    expect(toggledSignature.canonicalMultiset).toEqual(initialSignature.canonicalMultiset);
    expect(toggledSignature.orderedTestIds).not.toEqual(initialSignature.orderedTestIds);

    await app.btnSort.click();
    const restoredSignature = await app.readHandSignature();
    expect(restoredSignature.canonicalMultiset).toEqual(initialSignature.canonicalMultiset);
    expect(restoredSignature.orderedTestIds).toEqual(initialSignature.orderedTestIds);
  });

  test('T1-09 [F21]: rules-modal opens with Chinese rules text and closes cleanly', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '1109',
    });

    await app.btnRules.click();
    await expect(app.rulesModal).toBeVisible();
    const rulesText = ((await app.rulesModal.textContent()) ?? '').trim();
    expect(rulesText.length).toBeGreaterThan(20);
    expect(/[\u4e00-\u9fff]/.test(rulesText)).toBe(true);

    await app.btnCloseRules.click();
    await expect(app.rulesModal).not.toBeVisible();
    await expect(app.gameScreen).toBeVisible();
    await expect(app.humanCards).toHaveCount(27);
  });

  test('T1-10 [F21]: In-game select-speed switches tiers cleanly without disturbing hand state', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'zhongguai',
      preset: 'traditional',
      speedTier: 'normal',
      seed: '1110',
    });

    const signatureBefore = await app.readHandSignature();

    const slowVal = await app.selectSpeedTier('game', 'slow');
    const fastVal = await app.selectSpeedTier('game', 'fast');
    expect(slowVal).not.toBe(fastVal);

    const signatureAfter = await app.readHandSignature();
    expect(signatureAfter.canonicalMultiset).toEqual(signatureBefore.canonicalMultiset);
  });

  test('T1-11 [F21]: btn-restart-match resets match cleanly and btn-back-lobby returns to lobby', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '1111',
    });

    const phase = await waitForActionablePhase(app);
    expect(phase).toBe('human_turn');
    const outcome = await playOneHumanTurn(app, 6);
    expect(outcome).toBe('played');
    expect(await app.humanCards.count()).toBeLessThan(27);

    await app.btnRestartMatch.click();
    await expect(app.gameScreen).toBeVisible();
    await expect(app.humanCards).toHaveCount(27);
    await expect(app.roundNumber).toContainText('1');
    await expect(app.team0Level).toContainText('2');
    await expect(app.team1Level).toContainText('2');

    await app.btnBackLobby.click();
    await expect(app.lobbyScreen).toBeVisible();
    await expect(app.gameScreen).not.toBeVisible();
  });

  test('T1-12 [F01]: Clean boot renders zh-CN HTML, inline SVG favicon, and zero HTTP/runtime errors', async ({
    app,
    page,
  }) => {
    const response = await page.goto('/');
    assertDefined(response, 'Expected HTTP response on root navigation');
    expect(response.status()).toBe(200);
    await expect(app.lobbyScreen).toBeVisible();

    const docMeta = await page.evaluate(() => {
      const icon = document.querySelector('link[rel="icon"]');
      return {
        lang: document.documentElement.lang,
        title: document.title.trim(),
        faviconHref: icon?.getAttribute('href') ?? '',
      };
    });

    expect(docMeta.lang).toBe('zh-CN');
    expect(docMeta.title.length).toBeGreaterThan(0);
    expect(docMeta.faviconHref.startsWith('data:image/svg+xml')).toBe(true);
  });

  test('T1-13 [F02]: Mode selection switches cleanly between 6-seat daguai and 4-seat zhongguai', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '1113',
    });
    await app.assertSeatTopology(6);
    await expect(app.humanCards).toHaveCount(27);

    await app.btnBackLobby.click();
    await expect(app.lobbyScreen).toBeVisible();

    await app.startMatch({
      mode: 'zhongguai',
      preset: 'shanghai_tv',
      speedTier: 'fast',
      seed: '1113',
    });
    await app.assertSeatTopology(4);
    await expect(app.humanCards).toHaveCount(27);
  });

  test('T1-14 [F03]: Deterministic input-seed reproduces identical hand and distinct seeds diverge', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '424242',
    });
    const handRunA = await app.readHandSignature();

    await app.btnBackLobby.click();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '424242',
    });
    const handRunB = await app.readHandSignature();

    expect(handRunB.orderedTestIds).toEqual(handRunA.orderedTestIds);
    expect(handRunB.canonicalMultiset).toEqual(handRunA.canonicalMultiset);

    await app.btnBackLobby.click();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '424243',
    });
    const handDifferentSeed = await app.readHandSignature();

    expect(handDifferentSeed.canonicalMultiset).not.toEqual(handRunA.canonicalMultiset);
  });

  test('T1-15 [F06]: Valid 1-card single and Pigeonhole-guaranteed 2-card pair preview and play cleanly', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '1115',
    });

    const phase = await waitForActionablePhase(app);
    expect(phase).toBe('human_turn');

    const cards = await app.getHumanHandCards();
    const single = cards[0];
    assertDefined(single, 'Expected at least 1 card in hand');

    await app.selectCardIds([single.cardId]);
    await expect(app.selectionPreview).toBeVisible();
    await expect(app.selectionPreview).not.toHaveText(/^\s*$/);

    const pair = findNaturalPair(cards);
    assertDefined(pair, 'Pigeonhole principle guarantees at least one pair in a 27-card hand');

    await app.selectCardIds([pair[0].cardId, pair[1].cardId]);
    await expect(app.selectionPreview).toBeVisible();
    await expect(app.selectionPreview).not.toHaveText(/^\s*$/);
    await expect(app.btnPlay).toBeEnabled();

    await app.btnPlay.click();
    await expect(app.humanCards).toHaveCount(25);
    await expect(app.humanCardById(pair[0].cardId)).toHaveCount(0);
    await expect(app.humanCardById(pair[1].cardId)).toHaveCount(0);
  });

  test('T1-16 [F12]: btn-hint selects a legal road play and btn-play executes it cleanly', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '1116',
    });

    const phase = await waitForActionablePhase(app);
    expect(phase).toBe('human_turn');

    await app.btnHint.click();
    const selectedCards = (await app.getHumanHandCards()).filter((card) => card.selected);
    expect([1, 2, 3, 5]).toContain(selectedCards.length);
    await expect(app.selectionPreview).toBeVisible();
    await expect(app.selectionPreview).not.toHaveText(/^\s*$/);
    await expect(app.btnPlay).toBeEnabled();

    const playedIds = selectedCards.map((card) => card.cardId);
    await app.btnPlay.click();
    await expect(app.humanCards).toHaveCount(27 - playedIds.length);

    for (const playedId of playedIds) {
      await expect(app.humanCardById(playedId)).toHaveCount(0);
    }

    const nextPhase = await waitForActionablePhase(app);
    expect(['human_turn', 'round_over', 'match_over']).toContain(nextPhase);
  });

  test('T1-17 [F13]: Following an opponent play with btn-pass leaves hand unchanged and bots progress', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '1117',
    });

    let reachedFollowingTurn = false;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const phase = await waitForActionablePhase(app);
      expect(phase).toBe('human_turn');

      if (await app.btnPass.isEnabled()) {
        reachedFollowingTurn = true;
        break;
      }

      const cards = await app.getHumanHandCards();
      const lowest = findLowestRegularNonTrumpCard(cards, 2);
      const countBefore = cards.length;
      await app.selectCardIds([lowest.cardId]);
      await expect(app.btnPlay).toBeEnabled();
      await app.btnPlay.click();
      await expect(app.humanCards).toHaveCount(countBefore - 1);
    }

    expect(
      reachedFollowingTurn,
      'Expected an AI bot to raise a low single lead so human receives a following turn',
    ).toBe(true);

    const handCountBeforePass = await app.humanCards.count();
    await passOneHumanTurn(app, 6);
    await expect(app.humanCards).toHaveCount(handCountBeforePass);

    const nextPhase = await waitForActionablePhase(app);
    expect(['human_turn', 'round_over', 'match_over']).toContain(nextPhase);
    await expect(app.humanCards).toHaveCount(handCountBeforePass);
  });

  test('T1-18 [F17]: btn-ask-count executes cleanly during gameplay with valid opponent count badges', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      cardCountVisibility: 'strict_10',
      speedTier: 'fast',
      seed: '1118',
    });

    await waitForActionablePhase(app);
    await expect(app.btnAskCount).toBeVisible();
    await expect(app.btnAskCount).toBeEnabled();

    await app.btnAskCount.click();
    await app.assertOpponentCountVisibility(6, 'strict_10');
    await expect(app.humanCards).toHaveCount(27);
  });
});
