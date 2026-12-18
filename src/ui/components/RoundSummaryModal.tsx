import type { ReactElement } from 'react';
import type { RoundOverPlayerView } from '../../engine';
import {
  formatFinishRank,
  formatRank,
  formatSeatName,
  formatTeamName,
} from '../utils/formatters';

export interface RoundSummaryModalProps {
  readonly view: RoundOverPlayerView;
  readonly onNextRound: () => void;
}

export function RoundSummaryModal({
  view,
  onNextRound,
}: RoundSummaryModalProps): ReactElement {
  const outcome = view.lastRoundOutcome;
  const playerCount = view.config.playerCount;
  const bannerClass = outcome.isDraw
    ? 'modal-banner is-draw'
    : outcome.winningTeam === 1
      ? 'modal-banner team-1'
      : 'modal-banner';

  const bannerText = outcome.isDraw
    ? '本局平局 · 头家所在队伍未先全员出完'
    : `${formatTeamName(outcome.winningTeam)} 赢得本局（升 ${outcome.levelDelta} 级）`;

  const nextTrumpRank = outcome.teamLevelsAfter[outcome.nextDealerTeam];

  return (
    <div className="modal-backdrop">
      <div
        className="modal-card"
        data-testid="round-summary-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="round-summary-title"
      >
        <h2 id="round-summary-title" className="modal-title">
          {`第 ${outcome.roundNumber} 局结算`}
        </h2>

        <div className={bannerClass}>{bannerText}</div>

        <div className="modal-kv-list">
          <div className="modal-kv-item">
            <span className="modal-kv-label">我方级数</span>
            <span className="modal-kv-value">
              {`${formatRank(outcome.teamLevelsBefore[0])} → ${formatRank(outcome.teamLevelsAfter[0])}`}
            </span>
          </div>
          <div className="modal-kv-item">
            <span className="modal-kv-label">对方级数</span>
            <span className="modal-kv-value">
              {`${formatRank(outcome.teamLevelsBefore[1])} → ${formatRank(outcome.teamLevelsAfter[1])}`}
            </span>
          </div>
          <div className="modal-kv-item">
            <span className="modal-kv-label">下局庄家与将牌</span>
            <span className="modal-kv-value">
              {`${formatTeamName(outcome.nextDealerTeam)} · 将牌 ${formatRank(nextTrumpRank)}`}
            </span>
          </div>
          <div className="modal-kv-item">
            <span className="modal-kv-label">下局进贡</span>
            <span className="modal-kv-value">
              {outcome.tributeCount > 0 ? `需进贡 ${outcome.tributeCount} 张` : '平局免进贡'}
            </span>
          </div>
        </div>

        {outcome.mustPlayTargetLevelTriggered ? (
          <p className="tribute-prompt">
            触发必打目标级牌规则：下局须先守过当前目标级牌方可夺冠。
          </p>
        ) : null}

        <ul className="modal-list">
          {outcome.finishOrder.map((seat, idx) => (
            <li key={seat}>
              {`${formatFinishRank(idx + 1, playerCount)}：${formatSeatName(seat, 0)}`}
            </li>
          ))}
          {outcome.loserSeats.length > 0 ? (
            <li>
              {`未出完：${outcome.loserSeats.map((seat) => formatSeatName(seat, 0)).join('、')}`}
            </li>
          ) : null}
        </ul>

        <div className="modal-footer">
          <button
            type="button"
            className="btn-action btn-action-primary"
            data-testid="btn-next-round"
            onClick={onNextRound}
          >
            开始下一局
          </button>
        </div>
      </div>
    </div>
  );
}
