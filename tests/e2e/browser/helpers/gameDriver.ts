import { expect, type Locator } from '@playwright/test';
import {
  findLowestRegularNonTrumpCard,
  parseTrumpRankFromText,
  roundOnePower,
  type BrowserMode,
  type GuailuziPage,
  type HandCardInfo,
} from './pom';

export type UiPhase =
  | 'match_over'
  | 'round_over'
  | 'tribute_submit'
  | 'return_tribute_submit'
  | 'human_turn';

export type HumanTurnOutcome = 'played' | 'passed' | 'seat0_empty';

export interface RoundPlayOptions {
  readonly mode: BrowserMode;
  readonly seatCount: 6 | 4;
  readonly maxHumanActions?: number;
  readonly stepTimeoutMs?: number;
}

export interface RoundPlayTelemetry {
  readonly endPhase: 'round_over' | 'match_over';
  readonly humanPlays: number;
  readonly humanPasses: number;
  readonly humanTributesSubmitted: number;
  readonly humanReturnsSubmitted: number;
  readonly sawTributePanel: boolean;
  readonly minHandCountSeen: number;
}

export interface TributeTransitionTelemetry {
  readonly sawTributePanel: boolean;
  readonly humanTributesSubmitted: number;
  readonly humanReturnsSubmitted: number;
  readonly nextPhase: 'human_turn' | 'round_over' | 'match_over';
}

export interface SeatPlayState {
  readonly text: string;
  readonly cardTestIds: string;
  readonly signature: string;
  readonly nonEmpty: boolean;
}

export async function safeText(locator: Locator): Promise<string> {
  if ((await locator.count()) === 0) {
    return '';
  }
  return ((await locator.first().textContent()) ?? '').trim();
}

export async function readSeatPlayState(
  app: GuailuziPage,
  seatIndex: number,
): Promise<SeatPlayState> {
  const playLocator = app.seatPlay(seatIndex);
  const text = await safeText(playLocator);
  const cardTestIds =
    (await playLocator.count()) === 0
      ? ''
      : (
          await playLocator
            .first()
            .locator('[data-testid^="card-"]')
            .evaluateAll((elements) =>
              elements.map((element) => element.getAttribute('data-testid') ?? ''),
            )
        ).join(',');
  return {
    text,
    cardTestIds,
    signature: `${text}::${cardTestIds}`,
    nonEmpty: text.length > 0 || cardTestIds.length > 0,
  };
}

export async function readTableFingerprint(
  app: GuailuziPage,
  seatCount: 6 | 4,
): Promise<string> {
  const parts: string[] = [await safeText(app.trickPatternBadge)];
  for (let seatIndex = 0; seatIndex < seatCount; seatIndex += 1) {
    const playState = await readSeatPlayState(app, seatIndex);
    parts.push(playState.signature);
    parts.push(await safeText(app.seatCount(seatIndex)));
    parts.push(await safeText(app.seatStatus(seatIndex)));
  }
  return parts.join('|');
}

export async function waitForActionablePhase(
  app: GuailuziPage,
  stepTimeoutMs = 30_000,
): Promise<UiPhase> {
  const actionable = app.matchOverModal
    .or(app.roundSummaryModal)
    .or(app.btnSubmitTribute)
    .or(app.btnSubmitReturnTribute)
    .or(app.gameScreen.locator('[data-testid="btn-hint"]:not([disabled])'))
    .or(app.gameScreen.locator('[data-testid="btn-pass"]:not([disabled])'))
    .or(app.gameScreen.locator('[data-testid="btn-play"]:not([disabled])'))
    .filter({ visible: true })
    .first();

  await actionable.waitFor({ state: 'visible', timeout: stepTimeoutMs });

  if (await app.matchOverModal.isVisible()) {
    return 'match_over';
  }
  if (await app.roundSummaryModal.isVisible()) {
    return 'round_over';
  }
  if (await app.btnSubmitTribute.isVisible()) {
    return 'tribute_submit';
  }
  if (await app.btnSubmitReturnTribute.isVisible()) {
    return 'return_tribute_submit';
  }
  return 'human_turn';
}

