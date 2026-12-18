import { expect, type Locator, type Page } from '@playwright/test';

export type BrowserMode = 'daguai' | 'zhongguai';
export type BrowserPreset = 'traditional' | 'shanghai_tv';
export type BrowserTargetLevel = '14' | '5' | 'single_round';
export type BrowserUpgradeMode = 'traditional' | 'shanghai_tv';
export type BrowserWildcardMode = 'strongest' | 'weakest';
export type BrowserFlushTieBreak = 'lexicographic' | 'high_card';
export type BrowserJiefengMode = 'next_seat' | 'teammate';
export type BrowserTributeLead = 'first_finisher' | 'highest_tribute_giver';
export type BrowserCardVisibility = 'strict_10' | 'always_visible';
export type BrowserDifficulty = 'easy' | 'normal' | 'hard';
export type BrowserSpeedTier = 'slow' | 'normal' | 'fast';

export type CanonicalRegularRank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;
export type CanonicalRank = CanonicalRegularRank | 'small_joker' | 'big_joker';
export type CanonicalSuit = 'spades' | 'hearts' | 'clubs' | 'diamonds' | 'joker';

export interface HandCardInfo {
  readonly testId: string;
  readonly cardId: string;
  readonly rawRank: string;
  readonly rank: CanonicalRank;
  readonly rawSuit: string;
  readonly suit: CanonicalSuit;
  readonly selected: boolean;
}

export interface HandSignature {
  readonly orderedTestIds: readonly string[];
  readonly canonicalMultiset: readonly string[];
}

export interface LobbySettingsConfig {
  readonly mode?: BrowserMode;
  readonly preset?: BrowserPreset;
  readonly upgradeMode?: BrowserUpgradeMode;
  readonly targetLevel?: BrowserTargetLevel;
  readonly wildcardRankMode?: BrowserWildcardMode;
  readonly flushTieBreakMode?: BrowserFlushTieBreak;
  readonly jiefengMode?: BrowserJiefengMode;
  readonly tributeLeadMode?: BrowserTributeLead;
  readonly cardCountVisibility?: BrowserCardVisibility;
  readonly difficulty?: BrowserDifficulty;
  readonly speedTier?: BrowserSpeedTier;
  readonly seed?: string;
}

export interface RuleSelectValues {
  readonly upgradeMode: BrowserUpgradeMode;
  readonly targetLevel: BrowserTargetLevel;
  readonly wildcardRankMode: BrowserWildcardMode;
  readonly flushTieBreakMode: BrowserFlushTieBreak;
  readonly jiefengMode: BrowserJiefengMode;
  readonly tributeLeadMode: BrowserTributeLead;
  readonly cardCountVisibility: BrowserCardVisibility;
}

export const TRADITIONAL_RULE_VALUES: RuleSelectValues = {
  upgradeMode: 'traditional',
  targetLevel: '14',
  wildcardRankMode: 'strongest',
  flushTieBreakMode: 'lexicographic',
  jiefengMode: 'next_seat',
  tributeLeadMode: 'first_finisher',
  cardCountVisibility: 'strict_10',
};

export const SHANGHAI_TV_RULE_VALUES: RuleSelectValues = {
  upgradeMode: 'shanghai_tv',
  targetLevel: '5',
  wildcardRankMode: 'weakest',
  flushTieBreakMode: 'lexicographic',
  jiefengMode: 'next_seat',
  tributeLeadMode: 'first_finisher',
  cardCountVisibility: 'strict_10',
};

export function assertDefined<T>(
  value: T | null | undefined,
  message: string,
): asserts value is T {
  if (value === null || value === undefined) {
    throw new Error(message);
  }
}

