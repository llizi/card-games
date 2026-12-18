import {
  canBeat,
  evaluatePlay,
  formatRankLabel,
  type AiDifficulty,
  type Card,
  type CardCountReport,
  type CardCountVisibility,
  type EffectiveRank,
  type EvaluatedPlay,
  type FiveCardCategory,
  type FlushTieBreakMode,
  type JiefengMode,
  type PlayerView,
  type RoadLength,
  type SeatIndex,
  type SeatPublicInfo,
  type Suit,
  type TargetLevel,
  type TeamId,
  type TributeLeadMode,
  type UpgradeMode,
  type WildSubstitution,
  type WildcardRankMode,
} from '../../engine';

export const SUIT_SYMBOLS: Readonly<Record<Suit, string>> = {
  spades: '♠',
  hearts: '♥',
  clubs: '♣',
  diamonds: '♦',
};

export const ROAD_NAMES: Readonly<Record<RoadLength, string>> = {
  1: '1路 单张',
  2: '2路 对子',
  3: '3路 三张',
  5: '5路',
};

export const FIVE_CARD_CATEGORY_NAMES: Readonly<Record<FiveCardCategory, string>> = {
  straight: '杂顺',
  flush: '同花',
  full_house: '葫芦',
  four_plus_one: '炸弹(四带一)',
  straight_flush: '同花顺',
  five_of_a_kind: '五同',
};

const STRAIGHT_RANGE_LABELS: Readonly<Record<number, string>> = {
  5: 'A-5',
  6: '2-6',
  7: '3-7',
  8: '4-8',
  9: '5-9',
  10: '6-10',
  11: '7-J',
  12: '8-Q',
  13: '9-K',
  14: '10-A',
};

export type SelectionPreviewStatus =
  | 'idle'
  | 'valid'
  | 'invalid'
  | 'tribute_valid'
  | 'tribute_invalid'
  | 'waiting';

export interface SelectionPreview {
  readonly status: SelectionPreviewStatus;
  readonly canSubmit: boolean;
  readonly text: string;
  readonly play: EvaluatedPlay | null;
  readonly substitutionLabels: readonly string[];
}

export function formatRank(rank: EffectiveRank): string {
  return formatRankLabel(rank);
}

export function formatCardShort(card: Card): string {
  if (card.kind === 'joker') {
    return card.joker === 'big' ? '大怪' : '小怪';
  }
  return `${SUIT_SYMBOLS[card.suit]}${formatRankLabel(card.rank)}`;
}

export function formatCardRankAttr(card: Card): string {
  if (card.kind === 'joker') {
    return card.joker === 'big' ? 'big_joker' : 'small_joker';
  }
  return String(card.rank);
}

export function formatCardSuitAttr(card: Card): string {
  if (card.kind === 'joker') {
    return 'joker';
  }
  return card.suit;
}

export function formatStraightRange(high: number): string | null {
  return STRAIGHT_RANGE_LABELS[high] ?? null;
}

export function formatEvaluatedPlay(play: EvaluatedPlay): string {
  switch (play.road) {
    case 1:
      return `1路 单张 ${formatRankLabel(play.effectiveRank)}`;
    case 2:
      return `2路 对子 ${formatRankLabel(play.effectiveRank)}`;
    case 3:
      return `3路 三张 ${formatRankLabel(play.effectiveRank)}`;
    case 5: {
      const categoryName = FIVE_CARD_CATEGORY_NAMES[play.category];
      if (play.category === 'straight' || play.category === 'straight_flush') {
        const high = play.compareKey[0];
        const rangeLabel = high !== undefined ? formatStraightRange(high) : null;
        if (rangeLabel !== null) {
          return `5路 ${categoryName} (${rangeLabel})`;
        }
      }
      return `5路 ${categoryName}`;
    }
  }
}

