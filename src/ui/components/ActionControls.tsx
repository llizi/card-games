import type { ReactElement } from 'react';
import type { HandSortMode } from '../../engine';

export interface ActionControlsProps {
  readonly sortBy: HandSortMode;
  readonly canPlay: boolean;
  readonly canPass: boolean;
  readonly canHint: boolean;
  readonly canClear: boolean;
  readonly canSort: boolean;
  readonly canAskCount: boolean;
  readonly onPlay: () => void;
  readonly onPass: () => void;
  readonly onHint: () => void;
  readonly onClear: () => void;
  readonly onToggleSort: () => void;
  readonly onAskCount: () => void;
}

export function ActionControls({
  sortBy,
  canPlay,
  canPass,
  canHint,
  canClear,
  canSort,
  canAskCount,
  onPlay,
  onPass,
  onHint,
  onClear,
  onToggleSort,
  onAskCount,
}: ActionControlsProps): ReactElement {
  return (
    <div className="action-controls">
      <button
        type="button"
        className="btn-action btn-action-primary"
        data-testid="btn-play"
        disabled={!canPlay}
        onClick={onPlay}
      >
        出牌
      </button>
      <button
        type="button"
        className="btn-action btn-action-danger"
        data-testid="btn-pass"
        disabled={!canPass}
        onClick={onPass}
      >
        不出
      </button>
      <button
        type="button"
        className="btn-action"
        data-testid="btn-hint"
        disabled={!canHint}
        onClick={onHint}
      >
        提示
      </button>
      <button
        type="button"
        className="btn-action"
        data-testid="btn-clear"
        disabled={!canClear}
        onClick={onClear}
      >
        重选
      </button>
      <button
        type="button"
        className="btn-action"
        data-testid="btn-sort"
        disabled={!canSort}
        onClick={onToggleSort}
      >
        {sortBy === 'rank' ? '理牌·按花色' : '理牌·按点数'}
      </button>
      <button
        type="button"
        className="btn-action"
        data-testid="btn-ask-count"
        disabled={!canAskCount}
        onClick={onAskCount}
      >
        问牌
      </button>
    </div>
  );
}