export function parseCanonicalRank(raw: string): CanonicalRank {
  const normalized = raw.trim().toLowerCase();
  switch (normalized) {
    case '2':
      return 2;
    case '3':
      return 3;
    case '4':
      return 4;
    case '5':
      return 5;
    case '6':
      return 6;
    case '7':
      return 7;
    case '8':
      return 8;
    case '9':
      return 9;
    case '10':
      return 10;
    case '11':
    case 'j':
      return 11;
    case '12':
    case 'q':
      return 12;
    case '13':
    case 'k':
      return 13;
    case '14':
    case 'a':
      return 14;
    case 'small_joker':
    case 'small':
    case '小怪':
    case '小王':
      return 'small_joker';
    case 'big_joker':
    case 'big':
    case '大怪':
    case '大王':
      return 'big_joker';
    default:
      throw new Error(`Unrecognized card data-rank attribute: "${raw}"`);
  }
}

export function parseCanonicalSuit(raw: string): CanonicalSuit {
  const normalized = raw.trim().toLowerCase();
  switch (normalized) {
    case 'spades':
    case 'hearts':
    case 'clubs':
    case 'diamonds':
    case 'joker':
      return normalized;
    default:
      throw new Error(`Unrecognized card data-suit attribute: "${raw}"`);
  }
}

function parseRegularRankToken(token: string): CanonicalRegularRank | null {
  switch (token) {
    case 'A':
      return 14;
    case 'K':
      return 13;
    case 'Q':
      return 12;
    case 'J':
      return 11;
    case '2':
      return 2;
    case '3':
      return 3;
    case '4':
      return 4;
    case '5':
      return 5;
    case '6':
      return 6;
    case '7':
      return 7;
    case '8':
      return 8;
    case '9':
      return 9;
    case '10':
      return 10;
    case '11':
      return 11;
    case '12':
      return 12;
    case '13':
      return 13;
    case '14':
      return 14;
    default:
      return null;
  }
}