export async function playOneHumanTurn(
  app: GuailuziPage,
  seatCount: 6 | 4,
): Promise<HumanTurnOutcome> {
  const handCountBefore = await app.humanCards.count();
  if (handCountBefore === 0) {
    return 'seat0_empty';
  }

  await app.clearSelection();

  const isLeading = !(await app.btnPass.isEnabled());

  if (await app.btnHint.isEnabled()) {
    await app.btnHint.click();

    if (isLeading) {
      await expect(app.btnPlay).toBeEnabled({ timeout: 5_000 });
      await expect(app.selectedHumanCards.first()).toBeVisible();
    }

    const selectedAfterHint = await app.selectedHumanCards.count();
    const canPlay = selectedAfterHint > 0 && (await app.btnPlay.isEnabled());

    if (canPlay) {
      await app.btnPlay.click();

      await expect
        .poll(
          async () => {
            if (await app.matchOverModal.isVisible()) {
              return 'match_over';
            }
            if (await app.roundSummaryModal.isVisible()) {
              return 'round_over';
            }
            return (await app.humanCards.count()) < handCountBefore ? 'played' : 'pending';
          },
          {
            timeout: 10_000,
            message: `Expected hand count to drop below ${handCountBefore} after clicking btn-play`,
          },
        )
        .not.toBe('pending');

      return 'played';
    }
  }

  await passOneHumanTurn(app, seatCount, 10_000);
  return 'passed';
}

export async function passOneHumanTurn(
  app: GuailuziPage,
  seatCount: 6 | 4,
  timeoutMs = 15_000,
): Promise<void> {
  await expect(app.btnPass).toBeEnabled();
  const fingerprintBefore = await readTableFingerprint(app, seatCount);
  await app.btnPass.click();

  await expect
    .poll(
      async () => {
        if (await app.matchOverModal.isVisible()) {
          return 'match_over';
        }
        if (await app.roundSummaryModal.isVisible()) {
          return 'round_over';
        }
        if (!(await app.btnPass.isEnabled())) {
          return 'turn_left_seat0';
        }
        return (await readTableFingerprint(app, seatCount)) !== fingerprintBefore
          ? 'table_advanced'
          : 'pending';
      },
      {
        timeout: timeoutMs,
        message: 'Expected turn or table state to advance after clicking btn-pass',
      },
    )
    .not.toBe('pending');
}

function orderTributeCandidates(
  cards: readonly HandCardInfo[],
  mode: BrowserMode,
  trumpText: string,
): readonly HandCardInfo[] {
  const trumpRank = parseTrumpRankFromText(trumpText);
  return [...cards].sort((a, b) => {
    if (mode === 'zhongguai') {
      const aIsJoker = a.rank === 'big_joker' || a.rank === 'small_joker';
      const bIsJoker = b.rank === 'big_joker' || b.rank === 'small_joker';
      if (aIsJoker !== bIsJoker) {
        return aIsJoker ? 1 : -1;
      }
    }
    return roundOnePower(b.rank, trumpRank) - roundOnePower(a.rank, trumpRank);
  });
}

async function waitForTributeSubmissionSettled(
  app: GuailuziPage,
  submitButton: Locator,
  previousErrorText: string,
  timeoutMs = 1_500,
): Promise<'submitted' | 'rejected' | 'timeout'> {
  const deadline = Date.now() + timeoutMs;

  for (let frame = 0; frame < 40 && Date.now() < deadline; frame += 1) {
    if (!(await submitButton.isVisible()) || !(await app.tributePanel.isVisible())) {
      return 'submitted';
    }
    if (await app.actionError.isVisible()) {
      const errorText = await safeText(app.actionError);
      if (errorText.length > 0 && (errorText !== previousErrorText || frame >= 3)) {
        if (!(await submitButton.isVisible()) || !(await app.tributePanel.isVisible())) {
          return 'submitted';
        }
        return 'rejected';
      }
    }
    await app.page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          window.requestAnimationFrame(() => {
            resolve();
          });
        }),
    );
  }

  if (!(await submitButton.isVisible()) || !(await app.tributePanel.isVisible())) {
    return 'submitted';
  }
  return 'timeout';
}

