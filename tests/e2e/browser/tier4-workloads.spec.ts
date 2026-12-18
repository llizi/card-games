import { type Browser } from '@playwright/test';
import { attachRuntimeHealthMonitor, test, expect } from './helpers/fixtures';
import {
  driveSingleRoundToMatchOver,
  playOneHumanTurn,
  playRoundToCompletion,
  resolveTributeUntilRoundPlaying,
  waitForActionablePhase,
} from './helpers/gameDriver';
import {
  GuailuziPage,
  type HandSignature,
  type LobbySettingsConfig,
} from './helpers/pom';

async function captureIsolatedContextHand(
  browser: Browser,
  config: LobbySettingsConfig,
  seatCount: 6 | 4,
  label: string,
): Promise<HandSignature> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const monitor = attachRuntimeHealthMonitor(page);

  let signature: HandSignature;

  try {
    const isolatedApp = new GuailuziPage(page);
    await isolatedApp.gotoLobby();
    await isolatedApp.startMatch(config);
    await isolatedApp.assertSeatTopology(seatCount);
    signature = await isolatedApp.readHandSignature();
    expect(signature.orderedTestIds.length).toBe(27);
  } finally {
    monitor.detach();
    await context.close();
  }

  monitor.assertClean(label);
  return signature;
}

async function advanceRoundTwoProgress(
  app: GuailuziPage,
  seatCount: 6 | 4,
): Promise<{ readonly actionsTaken: number; readonly playsMade: number }> {
  let actionsTaken = 0;
  let playsMade = 0;

  for (let step = 0; step < 30; step += 1) {
    const phase = await waitForActionablePhase(app);
    if (phase === 'round_over' || phase === 'match_over') {
      break;
    }
    if (phase !== 'human_turn') {
      continue;
    }

    const outcome = await playOneHumanTurn(app, seatCount);
    actionsTaken += 1;
    if (outcome === 'played') {
      playsMade += 1;
    }
    if (actionsTaken >= 2 && playsMade >= 1) {
      break;
    }
  }

  return { actionsTaken, playsMade };
}