export function formatWildSubstitutionTarget(sub: WildSubstitution): string {
  if (sub.asKind === 'small_joker') {
    return '小怪';
  }
  if (sub.asSuit !== undefined) {
    return `${SUIT_SYMBOLS[sub.asSuit]}${formatRankLabel(sub.asRank)}`;
  }
  return formatRankLabel(sub.asRank);
}

export function formatWildSubstitutions(play: EvaluatedPlay): readonly string[] {
  if (play.substitutions.length === 0) {
    return [];
  }
  const cardById = new Map<string, Card>();
  for (const card of play.cards) {
    cardById.set(card.id, card);
  }

  return play.substitutions.map((sub) => {
    const originalCard = cardById.get(sub.cardId);
    const jokerLabel =
      originalCard?.kind === 'joker' && originalCard.joker === 'small' ? '小怪' : '大怪';
    return `${jokerLabel}→${formatWildSubstitutionTarget(sub)}`;
  });
}

export function formatPlayWithSubstitutions(play: EvaluatedPlay): string {
  const baseLabel = formatEvaluatedPlay(play);
  const subs = formatWildSubstitutions(play);
  if (subs.length === 0) {
    return baseLabel;
  }
  return `${baseLabel} · ${subs.join('、')}`;
}

export function formatTeamName(team: TeamId): string {
  return team === 0 ? '我方' : '对方';
}

export function formatSeatName(seat: SeatIndex, viewerSeat: SeatIndex = 0): string {
  if (seat === viewerSeat) {
    return '你';
  }
  return `${seat}号位`;
}

export function formatFinishRank(finishRank: number, playerCount: 4 | 6): string {
  if (finishRank === 1) {
    return '头家';
  }
  if (finishRank === 2) {
    return '二家';
  }
  if (finishRank === 3) {
    return '三家';
  }
  if (finishRank >= playerCount) {
    return '末家';
  }
  if (finishRank === 4) {
    return '四家';
  }
  if (finishRank === 5) {
    return '五家';
  }
  return `第${finishRank}名`;
}

export function formatVisibleCardCount(visibleCardCount: number | null): string {
  if (visibleCardCount === null) {
    return '不报 (10+)';
  }
  return `剩 ${visibleCardCount} 张`;
}

export function formatSeatStatus(seatInfo: SeatPublicInfo, playerCount: 4 | 6): string {
  if (seatInfo.finishRank !== null) {
    return formatFinishRank(seatInfo.finishRank, playerCount);
  }
  if (seatInfo.isFinished) {
    return '已出完';
  }
  if (seatInfo.isCurrentTurn) {
    return seatInfo.isSelf ? '轮到你' : '思考中';
  }
  if (seatInfo.hasPassedCurrentTrick) {
    return '不出';
  }
  if (seatInfo.lastActionInTrick?.kind === 'play') {
    return '已出牌';
  }
  return '等待';
}

export function formatTargetLevel(targetLevel: TargetLevel): string {
  if (targetLevel === 14) {
    return '打到 A（2→A · 必打A）';
  }
  if (targetLevel === 5) {
    return '快速赛（2→5 · 必打5）';
  }
  return '单局胜负';
}

export function formatUpgradeMode(mode: UpgradeMode): string {
  return mode === 'traditional' ? '上海传统（守庄+L / 换庄+(L-1)）' : '上海电视赛（守庄+1 / 换庄+0）';
}

export function formatWildcardMode(mode: WildcardRankMode): string {
  return mode === 'strongest' ? '取最大牌力（标准）' : '低位补齐（顺子/同花低填）';
}

export function formatFlushTieBreak(mode: FlushTieBreakMode): string {
  return mode === 'lexicographic' ? '逐张比大小' : '仅比最大牌';
}

export function formatJiefengMode(mode: JiefengMode): string {
  return mode === 'next_seat' ? '顺延下家接风' : '队友接风';
}

export function formatTributeLead(mode: TributeLeadMode): string {
  return mode === 'first_finisher' ? '头家先出' : '大贡先出';
}

