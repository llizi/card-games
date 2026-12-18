import type { ReactElement } from 'react';
import type { MatchOverPlayerView } from '../../engine';
import {
  formatFinishRank,
  formatRank,
  formatSeatName,
  formatTeamName,
} from '../utils/formatters';

export interface MatchOverModalProps {
  readonly view: MatchOverPlayerView;
  readonly onPlayAgain: () => void;
  readonly onReturnLobby: () => void;
}

export function MatchOverModal({
  view,
  onPlayAgain,
  onReturnLobby,
}: MatchOverModalProps): ReactElement {
  const outcome = view.lastRoundOutcome;
  const playerCount = view.config.playerCount;
  const bannerClass = view.winnerTeam === 1 ? 'modal-banner team-1' : 'modal-banner';

  return (
    <div className="modal-backdrop">
      <div
        className="modal-card"
        data-testid="match-over-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="match-over-title"
      >
        <h2 id="match-over-title" className="modal-title">
          整场对局结束
        </h2>

        <div className={bannerClass}>{`${formatTeamName(view.winnerTeam)}赢得整场胜利！`}</div>

        <div className="modal-kv-list">
          <div className="modal-kv-item">
            <span className="modal-kv-label">玩法模式</span>
            <span className="modal-kv-value">{view.config.displayName}</span>
          </div>
          <div className="modal-kv-item">
            <span className="modal-kv-label">总计局数</span>
            <span className="modal-kv-value">{`共 ${view.roundNumber} 局`}</span>
          </div>
          <div className="modal-kv-item">
            <span className="modal-kv-label">我方最终级数</span>
            <span className="modal-kv-value">{formatRank(outcome.teamLevelsAfter[0])}</span>
          </div>
          <div className="modal-kv-item">
            <span className="modal-kv-label">对方最终级数</span>
            <span className="modal-kv-value">{formatRank(outcome.teamLevelsAfter[1])}</span>
          </div>
        </div>

        <ul className="modal-list">
          {outcome.finishOrder.map((seat, idx) => (
            <li key={seat}>
              {`${formatFinishRank(idx + 1, playerCount)}：${formatSeatName(seat, 0)}`}
            </li>
          ))}
        </ul>

        <div className="modal-footer">
          <button
            type="button"
            className="btn-action"
            data-testid="btn-return-lobby"
            onClick={onReturnLobby}
          >
            返回大厅
          </button>
          <button
            type="button"
            className="btn-action btn-action-primary"
            data-testid="btn-play-again"
            onClick={onPlayAgain}
          >
            再来一局
          </button>
        </div>
      </div>
    </div>
  );
}