export async function handleTributeStep(
  app: GuailuziPage,
  kind: 'tribute_submit' | 'return_tribute_submit',
  mode: BrowserMode,
): Promise<boolean> {
  if (kind === 'tribute_submit') {
    if (!(await app.btnSubmitTribute.isVisible())) {
      return false;
    }

    let submittedInCandidateLoop = false;

    if (
      (await app.selectedHumanCards.count()) === 1 &&
      (await app.btnSubmitTribute.isVisible()) &&
      (await app.btnSubmitTribute.isEnabled())
    ) {
      const previousErrorText = (await app.actionError.isVisible())
        ? await safeText(app.actionError)
        : '';
      await app.btnSubmitTribute.click();
      const outcome = await waitForTributeSubmissionSettled(
        app,
        app.btnSubmitTribute,
        previousErrorText,
        1_500,
      );
      if (outcome === 'submitted') {
        submittedInCandidateLoop = true;
      }
    }

    if (!submittedInCandidateLoop && (await app.btnSubmitTribute.isVisible())) {
      await app.clearSelection();

      const eligibleMarked = app.humanHand.locator(
        '[data-testid^="card-"][data-tribute-eligible="true"]',
      );
      if ((await eligibleMarked.count()) > 0) {
        const firstEligible = eligibleMarked.first();
        if ((await firstEligible.isVisible()) && !(await firstEligible.isDisabled())) {
          await firstEligible.click();
          if (
            (await app.selectedHumanCards.count()) === 1 &&
            (await app.btnSubmitTribute.isVisible()) &&
            (await app.btnSubmitTribute.isEnabled())
          ) {
            const previousErrorText = (await app.actionError.isVisible())
              ? await safeText(app.actionError)
              : '';
            await app.btnSubmitTribute.click();
            const outcome = await waitForTributeSubmissionSettled(
              app,
              app.btnSubmitTribute,
              previousErrorText,
              1_500,
            );
            if (outcome === 'submitted') {
              submittedInCandidateLoop = true;
            }
          }
        }
      }
    }

    if (!submittedInCandidateLoop && (await app.btnSubmitTribute.isVisible())) {
      await app.clearSelection();
      const cards = await app.getHumanHandCards();
      const ordered = orderTributeCandidates(cards, mode, await safeText(app.currentTrump));

      for (const candidate of ordered) {
        if (!(await app.btnSubmitTribute.isVisible()) || !(await app.tributePanel.isVisible())) {
          break;
        }
        const cardLocator = app.humanCardById(candidate.cardId);
        if (!(await cardLocator.isVisible()) || (await cardLocator.isDisabled())) {
          continue;
        }
        await cardLocator.click();
        if (
          (await app.selectedHumanCards.count()) === 1 &&
          (await app.btnSubmitTribute.isVisible()) &&
          (await app.btnSubmitTribute.isEnabled())
        ) {
          const previousErrorText = (await app.actionError.isVisible())
            ? await safeText(app.actionError)
            : '';
          await app.btnSubmitTribute.click();
          const outcome = await waitForTributeSubmissionSettled(
            app,
            app.btnSubmitTribute,
            previousErrorText,
            1_500,
          );
          if (
            outcome === 'submitted' ||
            !(await app.btnSubmitTribute.isVisible()) ||
            !(await app.tributePanel.isVisible())
          ) {
            submittedInCandidateLoop = true;
            break;
          }
        }
        if (!(await app.btnSubmitTribute.isVisible()) || !(await app.tributePanel.isVisible())) {
          break;
        }
        if ((await cardLocator.count()) > 0) {
          const selectedAttr = await cardLocator.getAttribute('data-selected');
          if (selectedAttr === 'true') {
            await cardLocator.click();
          }
        }
      }
    }

    if (!submittedInCandidateLoop) {
      if (
        !(await app.btnSubmitTribute.isVisible()) ||
        !(await app.btnSubmitTribute.isEnabled())
      ) {
        await expect
          .poll(
            async () => {
              if (!(await app.btnSubmitTribute.isVisible())) {
                return 'hidden';
              }
              if (await app.btnSubmitTribute.isEnabled()) {
                return 'enabled';
              }
              if (!(await app.tributePanel.isVisible())) {
                return 'panel_closed';
              }
              return 'waiting';
            },
            { timeout: 15_000, message: 'Waiting for tribute button state to advance' },
          )
          .not.toBe('waiting');

        if (
          !(await app.btnSubmitTribute.isVisible()) ||
          !(await app.btnSubmitTribute.isEnabled())
        ) {
          return false;
        }
      }

      await app.btnSubmitTribute.click();
    }

    await expect
      .poll(
        async () => {
          if (!(await app.btnSubmitTribute.isVisible())) {
            return 'submitted';
          }
          if (!(await app.tributePanel.isVisible())) {
            return 'panel_closed';
          }
          return 'pending';
        },
        {
          timeout: 15_000,
          message: 'Expected tribute submission to hide btn-submit-tribute or tribute-panel',
        },
      )
      .not.toBe('pending');

    return true;
  }

  if (!(await app.btnSubmitReturnTribute.isVisible())) {
    return false;
  }

  let submittedReturn = false;

  if (
    (await app.selectedHumanCards.count()) === 1 &&
    (await app.btnSubmitReturnTribute.isVisible()) &&
    (await app.btnSubmitReturnTribute.isEnabled())
  ) {
    const previousErrorText = (await app.actionError.isVisible())
      ? await safeText(app.actionError)
      : '';
    await app.btnSubmitReturnTribute.click();
    const outcome = await waitForTributeSubmissionSettled(
      app,
      app.btnSubmitReturnTribute,
      previousErrorText,
      1_500,
    );
    if (outcome === 'submitted') {
      submittedReturn = true;
    }
  }

  if (!submittedReturn) {
    if (!(await app.btnSubmitReturnTribute.isVisible())) {
      return false;
    }
    await app.clearSelection();
    const cards = await app.getHumanHandCards();
    const trumpRank = parseTrumpRankFromText(await safeText(app.currentTrump));
    const lowest = findLowestRegularNonTrumpCard(cards, trumpRank);
    await app.humanCardById(lowest.cardId).click();
    await expect(app.selectedHumanCards).toHaveCount(1);
    await expect(app.btnSubmitReturnTribute).toBeEnabled({ timeout: 5_000 });
    await app.btnSubmitReturnTribute.click();
  }

  await expect
    .poll(
      async () => {
        if (!(await app.btnSubmitReturnTribute.isVisible())) {
          return 'submitted';
        }
        if (!(await app.tributePanel.isVisible())) {
          return 'panel_closed';
        }
        return 'pending';
      },
      {
        timeout: 15_000,
        message:
          'Expected return-tribute submission to hide btn-submit-return-tribute or tribute-panel',
      },
    )
    .not.toBe('pending');

  return true;
}