test.describe('Tier 4 — Real-World Playable Application Workloads (Browser E2E)', () => {
  test('B-W1: Complete daguai (6P/3v3) single_round full game and btn-play-again reset', async ({
    app,
  }) => {
    test.setTimeout(120_000);

    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      targetLevel: 'single_round',
      speedTier: 'fast',
      seed: '4001',
    });

    await app.assertSeatTopology(6);
    await expect(app.roundNumber).toContainText('1');

    const result = await driveSingleRoundToMatchOver(app, 'daguai', 6);
    expect(result.totalHumanPlays).toBeGreaterThanOrEqual(1);
    await expect(app.matchOverModal).toBeVisible();
    expect(((await app.matchOverModal.textContent()) ?? '').trim().length).toBeGreaterThan(5);

    await app.btnPlayAgain.click();
    await expect(app.matchOverModal).not.toBeVisible();
    await app.assertSeatTopology(6);
    await expect(app.humanCards).toHaveCount(27);
    await expect(app.roundNumber).toContainText('1');

    const freshPhase = await waitForActionablePhase(app);
    expect(freshPhase).toBe('human_turn');
    const freshOutcome = await playOneHumanTurn(app, 6);
    expect(freshOutcome).toBe('played');
    expect(await app.humanCards.count()).toBeLessThan(27);
  });

  test('B-W2: Complete zhongguai (4P/2v2) single_round full game and btn-return-lobby', async ({
    app,
  }) => {
    test.setTimeout(120_000);

    await app.gotoLobby();
    await app.startMatch({
      mode: 'zhongguai',
      preset: 'shanghai_tv',
      targetLevel: 'single_round',
      speedTier: 'fast',
      seed: '4002',
    });

    await app.assertSeatTopology(4);
    await expect(app.roundNumber).toContainText('1');

    const result = await driveSingleRoundToMatchOver(app, 'zhongguai', 4);
    expect(result.totalHumanPlays).toBeGreaterThanOrEqual(1);
    await expect(app.matchOverModal).toBeVisible();
    expect(((await app.matchOverModal.textContent()) ?? '').trim().length).toBeGreaterThan(5);

    await app.btnReturnLobby.click();
    await expect(app.lobbyScreen).toBeVisible();
    await expect(app.gameScreen).not.toBeVisible();
  });

  test('B-W3: Multi-round daguai (targetLevel 5, traditional) Round 1 -> Tribute/Draw -> Round 2', async ({
    app,
  }) => {
    test.setTimeout(180_000);

    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      targetLevel: '5',
      speedTier: 'fast',
      seed: '4003',
    });

    await app.assertSeatTopology(6);
    await expect(app.roundNumber).toContainText('1');

    const roundOne = await playRoundToCompletion(app, { mode: 'daguai', seatCount: 6 });
    expect(roundOne.endPhase).toBe('round_over');
    expect(roundOne.humanPlays).toBeGreaterThanOrEqual(1);

    await expect(app.roundSummaryModal).toBeVisible();
    expect(((await app.roundSummaryModal.textContent()) ?? '').trim().length).toBeGreaterThan(5);
    await expect(app.btnNextRound).toBeVisible();

    await app.btnNextRound.click();
    await expect(app.roundSummaryModal).not.toBeVisible();

    const transition = await resolveTributeUntilRoundPlaying(app, 'daguai');
    expect(transition.nextPhase).toBe('human_turn');

    await expect(app.roundNumber).toContainText('2');
    await app.assertSeatTopology(6);
    await expect(app.humanCards).toHaveCount(27);

    const roundTwoProgress = await advanceRoundTwoProgress(app, 6);
    expect(roundTwoProgress.actionsTaken).toBeGreaterThanOrEqual(1);
    expect(roundTwoProgress.playsMade).toBeGreaterThanOrEqual(1);
    expect(await app.humanCards.count()).toBeLessThan(27);
  });

  test('B-W4: Multi-round zhongguai (targetLevel 5, shanghai_tv) Round 1 -> Tribute/Draw -> Round 2', async ({
    app,
  }) => {
    test.setTimeout(180_000);

    await app.gotoLobby();
    await app.startMatch({
      mode: 'zhongguai',
      preset: 'shanghai_tv',
      targetLevel: '5',
      speedTier: 'fast',
      seed: '4004',
    });

    await app.assertSeatTopology(4);
    await expect(app.roundNumber).toContainText('1');

    const roundOne = await playRoundToCompletion(app, { mode: 'zhongguai', seatCount: 4 });
    expect(roundOne.endPhase).toBe('round_over');
    expect(roundOne.humanPlays).toBeGreaterThanOrEqual(1);

    await expect(app.roundSummaryModal).toBeVisible();
    await expect(app.btnNextRound).toBeVisible();

    await app.btnNextRound.click();
    await expect(app.roundSummaryModal).not.toBeVisible();

    const transition = await resolveTributeUntilRoundPlaying(app, 'zhongguai');
    expect(transition.nextPhase).toBe('human_turn');

    await expect(app.roundNumber).toContainText('2');
    await app.assertSeatTopology(4);
    await expect(app.humanCards).toHaveCount(27);

    const roundTwoProgress = await advanceRoundTwoProgress(app, 4);
    expect(roundTwoProgress.actionsTaken).toBeGreaterThanOrEqual(1);
    expect(roundTwoProgress.playsMade).toBeGreaterThanOrEqual(1);
    expect(await app.humanCards.count()).toBeLessThan(27);
  });

  test('B-W5: Deterministic seed reproducibility across isolated BrowserContexts for both modes', async ({
    browser,
  }) => {
    test.setTimeout(90_000);

    const daguaiA = await captureIsolatedContextHand(
      browser,
      { mode: 'daguai', preset: 'traditional', speedTier: 'fast', seed: '20260505' },
      6,
      'B-W5 daguai context A',
    );
    const daguaiB = await captureIsolatedContextHand(
      browser,
      { mode: 'daguai', preset: 'traditional', speedTier: 'fast', seed: '20260505' },
      6,
      'B-W5 daguai context B',
    );
    const daguaiDifferent = await captureIsolatedContextHand(
      browser,
      { mode: 'daguai', preset: 'traditional', speedTier: 'fast', seed: '20260506' },
      6,
      'B-W5 daguai different seed context',
    );

    expect(daguaiB.orderedTestIds).toEqual(daguaiA.orderedTestIds);
    expect(daguaiB.canonicalMultiset).toEqual(daguaiA.canonicalMultiset);
    expect(daguaiDifferent.canonicalMultiset).not.toEqual(daguaiA.canonicalMultiset);

    const zhongguaiA = await captureIsolatedContextHand(
      browser,
      { mode: 'zhongguai', preset: 'traditional', speedTier: 'fast', seed: '20260507' },
      4,
      'B-W5 zhongguai context A',
    );
    const zhongguaiB = await captureIsolatedContextHand(
      browser,
      { mode: 'zhongguai', preset: 'traditional', speedTier: 'fast', seed: '20260507' },
      4,
      'B-W5 zhongguai context B',
    );
    const zhongguaiDifferent = await captureIsolatedContextHand(
      browser,
      { mode: 'zhongguai', preset: 'traditional', speedTier: 'fast', seed: '20260508' },
      4,
      'B-W5 zhongguai different seed context',
    );

    expect(zhongguaiB.orderedTestIds).toEqual(zhongguaiA.orderedTestIds);
    expect(zhongguaiB.canonicalMultiset).toEqual(zhongguaiA.canonicalMultiset);
    expect(zhongguaiDifferent.canonicalMultiset).not.toEqual(zhongguaiA.canonicalMultiset);
  });

  test('B-W6: Full player journey (reload persistence -> daguai tooling -> restart -> lobby -> zhongguai)', async ({
    app,
    page,
  }) => {
    test.setTimeout(90_000);

    await app.gotoLobby();
    await app.configureLobby({
      mode: 'daguai',
      preset: 'traditional',
      cardCountVisibility: 'strict_10',
      difficulty: 'normal',
      speedTier: 'fast',
    });

    await page.reload();
    await expect(app.lobbyScreen).toBeVisible();
    await expect(app.selectCardVisibility).toHaveValue('strict_10');
    await expect(app.selectDifficulty).toHaveValue('normal');

    await app.startMatch({ seed: '4006' });
    await app.assertSeatTopology(6);

    const initialPhase = await waitForActionablePhase(app);
    expect(initialPhase).toBe('human_turn');

    const beforeSort = await app.readHandSignature();
    await app.btnSort.click();
    const afterSort = await app.readHandSignature();
    expect(afterSort.canonicalMultiset).toEqual(beforeSort.canonicalMultiset);

    await app.btnAskCount.click();
    await app.assertOpponentCountVisibility(6, 'strict_10');

    await app.btnRules.click();
    await expect(app.rulesModal).toBeVisible();
    await app.btnCloseRules.click();
    await expect(app.rulesModal).not.toBeVisible();

    await app.selectSpeedTier('game', 'normal');
    await app.selectSpeedTier('game', 'fast');

    const phase = await waitForActionablePhase(app);
    expect(phase).toBe('human_turn');
    const firstOutcome = await playOneHumanTurn(app, 6);
    expect(firstOutcome).toBe('played');
    expect(await app.humanCards.count()).toBeLessThan(27);

    await app.btnRestartMatch.click();
    await expect(app.gameScreen).toBeVisible();
    await app.assertSeatTopology(6);
    await expect(app.humanCards).toHaveCount(27);
    await expect(app.roundNumber).toContainText('1');

    await app.btnBackLobby.click();
    await expect(app.lobbyScreen).toBeVisible();

    await app.startMatch({
      mode: 'zhongguai',
      preset: 'shanghai_tv',
      speedTier: 'fast',
      seed: '4007',
    });
    await app.assertSeatTopology(4);

    const zhongPhase = await waitForActionablePhase(app);
    expect(zhongPhase).toBe('human_turn');
    const zhongOutcome = await playOneHumanTurn(app, 4);
    expect(zhongOutcome).toBe('played');
    expect(await app.humanCards.count()).toBeLessThan(27);
  });

  test('B-W7: Regional variants live-play (teammate jiefeng + highest_tribute_giver + high_card flush + always_visible)', async ({
    app,
  }) => {
    test.setTimeout(180_000);

    await app.gotoLobby();
    await app.startMatch({
      mode: 'daguai',
      preset: 'traditional',
      targetLevel: '5',
      jiefengMode: 'teammate',
      tributeLeadMode: 'highest_tribute_giver',
      flushTieBreakMode: 'high_card',
      cardCountVisibility: 'always_visible',
      speedTier: 'fast',
      seed: '4008',
    });

    await app.assertSeatTopology(6);
    await app.assertOpponentCountVisibility(6, 'always_visible');

    const hasOpponentCountBelow27 = async (): Promise<boolean> => {
      for (let seatIndex = 1; seatIndex < 6; seatIndex += 1) {
        const text = ((await app.seatCount(seatIndex).textContent()) ?? '').trim();
        const match = /\b(\d+)\b/.exec(text);
        if (match?.[1] !== undefined && Number(match[1]) < 27) {
          return true;
        }
      }
      return false;
    };

    let prePlays = 0;
    let sawOpponentDecrease = false;

    for (let step = 0; step < 6; step += 1) {
      const phase = await waitForActionablePhase(app);
      if (!sawOpponentDecrease && (await hasOpponentCountBelow27())) {
        sawOpponentDecrease = true;
      }
      if (phase === 'round_over' || phase === 'match_over') {
        break;
      }
      if (sawOpponentDecrease && prePlays >= 1) {
        break;
      }
      if (phase === 'human_turn') {
        const outcome = await playOneHumanTurn(app, 6);
        if (outcome === 'played') {
          prePlays += 1;
        }
      }

      if (!sawOpponentDecrease && (await hasOpponentCountBelow27())) {
        sawOpponentDecrease = true;
      }

      if (sawOpponentDecrease && prePlays >= 1) {
        break;
      }
    }

    expect(
      sawOpponentDecrease,
      'Expected always_visible opponent card counts to decrease visibly below 27 during Round 1',
    ).toBe(true);

    const remainder = await playRoundToCompletion(app, { mode: 'daguai', seatCount: 6 });
    expect(remainder.endPhase).toBe('round_over');
    expect(prePlays + remainder.humanPlays).toBeGreaterThanOrEqual(1);

    await expect(app.roundSummaryModal).toBeVisible();
    await app.btnNextRound.click();
    await expect(app.roundSummaryModal).not.toBeVisible();

    const transition = await resolveTributeUntilRoundPlaying(app, 'daguai');
    expect(transition.nextPhase).toBe('human_turn');
    await expect(app.roundNumber).toContainText('2');
    await expect(app.humanCards).toHaveCount(27);
  });

  test('B-W8: Responsive tablet viewport (768x1024) complete playable zhongguai round', async ({
    app,
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 768, height: 1024 });

    await app.gotoLobby();
    await app.assertNoHorizontalOverflow();
    await app.assertWithinViewportWidth(app.btnStartGame, 'tablet lobby btn-start-game');

    await app.startMatch({
      mode: 'zhongguai',
      preset: 'traditional',
      targetLevel: 'single_round',
      speedTier: 'fast',
      seed: '4009',
    });

    await app.assertSeatTopology(4);
    await app.assertNoHorizontalOverflow();
    await app.assertWithinViewportWidth(app.humanHand, 'tablet human-hand');
    await app.assertWithinViewportWidth(app.btnHint, 'tablet btn-hint');
    await app.assertWithinViewportWidth(app.btnPlay, 'tablet btn-play');
    await app.assertWithinViewportWidth(app.btnPass, 'tablet btn-pass');

    const result = await driveSingleRoundToMatchOver(app, 'zhongguai', 4);
    expect(result.totalHumanPlays).toBeGreaterThanOrEqual(1);
    await expect(app.matchOverModal).toBeVisible();
    await app.assertNoHorizontalOverflow();
  });
});