export function formatCardVisibility(mode: CardCountVisibility): string {
  return mode === 'strict_10' ? '10张以内报牌（>10不报）' : '始终显示余牌';
}

export function formatDifficulty(difficulty: AiDifficulty): string {
  switch (difficulty) {
    case 'easy':
      return '休闲 AI';
    case 'normal':
      return '标准 AI';
    case 'hard':
      return '高手 AI';
  }
}

export function formatCountReportSummary(
  reports: readonly CardCountReport[],
  viewerSeat: SeatIndex = 0,
): string {
  if (reports.length === 0) {
    return '';
  }
  return reports
    .map(
      (report) =>
        `${formatSeatName(report.targetSeat, viewerSeat)}：${formatVisibleCardCount(report.reportedCount)}`,
    )
    .join(' ｜ ');
}

export function evaluateSelectionPreview(
  view: PlayerView,
  selectedCardIds: readonly string[],
): SelectionPreview {
  const handById = new Map<string, Card>();
  for (const card of view.hand) {
    handById.set(card.id, card);
  }

  const hasUnknownCardId = selectedCardIds.some((id) => !handById.has(id));

  const selectedCards: Card[] = [];
  for (const id of selectedCardIds) {
    const found = handById.get(id);
    if (found !== undefined) {
      selectedCards.push(found);
    }
  }

  if (view.phase === 'round_over' || view.phase === 'match_over') {
    return {
      status: 'waiting',
      canSubmit: false,
      text: '本局已结束',
      play: null,
      substitutionLabels: [],
    };
  }

  if (view.phase === 'tribute') {
    const req = view.tribute.myRequirement;
    if (req === null) {
      return {
        status: 'waiting',
        canSubmit: false,
        text: '等待其他玩家完成进贡...',
        play: null,
        substitutionLabels: [],
      };
    }
    if (hasUnknownCardId) {
      return {
        status: 'tribute_invalid',
        canSubmit: false,
        text: '所选牌不在手牌中',
        play: null,
        substitutionLabels: [],
      };
    }
    if (selectedCards.length === 0) {
      return {
        status: 'idle',
        canSubmit: false,
        text: view.config.tributeExcludesJokers
          ? '请选择 1 张最大非怪牌进贡（中怪路子贡将不贡怪）'
          : '请选择 1 张最大牌进贡（含大小怪）',
        play: null,
        substitutionLabels: [],
      };
    }
    if (selectedCards.length > 1) {
      return {
        status: 'tribute_invalid',
        canSubmit: false,
        text: `进贡只能选择 1 张牌（当前已选 ${selectedCards.length} 张）`,
        play: null,
        substitutionLabels: [],
      };
    }
    const chosen = selectedCards[0];
    if (chosen === undefined) {
      return {
        status: 'idle',
        canSubmit: false,
        text: '请选择 1 张符合规则的进贡牌',
        play: null,
        substitutionLabels: [],
      };
    }
    if (req.eligibleCardIds.includes(chosen.id)) {
      return {
        status: 'tribute_valid',
        canSubmit: true,
        text: `确认进贡：${formatCardShort(chosen)}`,
        play: null,
        substitutionLabels: [],
      };
    }
    return {
      status: 'tribute_invalid',
      canSubmit: false,
      text:
        view.config.tributeExcludesJokers && chosen.kind === 'joker'
          ? '中怪路子贡将不贡怪，不能进贡大小怪'
          : '进贡必须选择手牌中符合规则的最大牌',
      play: null,
      substitutionLabels: [],
    };
  }

  if (view.phase === 'return_tribute') {
    const pendingReturn = view.tribute.myPendingReturn;
    if (pendingReturn === null) {
      return {
        status: 'waiting',
        canSubmit: false,
        text: '等待其他玩家完成还贡...',
        play: null,
        substitutionLabels: [],
      };
    }
    if (hasUnknownCardId) {
      return {
        status: 'tribute_invalid',
        canSubmit: false,
        text: '所选牌不在手牌中',
        play: null,
        substitutionLabels: [],
      };
    }
    if (selectedCards.length === 0) {
      return {
        status: 'idle',
        canSubmit: false,
        text: '请从手牌中任选 1 张牌还贡',
        play: null,
        substitutionLabels: [],
      };
    }
    if (selectedCards.length > 1) {
      return {
        status: 'tribute_invalid',
        canSubmit: false,
        text: `还贡只能选择 1 张牌（当前已选 ${selectedCards.length} 张）`,
        play: null,
        substitutionLabels: [],
      };
    }
    const chosen = selectedCards[0];
    if (chosen === undefined) {
      return {
        status: 'idle',
        canSubmit: false,
        text: '请从手牌中任选 1 张牌还贡',
        play: null,
        substitutionLabels: [],
      };
    }
    return {
      status: 'tribute_valid',
      canSubmit: true,
      text: `确认还贡：${formatCardShort(chosen)}`,
      play: null,
      substitutionLabels: [],
    };
  }

  if (hasUnknownCardId) {
    return {
      status: 'invalid',
      canSubmit: false,
      text: '所选牌不在手牌中',
      play: null,
      substitutionLabels: [],
    };
  }

  const isHumanTurn = view.currentTurnSeat === view.viewerSeat;

  if (selectedCards.length === 0) {
    if (!isHumanTurn) {
      return {
        status: 'waiting',
        canSubmit: false,
        text: '等待其他玩家出牌...',
        play: null,
        substitutionLabels: [],
      };
    }
    if (view.trick === null) {
      return {
        status: 'idle',
        canSubmit: false,
        text: '轮到你领出：请选择 1/2/3/5 张合法牌型',
        play: null,
        substitutionLabels: [],
      };
    }
    return {
      status: 'idle',
      canSubmit: false,
      text: `需跟出 ${view.trick.road} 路更大牌型，或点击不出`,
      play: null,
      substitutionLabels: [],
    };
  }

  const evalResult = evaluatePlay(selectedCards, view.trumpRank, view.options);
  if (!evalResult.ok) {
    switch (evalResult.error) {
      case 'INVALID_CARD_COUNT':
        return {
          status: 'invalid',
          canSubmit: false,
          text: `牌张数不合法（已选 ${selectedCards.length} 张）：仅支持 1/2/3/5 路`,
          play: null,
          substitutionLabels: [],
        };
      case 'DUPLICATE_CARD_ID':
        return {
          status: 'invalid',
          canSubmit: false,
          text: '选牌中存在重复牌',
          play: null,
          substitutionLabels: [],
        };
      case 'INVALID_PATTERN':
        return {
          status: 'invalid',
          canSubmit: false,
          text: `所选 ${selectedCards.length} 张无法组成合法牌型`,
          play: null,
          substitutionLabels: [],
        };
    }
  }

  const evaluated = evalResult.value;
  const label = formatPlayWithSubstitutions(evaluated);
  const subs = formatWildSubstitutions(evaluated);

  if (!isHumanTurn) {
    return {
      status: 'waiting',
      canSubmit: false,
      text: `${label}（等待轮到你）`,
      play: evaluated,
      substitutionLabels: subs,
    };
  }

  if (view.trick !== null) {
    if (evaluated.road !== view.trick.road) {
      return {
        status: 'invalid',
        canSubmit: false,
        text: `牌路不符：需跟出 ${view.trick.road} 路，当前为 ${formatEvaluatedPlay(evaluated)}`,
        play: evaluated,
        substitutionLabels: subs,
      };
    }
    if (!canBeat(evaluated, view.trick.currentWinningPlay, view.options)) {
      return {
        status: 'invalid',
        canSubmit: false,
        text: `牌力不足：${formatEvaluatedPlay(evaluated)} 无法大过桌面牌`,
        play: evaluated,
        substitutionLabels: subs,
      };
    }
  }

  return {
    status: 'valid',
    canSubmit: true,
    text: label,
    play: evaluated,
    substitutionLabels: subs,
  };
}