export async function resolveTributeUntilRoundPlaying(
  app: GuailuziPage,
  mode: BrowserMode,
  stepTimeoutMs = 30_000,
): Promise<TributeTransitionTelemetry> {
  let sawTributePanel = await app.tributePanel.isVisible();
  let humanTributesSubmitted = 0;
  let humanReturnsSubmitted = 0;

  for (let step = 0; step < 12; step += 1) {
    const phase = await waitForActionablePhase(app, stepTimeoutMs);
    if (await app.tributePanel.isVisible()) {
      sawTributePanel = true;
    }

    if (phase === 'tribute_submit') {
      sawTributePanel = true;
      const submitted = await handleTributeStep(app, 'tribute_submit', mode);
      if (submitted) {
        humanTributesSubmitted += 1;
      }
      continue;
    }

    if (phase === 'return_tribute_submit') {
      sawTributePanel = true;
      const submitted = await handleTributeStep(app, 'return_tribute_submit', mode);
      if (submitted) {
        humanReturnsSubmitted += 1;
      }
      continue;
    }

    return {
      sawTributePanel,
      humanTributesSubmitted,
      humanReturnsSubmitted,
      nextPhase: phase,
    };
  }

  throw new Error(
    `Tribute transition exceeded 12 steps without entering play (round=${await safeText(app.roundNumber)})`,
  );
}