export function parseTrumpRankFromText(text: string): CanonicalRegularRank {
  const upper = text.trim().toUpperCase();

  const labeledMatch =
    /(?:将牌|级牌|主牌|TRUMP)[\s:：_♠♥♣♦为=(（【[-]*(1[0-4]|[2-9]|[AJKQ])(?=$|[^A-Z0-9])/.exec(
      upper,
    );
  if (labeledMatch?.[1] !== undefined) {
    const parsed = parseRegularRankToken(labeledMatch[1]);
    if (parsed !== null) {
      return parsed;
    }
  }

  const playLevelMatch =
    /(?:^|[^必])打[\s:：_♠♥♣♦=(（【[-]*(1[0-4]|[2-9]|[AJKQ])(?=$|[^A-Z0-9])/.exec(upper);
  if (playLevelMatch?.[1] !== undefined) {
    const parsed = parseRegularRankToken(playLevelMatch[1]);
    if (parsed !== null) {
      return parsed;
    }
  }

  const withoutMustPlay = upper.replace(
    /必打[\s:：_♠♥♣♦-]*(?:1[0-4]|[2-9]|[AJKQ])(?=$|[^A-Z0-9])/g,
    ' ',
  );
  const standaloneMatch = /(?:^|[^A-Z0-9])(1[0-4]|[2-9]|[AJKQ])(?=$|[^A-Z0-9])/.exec(
    withoutMustPlay,
  );
  if (standaloneMatch?.[1] !== undefined) {
    const parsed = parseRegularRankToken(standaloneMatch[1]);
    if (parsed !== null) {
      return parsed;
    }
  }

  return 2;
}

export function roundOnePower(rank: CanonicalRank, trumpRank: CanonicalRegularRank = 2): number {
  if (rank === 'big_joker') {
    return 14;
  }
  if (rank === 'small_joker') {
    return 13;
  }
  if (rank === trumpRank) {
    return 12;
  }
  return rank < trumpRank ? rank - 2 : rank - 3;
}

export function findMismatchedNonJokerPair(
  cards: readonly HandCardInfo[],
): readonly [HandCardInfo, HandCardInfo] {
  const regularCards = cards.filter(
    (card) => card.rank !== 'small_joker' && card.rank !== 'big_joker',
  );
  const first = regularCards[0];
  assertDefined(first, 'Expected at least one non-joker card in dealt hand');
  const second = regularCards.find((card) => card.rank !== first.rank);
  assertDefined(
    second,
    `Expected at least two distinct regular ranks in dealt hand (all matched ${first.rank})`,
  );
  return [first, second];
}

export function findNaturalPair(
  cards: readonly HandCardInfo[],
): readonly [HandCardInfo, HandCardInfo] | null {
  const seenRegular = new Map<CanonicalRank, HandCardInfo>();
  for (const card of cards) {
    if (card.rank === 'small_joker' || card.rank === 'big_joker') {
      continue;
    }
    const prior = seenRegular.get(card.rank);
    if (prior !== undefined) {
      return [prior, card];
    }
    seenRegular.set(card.rank, card);
  }

  const seenAny = new Map<CanonicalRank, HandCardInfo>();
  for (const card of cards) {
    const prior = seenAny.get(card.rank);
    if (prior !== undefined) {
      return [prior, card];
    }
    seenAny.set(card.rank, card);
  }
  return null;
}

export function findLowestRegularNonTrumpCard(
  cards: readonly HandCardInfo[],
  trumpRank: CanonicalRegularRank = 2,
): HandCardInfo {
  const candidates = cards.filter(
    (card) => card.rank !== 'small_joker' && card.rank !== 'big_joker' && card.rank !== trumpRank,
  );
  const pool = candidates.length > 0 ? candidates : cards;
  let lowest = pool[0];
  assertDefined(lowest, 'Cannot pick lowest card from an empty hand');
  let lowestPower = roundOnePower(lowest.rank, trumpRank);
  for (let i = 1; i < pool.length; i += 1) {
    const current = pool[i];
    if (current === undefined) {
      continue;
    }
    const power = roundOnePower(current.rank, trumpRank);
    if (power < lowestPower) {
      lowest = current;
      lowestPower = power;
    }
  }
  return lowest;
}

export function extractRankSuitMultiset(cards: readonly HandCardInfo[]): readonly string[] {
  return cards.map((card) => `${card.rank}:${card.suit}`).sort();
}

interface RawDomCard {
  readonly testId: string;
  readonly rawRank: string;
  readonly rawSuit: string;
  readonly rawSelected: string;
}

interface SelectOptionInfo {
  readonly value: string;
  readonly label: string;
}

export class GuailuziPage {
  readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  get lobbyScreen(): Locator {
    return this.page.getByTestId('lobby-screen');
  }

  get modeDaguai(): Locator {
    return this.lobbyScreen.getByTestId('mode-daguai');
  }

  get modeZhongguai(): Locator {
    return this.lobbyScreen.getByTestId('mode-zhongguai');
  }

  get presetTraditional(): Locator {
    return this.lobbyScreen.getByTestId('preset-traditional');
  }

  get presetShanghaiTv(): Locator {
    return this.lobbyScreen.getByTestId('preset-shanghai-tv');
  }

  get selectTargetLevel(): Locator {
    return this.lobbyScreen.getByTestId('select-target-level');
  }

  get selectUpgradeMode(): Locator {
    return this.lobbyScreen.getByTestId('select-upgrade-mode');
  }

  get selectWildcardMode(): Locator {
    return this.lobbyScreen.getByTestId('select-wildcard-mode');
  }

  get selectFlushTiebreak(): Locator {
    return this.lobbyScreen.getByTestId('select-flush-tiebreak');
  }

  get selectJiefengMode(): Locator {
    return this.lobbyScreen.getByTestId('select-jiefeng-mode');
  }

  get selectTributeLead(): Locator {
    return this.lobbyScreen.getByTestId('select-tribute-lead');
  }

  get selectCardVisibility(): Locator {
    return this.lobbyScreen.getByTestId('select-card-visibility');
  }

  get selectDifficulty(): Locator {
    return this.lobbyScreen.getByTestId('select-difficulty');
  }

  get lobbySelectSpeed(): Locator {
    return this.lobbyScreen.getByTestId('select-speed');
  }

  get inputSeed(): Locator {
    return this.lobbyScreen.getByTestId('input-seed');
  }

  get btnStartGame(): Locator {
    return this.lobbyScreen.getByTestId('btn-start-game');
  }

  get gameScreen(): Locator {
    return this.page.getByTestId('game-screen');
  }

  get scoreHeader(): Locator {
    return this.gameScreen.getByTestId('score-header');
  }

  get team0Level(): Locator {
    return this.scoreHeader.getByTestId('team-0-level');
  }

  get team1Level(): Locator {
    return this.scoreHeader.getByTestId('team-1-level');
  }

  get currentTrump(): Locator {
    return this.scoreHeader.getByTestId('current-trump');
  }

  get dealerTeam(): Locator {
    return this.scoreHeader.getByTestId('dealer-team');
  }

  get roundNumber(): Locator {
    return this.scoreHeader.getByTestId('round-number');
  }

  get btnRules(): Locator {
    return this.scoreHeader.getByTestId('btn-rules');
  }

  get btnBackLobby(): Locator {
    return this.scoreHeader.getByTestId('btn-back-lobby');
  }

  get btnRestartMatch(): Locator {
    return this.scoreHeader.getByTestId('btn-restart-match');
  }

  get gameSelectSpeed(): Locator {
    return this.scoreHeader.getByTestId('select-speed');
  }

  seat(seatIndex: number): Locator {
    return this.gameScreen.getByTestId(`seat-${seatIndex}`);
  }

  seatCount(seatIndex: number): Locator {
    return this.gameScreen.getByTestId(`seat-${seatIndex}-count`);
  }

  seatPlay(seatIndex: number): Locator {
    return this.gameScreen.getByTestId(`seat-${seatIndex}-play`);
  }

  seatStatus(seatIndex: number): Locator {
    return this.gameScreen.getByTestId(`seat-${seatIndex}-status`);
  }

  get tableCenter(): Locator {
    return this.gameScreen.getByTestId('table-center');
  }

  get trickPatternBadge(): Locator {
    return this.gameScreen.getByTestId('trick-pattern-badge');
  }

  get humanHand(): Locator {
    return this.gameScreen.getByTestId('human-hand');
  }

  get humanCards(): Locator {
    return this.humanHand.locator('[data-testid^="card-"]');
  }

  get selectedHumanCards(): Locator {
    return this.humanHand.locator('[data-testid^="card-"][data-selected="true"]');
  }

  humanCardById(cardId: string): Locator {
    return this.humanHand.getByTestId(`card-${cardId}`);
  }

  get selectionPreview(): Locator {
    return this.gameScreen.getByTestId('selection-preview');
  }

  get actionError(): Locator {
    return this.gameScreen.getByTestId('action-error');
  }

  get btnPlay(): Locator {
    return this.gameScreen.getByTestId('btn-play');
  }

  get btnPass(): Locator {
    return this.gameScreen.getByTestId('btn-pass');
  }

  get btnHint(): Locator {
    return this.gameScreen.getByTestId('btn-hint');
  }

  get btnClear(): Locator {
    return this.gameScreen.getByTestId('btn-clear');
  }

  get btnSort(): Locator {
    return this.gameScreen.getByTestId('btn-sort');
  }

  get btnAskCount(): Locator {
    return this.gameScreen.getByTestId('btn-ask-count');
  }

  get tributePanel(): Locator {
    return this.page.getByTestId('tribute-panel');
  }

  get btnSubmitTribute(): Locator {
    return this.tributePanel.getByTestId('btn-submit-tribute');
  }

  get btnSubmitReturnTribute(): Locator {
    return this.tributePanel.getByTestId('btn-submit-return-tribute');
  }

  get roundSummaryModal(): Locator {
    return this.page.getByTestId('round-summary-modal');
  }

  get btnNextRound(): Locator {
    return this.roundSummaryModal.getByTestId('btn-next-round');
  }

  get matchOverModal(): Locator {
    return this.page.getByTestId('match-over-modal');
  }

  get btnPlayAgain(): Locator {
    return this.matchOverModal.getByTestId('btn-play-again');
  }

  get btnReturnLobby(): Locator {
    return this.matchOverModal.getByTestId('btn-return-lobby');
  }

  get rulesModal(): Locator {
    return this.page.getByTestId('rules-modal');
  }

  get btnCloseRules(): Locator {
    return this.rulesModal.getByTestId('btn-close-rules');
  }

  async gotoLobby(path = '/'): Promise<void> {
    await this.page.goto(path);
    await expect(this.lobbyScreen).toBeVisible();
  }

  async getSpeedOptions(scope: 'lobby' | 'game'): Promise<readonly SelectOptionInfo[]> {
    const selectLocator = scope === 'lobby' ? this.lobbySelectSpeed : this.gameSelectSpeed;
    await expect(selectLocator).toBeVisible();
    const options = await selectLocator.locator('option').evaluateAll((elements) =>
      elements.map((element) => {
        if (!(element instanceof HTMLOptionElement)) {
          throw new Error(
            `Expected HTMLOptionElement inside select-speed, got <${element.tagName.toLowerCase()}>`,
          );
        }
        return {
          value: element.value,
          label: element.text.trim(),
        };
      }),
    );
    expect(options.length, `Expected at least 2 speed options in ${scope} select-speed`).toBeGreaterThanOrEqual(2);
    return options;
  }

  async selectSpeedTier(scope: 'lobby' | 'game', tier: BrowserSpeedTier): Promise<string> {
    const selectLocator = scope === 'lobby' ? this.lobbySelectSpeed : this.gameSelectSpeed;
    const options = await this.getSpeedOptions(scope);

    let chosen: SelectOptionInfo | undefined;
    if (tier === 'fast') {
      chosen =
        options.find((opt) => /instant|fastest|turbo|极速|瞬间|最快/i.test(`${opt.value} ${opt.label}`)) ??
        options.find((opt) => /fast|快/i.test(`${opt.value} ${opt.label}`)) ??
        options[options.length - 1];
    } else if (tier === 'slow') {
      chosen =
        options.find((opt) => /slow|慢/i.test(`${opt.value} ${opt.label}`)) ?? options[0];
    } else {
      chosen =
        options.find((opt) => /normal|medium|std|标准|正常|中/i.test(`${opt.value} ${opt.label}`)) ??
        options[Math.floor(options.length / 2)];
    }

    assertDefined(chosen, `Could not resolve speed option for tier "${tier}" in ${scope}`);
    await selectLocator.selectOption(chosen.value);
    await expect(selectLocator).toHaveValue(chosen.value);
    return chosen.value;
  }

  async assertRuleSelectValues(expected: RuleSelectValues): Promise<void> {
    await expect(this.selectUpgradeMode).toHaveValue(expected.upgradeMode);
    await expect(this.selectTargetLevel).toHaveValue(expected.targetLevel);
    await expect(this.selectWildcardMode).toHaveValue(expected.wildcardRankMode);
    await expect(this.selectFlushTiebreak).toHaveValue(expected.flushTieBreakMode);
    await expect(this.selectJiefengMode).toHaveValue(expected.jiefengMode);
    await expect(this.selectTributeLead).toHaveValue(expected.tributeLeadMode);
    await expect(this.selectCardVisibility).toHaveValue(expected.cardCountVisibility);
  }

  async configureLobby(config: LobbySettingsConfig): Promise<void> {
    await expect(this.lobbyScreen).toBeVisible();

    if (config.mode === 'daguai') {
      await this.modeDaguai.click();
    } else if (config.mode === 'zhongguai') {
      await this.modeZhongguai.click();
    }

    if (config.preset === 'traditional') {
      await this.presetTraditional.click();
    } else if (config.preset === 'shanghai_tv') {
      await this.presetShanghaiTv.click();
    }

    if (config.upgradeMode !== undefined) {
      await this.selectUpgradeMode.selectOption(config.upgradeMode);
    }
    if (config.targetLevel !== undefined) {
      await this.selectTargetLevel.selectOption(config.targetLevel);
    }
    if (config.wildcardRankMode !== undefined) {
      await this.selectWildcardMode.selectOption(config.wildcardRankMode);
    }
    if (config.flushTieBreakMode !== undefined) {
      await this.selectFlushTiebreak.selectOption(config.flushTieBreakMode);
    }
    if (config.jiefengMode !== undefined) {
      await this.selectJiefengMode.selectOption(config.jiefengMode);
    }
    if (config.tributeLeadMode !== undefined) {
      await this.selectTributeLead.selectOption(config.tributeLeadMode);
    }
    if (config.cardCountVisibility !== undefined) {
      await this.selectCardVisibility.selectOption(config.cardCountVisibility);
    }
    if (config.difficulty !== undefined) {
      await this.selectDifficulty.selectOption(config.difficulty);
    }
    if (config.speedTier !== undefined) {
      await this.selectSpeedTier('lobby', config.speedTier);
    }
    if (config.seed !== undefined) {
      await this.inputSeed.fill(config.seed);
    }
  }

  async startMatch(config?: LobbySettingsConfig): Promise<void> {
    if (config !== undefined) {
      await this.configureLobby(config);
    }
    await this.btnStartGame.click();
    await expect(this.gameScreen).toBeVisible();
    await expect(this.humanCards).toHaveCount(27);
  }

  async getHumanHandCards(): Promise<readonly HandCardInfo[]> {
    const rawCards = await this.humanCards.evaluateAll((elements): RawDomCard[] =>
      elements.map((element) => ({
        testId: element.getAttribute('data-testid') ?? '',
        rawRank: element.getAttribute('data-rank') ?? '',
        rawSuit: element.getAttribute('data-suit') ?? '',
        rawSelected: element.getAttribute('data-selected') ?? '',
      })),
    );

    return rawCards.map((raw) => {
      if (!raw.testId.startsWith('card-') || raw.testId.length <= 'card-'.length) {
        throw new Error(`Invalid card data-testid inside human-hand: "${raw.testId}"`);
      }
      if (raw.rawSelected !== 'true' && raw.rawSelected !== 'false') {
        throw new Error(
          `Expected data-selected="true"|"false" on ${raw.testId}, got "${raw.rawSelected}"`,
        );
      }
      return {
        testId: raw.testId,
        cardId: raw.testId.slice('card-'.length),
        rawRank: raw.rawRank,
        rank: parseCanonicalRank(raw.rawRank),
        rawSuit: raw.rawSuit,
        suit: parseCanonicalSuit(raw.rawSuit),
        selected: raw.rawSelected === 'true',
      };
    });
  }

  async readHandSignature(): Promise<HandSignature> {
    const cards = await this.getHumanHandCards();
    return {
      orderedTestIds: cards.map((card) => card.testId),
      canonicalMultiset: extractRankSuitMultiset(cards),
    };
  }

  async toggleCardById(cardId: string): Promise<boolean> {
    const card = this.humanCardById(cardId);
    const before = await card.getAttribute('data-selected');
    const nextExpected = before === 'true' ? 'false' : 'true';
    await card.click();
    await expect(card).toHaveAttribute('data-selected', nextExpected);
    return nextExpected === 'true';
  }

  async selectCardIds(cardIds: readonly string[]): Promise<void> {
    await this.clearSelection();
    for (const cardId of cardIds) {
      const card = this.humanCardById(cardId);
      await card.click();
      await expect(card).toHaveAttribute('data-selected', 'true');
    }
    await expect(this.selectedHumanCards).toHaveCount(cardIds.length);
  }

  async clearSelection(): Promise<void> {
    const selectedCount = await this.selectedHumanCards.count();
    if (selectedCount === 0) {
      return;
    }
    if ((await this.btnClear.isVisible()) && (await this.btnClear.isEnabled())) {
      await this.btnClear.click();
      await expect(this.selectedHumanCards).toHaveCount(0);
      return;
    }
    const cards = await this.getHumanHandCards();
    for (const card of cards) {
      if (card.selected) {
        await this.toggleCardById(card.cardId);
      }
    }
    await expect(this.selectedHumanCards).toHaveCount(0);
  }

  async assertIllegalPlayRejected(expectedHandCount: number): Promise<void> {
    if (await this.btnPlay.isEnabled()) {
      await this.btnPlay.click();
      await expect(this.actionError).toBeVisible();
      await expect(this.actionError).not.toHaveText(/^\s*$/);
    } else {
      await expect(this.btnPlay).toBeDisabled();
      await expect
        .poll(
          async () => {
            if (await this.selectionPreview.isVisible()) {
              const previewText = ((await this.selectionPreview.textContent()) ?? '').trim();
              if (previewText.length > 0) {
                return 'preview_feedback';
              }
            }
            if (await this.actionError.isVisible()) {
              const errorText = ((await this.actionError.textContent()) ?? '').trim();
              if (errorText.length > 0) {
                return 'error_feedback';
              }
            }
            return 'missing';
          },
          {
            timeout: 5_000,
            message:
              'Expected non-empty visible feedback text in selection-preview or action-error when btn-play is disabled for illegal selection',
          },
        )
        .not.toBe('missing');
    }
    await expect(this.humanCards).toHaveCount(expectedHandCount);
  }

  async assertNoHorizontalOverflow(tolerancePx = 2): Promise<void> {
    const metrics = await this.page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(
      metrics.scrollWidth,
      `Horizontal overflow detected: scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth}`,
    ).toBeLessThanOrEqual(metrics.innerWidth + tolerancePx);
  }

  async assertWithinViewportWidth(
    locator: Locator,
    label: string,
    tolerancePx = 2,
  ): Promise<void> {
    await expect(locator, `${label} should be visible`).toBeVisible();
    const box = await locator.boundingBox();
    assertDefined(box, `${label} returned null boundingBox`);
    const viewport = this.page.viewportSize();
    assertDefined(viewport, 'Expected non-null viewport size');
    expect(box.width, `${label} width must be > 0`).toBeGreaterThan(0);
    expect(box.height, `${label} height must be > 0`).toBeGreaterThan(0);
    expect(box.x, `${label} left edge overflows viewport`).toBeGreaterThanOrEqual(-tolerancePx);
    expect(
      box.x + box.width,
      `${label} right edge (${box.x + box.width}) exceeds viewport width (${viewport.width})`,
    ).toBeLessThanOrEqual(viewport.width + tolerancePx);
  }

  async assertSeatTopology(seatCount: 6 | 4): Promise<void> {
    for (let i = 0; i < seatCount; i += 1) {
      await expect(this.seat(i)).toBeVisible();
      await expect(this.seatCount(i)).toBeVisible();
      await expect(this.seatPlay(i)).toBeAttached();
      await expect(this.seatStatus(i)).toBeAttached();
    }
    if (seatCount === 4) {
      for (const absentSeat of [4, 5]) {
        await expect(this.seat(absentSeat)).toHaveCount(0);
        await expect(this.seatCount(absentSeat)).toHaveCount(0);
        await expect(this.seatPlay(absentSeat)).toHaveCount(0);
        await expect(this.seatStatus(absentSeat)).toHaveCount(0);
      }
    }
  }

  async assertOpponentCountVisibility(
    seatCount: 6 | 4,
    visibility: BrowserCardVisibility,
    initialDeal = true,
  ): Promise<void> {
    for (let seatIndex = 1; seatIndex < seatCount; seatIndex += 1) {
      const countBadge = this.seatCount(seatIndex);
      await expect(countBadge).toBeVisible();
      if (visibility === 'strict_10') {
        await expect(countBadge).not.toContainText(/\b(?:1[1-9]|2[0-7])\b/);
        await expect(countBadge).toContainText(/10\+|不报|>\s*10/);
      } else if (initialDeal) {
        await expect(countBadge).toContainText(/\b27\b/);
      } else {
        await expect(countBadge).toContainText(/\b(?:[0-9]|1[0-9]|2[0-7])\b/);
      }
    }
  }
}
