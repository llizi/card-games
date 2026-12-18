import { type Browser } from '@playwright/test';
import { attachRuntimeHealthMonitor, test, expect } from './helpers/fixtures';
import {
  passOneHumanTurn,
  playOneHumanTurn,
  waitForActionablePhase,
} from './helpers/gameDriver';
import {
  assertDefined,
  findMismatchedNonJokerPair,
  findNaturalPair,
  GuailuziPage,
  roundOnePower,
  type LobbySettingsConfig,
} from './helpers/pom';

async function discoverStorageKeys(
  browser: Browser,
  config: LobbySettingsConfig,
  label: string,
): Promise<readonly string[]> {
  const discoveryContext = await browser.newContext();
  const discoveryPage = await discoveryContext.newPage();
  const discoveryMonitor = attachRuntimeHealthMonitor(discoveryPage);

  let keys: readonly string[];

  try {
    const discoveryApp = new GuailuziPage(discoveryPage);
    await discoveryApp.gotoLobby();
    await discoveryApp.configureLobby(config);
    keys = await discoveryPage.evaluate(() => Object.keys(window.localStorage));
    expect(keys.length).toBeGreaterThan(0);
  } finally {
    discoveryMonitor.detach();
    await discoveryContext.close();
  }

  discoveryMonitor.assertClean(label);
  return keys;
}