export async function playRoundToCompletion(
  app: GuailuziPage,
  options: RoundPlayOptions,
): Promise<RoundPlayTelemetry> {
  const maxHumanActions = options.maxHumanActions ?? 250;
  const stepTimeoutMs = options.stepTimeoutMs ?? 30_000;

  let humanPlays = 0;
  let humanPasses = 0;
  let humanTributesSubmitted = 0;
  let humanReturnsSubmitted = 0;
  let sawTributePanel = false;
  let minHandCountSeen = await app.humanCards.count();
  const recentActions: string[] = [];

  for (let step = 0; step < maxHumanActions; step += 1) {
    const phase = await waitForActionablePhase(app, stepTimeoutMs);

    if (await app.tributePanel.isVisible()) {
      sawTributePanel = true;
    }

    const currentHandCount = await app.humanCards.count();
    if (currentHandCount < minHandCountSeen) {
      minHandCountSeen = currentHandCount;
    }

    if (phase === 'round_over' || phase === 'match_over') {
      return {
        endPhase: phase,
        humanPlays,
        humanPasses,
        humanTributesSubmitted,
        humanReturnsSubmitted,
        sawTributePanel,
        minHandCountSeen,
      };
    }

    if (phase === 'tribute_submit') {
      sawTributePanel = true;
      const submitted = await handleTributeStep(app, 'tribute_submit', options.mode);
      if (submitted) {
        humanTributesSubmitted += 1;
      }
      recentActions.push('tribute_submit');
      continue;
    }

    if (phase === 'return_tribute_submit') {
      sawTributePanel = true;
      const submitted = await handleTributeStep(app, 'return_tribute_submit', options.mode);
      if (submitted) {
        humanReturnsSubmitted += 1;
      }
      recentActions.push('return_tribute_submit');
      continue;
    }

    const outcome = await playOneHumanTurn(app, options.seatCount);
    recentActions.push(outcome);
    if (outcome === 'played') {
      humanPlays += 1;
    } else if (outcome === 'passed') {
      humanPasses += 1;
    }

    const updatedHandCount = await app.humanCards.count();
    if (updatedHandCount < minHandCountSeen) {
      minHandCountSeen = updatedHandCount;
    }
  }

  const lastFive = recentActions.slice(-5).join(', ');
  throw new Error(
    `Circuit breaker triggered after ${maxHumanActions} human steps ` +
      `(round=${await safeText(app.roundNumber)}, handCount=${await app.humanCards.count()}, ` +
      `trick="${await safeText(app.trickPatternBadge)}", recent=[${lastFive}])`,
  );
}

export async function driveSingleRoundToMatchOver(
  app: GuailuziPage,
  mode: BrowserMode,
  seatCount: 6 | 4,
  maxRounds = 3,
): Promise<{ readonly roundsPlayed: number; readonly totalHumanPlays: number }> {
  let totalHumanPlays = 0;

  for (let roundIndex = 1; roundIndex <= maxRounds; roundIndex += 1) {
    const telemetry = await playRoundToCompletion(app, { mode, seatCount });
    totalHumanPlays += telemetry.humanPlays;

    if (telemetry.endPhase === 'match_over') {
      await expect(app.matchOverModal).toBeVisible();
      expect(totalHumanPlays, 'Expected human seat to execute at least one legal play').toBeGreaterThanOrEqual(1);
      return { roundsPlayed: roundIndex, totalHumanPlays };
    }

    await expect(app.roundSummaryModal).toBeVisible();
    await expect(app.btnNextRound).toBeVisible();
    await app.btnNextRound.click();
    await expect(app.roundSummaryModal).not.toBeVisible();
    await expect(app.humanCards).toHaveCount(27);
  }

  throw new Error(`Expected single_round match to reach match_over within ${maxRounds} rounds`);
}
