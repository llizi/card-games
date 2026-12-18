import type { ReactElement } from 'react';
import type { PlayerView } from '../../engine';
import { formatRank, formatTeamName } from '../utils/formatters';
import { GAME_SPEED_OPTIONS, parseSpeed, type GameSpeed } from '../utils/storage';

export interface ScoreHeaderProps {
  readonly view: PlayerView;
  readonly speed: GameSpeed;
  readonly onChangeSpeed: (speed: GameSpeed) => void;
  readonly onOpenRules: () => void;
  readonly onRestartMatch: () => void;
  readonly onBackLobby: () => void;
}

export function ScoreHeader({
  view,
  speed,
  onChangeSpeed,
  onOpenRules,
  onRestartMatch,
  onBackLobby,
}: ScoreHeaderProps): ReactElement {
  return (
    <header className="score-header" data-testid="score-header">
      <div className="score-stats">
        <span className="header-badge team-0" data-testid="team-0-level">
          {`我方 ${formatRank(view.teamLevels[0])}`}
        </span>
        <span className="header-badge team-1" data-testid="team-1-level">
          {`对方 ${formatRank(view.teamLevels[1])}`}
        </span>
        <span className="header-badge trump" data-testid="current-trump">
          {`将牌 ${formatRank(view.trumpRank)}`}
        </span>
        <span className="header-badge dealer" data-testid="dealer-team">
          {`庄家 ${formatTeamName(view.dealerTeam)}`}
        </span>
        <span className="header-badge round" data-testid="round-number">
          {`第 ${view.roundNumber} 局`}
        </span>
      </div>

      <div className="header-actions">
        <label className="header-speed-wrap">
          <span>速度</span>
          <select
            className="header-select"
            data-testid="select-speed"
            aria-label="出牌速度"
            value={speed}
            onChange={(event) => {
              const parsed = parseSpeed(event.currentTarget.value);
              if (parsed !== null) {
                onChangeSpeed(parsed);
              }
            }}
          >
            {GAME_SPEED_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className="btn-header"
          data-testid="btn-rules"
          onClick={onOpenRules}
        >
          规则
        </button>
        <button
          type="button"
          className="btn-header"
          data-testid="btn-restart-match"
          onClick={onRestartMatch}
        >
          重开
        </button>
        <button
          type="button"
          className="btn-header"
          data-testid="btn-back-lobby"
          onClick={onBackLobby}
        >
          返回大厅
        </button>
      </div>
    </header>
  );
}