test.describe('Tier 2 — Boundaries, Negative Invariants & Resilience (Browser E2E)', () => {
  test('T2-01 [F20]: Numeric boundary seeds (0, -42, MAX_SAFE_INTEGER) launch deterministic 27-card matches', async ({
    app,
  }) => {
    await app.gotoLobby();

    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '0',
    });
    const handZeroFirst = await app.readHandSignature();

    await app.btnBackLobby.click();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '0',
    });
    const handZeroSecond = await app.readHandSignature();
    expect(handZeroSecond.orderedTestIds).toEqual(handZeroFirst.orderedTestIds);

    await app.btnBackLobby.click();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '-42',
    });
    const handNegative = await app.readHandSignature();
    expect(handNegative.canonicalMultiset).not.toEqual(handZeroFirst.canonicalMultiset);

    await app.btnBackLobby.click();
    await app.startMatch({
      mode: 'zhongguai',
      preset: 'shanghai_tv',
      speedTier: 'fast',
      seed: String(Number.MAX_SAFE_INTEGER),
    });
    await app.assertSeatTopology(4);
    await expect(app.humanCards).toHaveCount(27);
  });

  test('T2-02 [F20]: Empty, whitespace, non-numeric, and overflow seeds fall back cleanly without errors', async ({
    app,
  }) => {
    await app.gotoLobby();

    const inputType = (await app.inputSeed.getAttribute('type')) ?? 'text';
    const candidateSeeds =
      inputType === 'number'
        ? ['', '99999999999999999999']
        : ['', '   ', 'abc!@#', '99999999999999999999'];

    for (const seedValue of candidateSeeds) {
      await expect(app.lobbyScreen).toBeVisible();
      await app.modeZhongguai.click();
      await app.selectSpeedTier('lobby', 'fast');
      await app.inputSeed.fill(seedValue);
      await app.btnStartGame.click();

      await expect(app.gameScreen).toBeVisible();
      await expect(app.humanCards).toHaveCount(27);

      await app.btnBackLobby.click();
      await expect(app.lobbyScreen).toBeVisible();
    }
  });

  test('T2-03 [F20]: Corrupted invalid-JSON localStorage falls back cleanly to valid defaults', async ({
    browser,
  }) => {
    const storageKeys = await discoverStorageKeys(
      browser,
      {
        mode: 'zhongguai',
        preset: 'shanghai_tv',
        difficulty: 'hard',
        speedTier: 'fast',
      },
      'T2-03 discovery context',
    );

    const corruptedContext = await browser.newContext();
    const corruptedPage = await corruptedContext.newPage();
    const corruptedMonitor = attachRuntimeHealthMonitor(corruptedPage);

    try {
      await corruptedPage.addInitScript((keys: readonly string[]) => {
        for (const key of keys) {
          window.localStorage.setItem(key, '{broken-json:[invalid');
        }
      }, storageKeys);

      const corruptedApp = new GuailuziPage(corruptedPage);
      await corruptedApp.gotoLobby();

      const targetLevel = await corruptedApp.selectTargetLevel.inputValue();
      const difficulty = await corruptedApp.selectDifficulty.inputValue();
      expect(['14', '5', 'single_round']).toContain(targetLevel);
      expect(['easy', 'normal', 'hard']).toContain(difficulty);

      await corruptedApp.startMatch({ speedTier: 'fast', seed: '2103' });
      await expect(corruptedApp.humanCards).toHaveCount(27);
    } finally {
      corruptedMonitor.detach();
      await corruptedContext.close();
    }

    corruptedMonitor.assertClean('T2-03 corrupted JSON context');
  });

  test('T2-04 [F20]: Schema-invalid and prototype-polluting localStorage payloads recover safely', async ({
    browser,
  }) => {
    const storageKeys = await discoverStorageKeys(
      browser,
      {
        mode: 'zhongguai',
        difficulty: 'easy',
      },
      'T2-04 discovery context',
    );

    const pollutedContext = await browser.newContext();
    const pollutedPage = await pollutedContext.newPage();
    const pollutedMonitor = attachRuntimeHealthMonitor(pollutedPage);

    try {
      const payload =
        '{"mode":"invalid_mode","preset":999,"options":{"upgradeMode":null,"targetLevel":"bogus",' +
        '"wildcardRankMode":123,"flushTieBreakMode":[],"jiefengMode":true,"tributeLeadMode":{},' +
        '"cardCountVisibility":-1},"difficulty":"godmode","speed":999999,"seed":"not-a-number",' +
        '"__proto__":{"polluted":true}}';

      await pollutedPage.addInitScript(
        (arg: { readonly keys: readonly string[]; readonly raw: string }) => {
          for (const key of arg.keys) {
            window.localStorage.setItem(key, arg.raw);
          }
        },
        { keys: storageKeys, raw: payload },
      );

      const pollutedApp = new GuailuziPage(pollutedPage);
      await pollutedApp.gotoLobby();

      const isPolluted = await pollutedPage.evaluate(() => {
        const probe: Record<string, unknown> = {};
        return 'polluted' in probe;
      });
      expect(isPolluted).toBe(false);

      expect(['14', '5', 'single_round']).toContain(
        await pollutedApp.selectTargetLevel.inputValue(),
      );
      expect(['traditional', 'shanghai_tv']).toContain(
        await pollutedApp.selectUpgradeMode.inputValue(),
      );
      expect(['easy', 'normal', 'hard']).toContain(
        await pollutedApp.selectDifficulty.inputValue(),
      );

      await pollutedApp.startMatch({ speedTier: 'fast', seed: '2104' });
      await expect(pollutedApp.humanCards).toHaveCount(27);
    } finally {
      pollutedMonitor.detach();
      await pollutedContext.close();
    }

    pollutedMonitor.assertClean('T2-04 schema-invalid context');
  });

  test('T2-05 [F20]: Rapid double-click on btn-start-game launches a single clean match', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.configureLobby({
      mode: 'zhongguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '2105',
    });

    await app.btnStartGame.dblclick();
    await expect(app.gameScreen).toBeVisible();
    await app.assertSeatTopology(4);
    await expect(app.humanCards).toHaveCount(27);
    await expect(app.roundNumber).toContainText('1');
  });

  test('T2-06 [F21]: Rapid 5x btn-sort and 4x btn-hint preserve 27-card multiset and legal hint', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '2106',
    });

    await waitForActionablePhase(app);
    const initialSignature = await app.readHandSignature();

    for (let i = 0; i < 5; i += 1) {
      await app.btnSort.click();
    }

    const afterSortSignature = await app.readHandSignature();
    expect(afterSortSignature.orderedTestIds.length).toBe(27);
    expect(afterSortSignature.canonicalMultiset).toEqual(initialSignature.canonicalMultiset);

    for (let i = 0; i < 4; i += 1) {
      await app.btnHint.click();
    }

    const selected = (await app.getHumanHandCards()).filter((card) => card.selected);
    expect([1, 2, 3, 5]).toContain(selected.length);
    await expect(app.btnPlay).toBeEnabled();
  });

  test('T2-07 [F21]: Rapid double-click on btn-play shrinks hand by exact N cards, never 2N', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'normal',
      seed: '2107',
    });

    const phase = await waitForActionablePhase(app);
    expect(phase).toBe('human_turn');

    await app.btnHint.click();
    const hintedCount = await app.selectedHumanCards.count();
    expect([1, 2, 3, 5]).toContain(hintedCount);
    await expect(app.btnPlay).toBeEnabled();

    await app.btnPlay.dblclick();
    await expect(app.humanCards).toHaveCount(27 - hintedCount);
  });

  test('T2-08 [F21]: Responsive viewports (1280x800, 768x1024, 390x844) have zero overflow and interactive controls', async ({
    app,
    page,
  }) => {
    const viewports = [
      { label: 'desktop', width: 1280, height: 800 },
      { label: 'tablet', width: 768, height: 1024 },
      { label: 'mobile', width: 390, height: 844 },
    ] as const;

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await app.gotoLobby();
      await app.assertNoHorizontalOverflow();
      await app.assertWithinViewportWidth(app.btnStartGame, `${vp.label} btn-start-game`);

      await app.startMatch({
        mode: 'daguai',
        preset: 'traditional',
        speedTier: 'fast',
        seed: '2108',
      });

      await app.assertNoHorizontalOverflow();
      await app.assertWithinViewportWidth(app.scoreHeader, `${vp.label} score-header`);
      await app.assertWithinViewportWidth(app.humanHand, `${vp.label} human-hand`);
      await app.assertWithinViewportWidth(app.btnPlay, `${vp.label} btn-play`);
      await app.assertWithinViewportWidth(app.btnPass, `${vp.label} btn-pass`);
      await app.assertWithinViewportWidth(app.btnHint, `${vp.label} btn-hint`);
      await app.assertWithinViewportWidth(app.btnClear, `${vp.label} btn-clear`);
      await app.assertWithinViewportWidth(app.btnSort, `${vp.label} btn-sort`);

      const cards = await app.getHumanHandCards();
      const first = cards[0];
      assertDefined(first, `Expected first card in hand on ${vp.label} viewport`);
      const selected = await app.toggleCardById(first.cardId);
      expect(selected).toBe(true);
      await app.clearSelection();
    }
  });

  test('T2-09 [F21]: 3x repeated rules-modal open/close cycles keep table controls and hand intact', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '2109',
    });

    for (let cycle = 0; cycle < 3; cycle += 1) {
      await app.btnRules.click();
      await expect(app.rulesModal).toBeVisible();
      await app.btnCloseRules.click();
      await expect(app.rulesModal).not.toBeVisible();
    }

    await expect(app.humanCards).toHaveCount(27);
    const phase = await waitForActionablePhase(app);
    expect(phase).toBe('human_turn');
    const outcome = await playOneHumanTurn(app, 6);
    expect(outcome).toBe('played');
  });

  test('T2-10 [F21]: Zero seat-4/seat-5 DOM leakage after switching from daguai to zhongguai', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '2110',
    });

    await app.assertSeatTopology(6);
    await waitForActionablePhase(app);
    const outcome = await playOneHumanTurn(app, 6);
    expect(outcome).toBe('played');
    expect(await app.humanCards.count()).toBeLessThan(27);

    await app.btnBackLobby.click();
    await expect(app.lobbyScreen).toBeVisible();

    await app.startMatch({
      mode: 'zhongguai',
      preset: 'shanghai_tv',
      speedTier: 'fast',
      seed: '2110',
    });

    await app.assertSeatTopology(4);
    await expect(app.humanCards).toHaveCount(27);
    await expect(app.roundNumber).toContainText('1');
    await expect(app.team0Level).toContainText('2');
    await expect(app.team1Level).toContainText('2');
  });

  test('T2-11 [F01]: SPA extensionless unknown route and query string load with HTTP 200 and zero errors', async ({
    app,
    page,
  }) => {
    const queryResponse = await page.goto('/?e2e=1');
    assertDefined(queryResponse, 'Expected HTTP response for /?e2e=1');
    expect(queryResponse.status()).toBe(200);
    await expect(app.lobbyScreen).toBeVisible();

    const fallbackResponse = await page.goto('/unknown-route');
    assertDefined(fallbackResponse, 'Expected HTTP response for /unknown-route');
    expect(fallbackResponse.status()).toBe(200);
    await expect(app.lobbyScreen).toBeVisible();
  });

  test('T2-12 [F06]: Illegal 4-card play is rejected and recovers cleanly', async ({ app }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '2112',
    });

    const phase = await waitForActionablePhase(app);
    expect(phase).toBe('human_turn');

    const cards = await app.getHumanHandCards();
    const fourIds = cards.slice(0, 4).map((card) => card.cardId);
    expect(fourIds.length).toBe(4);

    await app.selectCardIds(fourIds);
    await app.assertIllegalPlayRejected(27);

    await app.clearSelection();
    const outcome = await playOneHumanTurn(app, 6);
    expect(outcome).toBe('played');
    expect(await app.humanCards.count()).toBeLessThan(27);
  });

  test('T2-13 [F06]: Illegal 6-card (>5) play is rejected and recovers cleanly', async ({ app }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'zhongguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '2113',
    });

    const phase = await waitForActionablePhase(app);
    expect(phase).toBe('human_turn');

    const cards = await app.getHumanHandCards();
    const sixIds = cards.slice(0, 6).map((card) => card.cardId);
    expect(sixIds.length).toBe(6);

    await app.selectCardIds(sixIds);
    await app.assertIllegalPlayRejected(27);

    await app.clearSelection();
    const outcome = await playOneHumanTurn(app, 4);
    expect(outcome).toBe('played');
    expect(await app.humanCards.count()).toBeLessThan(27);
  });

  test('T2-14 [F07]: Illegal 2-card mismatched non-joker pair is rejected and recovers cleanly', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '2114',
    });

    const phase = await waitForActionablePhase(app);
    expect(phase).toBe('human_turn');

    const cards = await app.getHumanHandCards();
    const [cardA, cardB] = findMismatchedNonJokerPair(cards);
    expect(cardA.rank).not.toBe(cardB.rank);

    await app.selectCardIds([cardA.cardId, cardB.cardId]);
    await app.assertIllegalPlayRejected(27);

    await app.clearSelection();
    const outcome = await playOneHumanTurn(app, 6);
    expect(outcome).toBe('played');
    expect(await app.humanCards.count()).toBeLessThan(27);
  });

  test('T2-15 [F13]: Passing when leading a new trick is rejected and retains human lead turn', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '2115',
    });

    const phase = await waitForActionablePhase(app);
    expect(phase).toBe('human_turn');

    await expect(app.btnPass).toBeDisabled();
    await expect(app.humanCards).toHaveCount(27);
    await expect(app.btnHint).toBeEnabled();
    const outcome = await playOneHumanTurn(app, 6);
    expect(outcome).toBe('played');
    expect(await app.humanCards.count()).toBeLessThan(27);
  });

  test('T2-16 [F11]: Following a 1-road trick rejects weaker single and cross-road 2-card pair, then passes cleanly', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      speedTier: 'fast',
      seed: '2116',
    });

    let weakestRetainedId: string | null = null;
    let reachedFollowingOneRoad = false;

    for (let attempt = 0; attempt < 6; attempt += 1) {
      const phase = await waitForActionablePhase(app);
      expect(phase).toBe('human_turn');

      if (await app.btnPass.isEnabled() && weakestRetainedId !== null) {
        reachedFollowingOneRoad = true;
        break;
      }

      if (await app.btnPass.isEnabled()) {
        await playOneHumanTurn(app, 6);
        continue;
      }

      const cards = await app.getHumanHandCards();
      const sortedRegular = cards
        .filter((card) => card.rank !== 'small_joker' && card.rank !== 'big_joker' && card.rank !== 2)
        .sort((a, b) => roundOnePower(a.rank, 2) - roundOnePower(b.rank, 2));

      const weakest = sortedRegular[0];
      const leadCandidate = sortedRegular[1];
      assertDefined(weakest, 'Expected lowest regular card in hand');
      assertDefined(leadCandidate, 'Expected second-lowest regular card in hand');

      weakestRetainedId = weakest.cardId;
      const countBefore = cards.length;
      await app.selectCardIds([leadCandidate.cardId]);
      await expect(app.btnPlay).toBeEnabled();
      await app.btnPlay.click();
      await expect(app.humanCards).toHaveCount(countBefore - 1);
    }

    expect(
      reachedFollowingOneRoad,
      'Expected an AI bot to raise the low 1-road lead and return turn to Seat 0',
    ).toBe(true);
    assertDefined(weakestRetainedId, 'Expected retained weakest card ID');

    const handCountFollowing = await app.humanCards.count();

    await app.selectCardIds([weakestRetainedId]);
    await app.assertIllegalPlayRejected(handCountFollowing);

    const remainingCards = await app.getHumanHandCards();
    const pair = findNaturalPair(remainingCards);
    assertDefined(pair, 'Pigeonhole principle guarantees a natural pair in remaining hand');

    await app.selectCardIds([pair[0].cardId, pair[1].cardId]);
    await app.assertIllegalPlayRejected(handCountFollowing);

    await app.clearSelection();
    await passOneHumanTurn(app, 6);
    await expect(app.humanCards).toHaveCount(handCountFollowing);
  });

  test('T2-17 [F17]: strict_10 hides exact >10 counts even after btn-ask-count, while always_visible reveals exact 27', async ({
    app,
  }) => {
    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      cardCountVisibility: 'strict_10',
      speedTier: 'fast',
      seed: '2117',
    });

    await app.assertOpponentCountVisibility(6, 'strict_10');
    const strictPhase = await waitForActionablePhase(app);
    expect(strictPhase).toBe('human_turn');
    await app.btnAskCount.click();
    await app.assertOpponentCountVisibility(6, 'strict_10');

    await app.btnBackLobby.click();
    await expect(app.lobbyScreen).toBeVisible();

    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      cardCountVisibility: 'always_visible',
      speedTier: 'fast',
      seed: '2117',
    });

    await app.assertOpponentCountVisibility(6, 'always_visible');
  });
});
