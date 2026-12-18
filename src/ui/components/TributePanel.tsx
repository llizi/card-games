import type { ReactElement } from 'react';
import type { ReturnTributePlayerView, TributePlayerView } from '../../engine';
import { formatCardShort, formatSeatName } from '../utils/formatters';

export interface TributePanelProps {
  readonly view: TributePlayerView | ReturnTributePlayerView;
  readonly canSubmitTribute: boolean;
  readonly canSubmitReturnTribute: boolean;
  readonly onSubmitTribute: () => void;
  readonly onSubmitReturnTribute: () => void;
}

export function TributePanel({
  view,
  canSubmitTribute,
  canSubmitReturnTribute,
  onSubmitTribute,
  onSubmitReturnTribute,
}: TributePanelProps): ReactElement {
  if (view.phase === 'tribute') {
    const tribute = view.tribute;
    const ruleText = view.config.tributeExcludesJokers
      ? '中怪路子规则：贡将不贡怪（大小怪免贡）'
      : '大怪路子规则：进贡手牌最大牌（含大小怪）';

    return (
      <section className="tribute-panel" data-testid="tribute-panel" aria-live="polite">
        <div className="tribute-header">
          <div className="tribute-title-wrap">
            <span className="tribute-stage-badge">进贡阶段</span>
            <span className="tribute-rule-note">{ruleText}</span>
          </div>
          {tribute.myRequirement !== null ? (
            <div className="tribute-actions">
              <button
                type="button"
                className="btn-action btn-action-primary"
                data-testid="btn-submit-tribute"
                disabled={!canSubmitTribute}
                onClick={onSubmitTribute}
              >
                确认进贡
              </button>
            </div>
          ) : null}
        </div>

        <p className="tribute-prompt">
          {tribute.myRequirement !== null
            ? '请在下方高亮手牌中点选 1 张符合规则的进贡牌，然后点击“确认进贡”。'
            : `等待进贡：${tribute.pendingGiverSeats.map((seat) => formatSeatName(seat, 0)).join('、')}`}
        </p>

        {tribute.submitted.length > 0 ? (
          <div className="tribute-records">
            {tribute.submitted.map((record) => (
              <span key={`${record.giverSeat}-${record.card.id}`} className="tribute-chip">
                {`${formatSeatName(record.giverSeat, 0)} 进贡 ${formatCardShort(record.card)}`}
              </span>
            ))}
          </div>
        ) : null}
      </section>
    );
  }

  const returning = view.tribute;
  const myPendingReturn = returning.myPendingReturn;

  return (
    <section className="tribute-panel" data-testid="tribute-panel" aria-live="polite">
      <div className="tribute-header">
        <div className="tribute-title-wrap">
          <span className="tribute-stage-badge">还贡阶段</span>
          <span className="tribute-rule-note">受贡方可从手牌任选 1 张牌还贡</span>
        </div>
        {myPendingReturn !== null ? (
          <div className="tribute-actions">
            <button
              type="button"
              className="btn-action btn-action-primary"
              data-testid="btn-submit-return-tribute"
              disabled={!canSubmitReturnTribute}
              onClick={onSubmitReturnTribute}
            >
              确认还贡
            </button>
          </div>
        ) : null}
      </div>

      <p className="tribute-prompt">
        {myPendingReturn !== null
          ? `你收到 ${formatSeatName(myPendingReturn.giverSeat, 0)} 进贡的 ${formatCardShort(myPendingReturn.tributeCard)}，请从下方手牌任选 1 张后点击“确认还贡”。`
          : `等待还贡：${returning.pendingReturns.map((entry) => formatSeatName(entry.recipientSeat, 0)).join('、')}`}
      </p>

      {returning.completedSwaps.length > 0 ? (
        <div className="tribute-records">
          {returning.completedSwaps.map((swap) => (
            <span
              key={`${swap.giverSeat}-${swap.recipientSeat}-${swap.tributeCard.id}`}
              className="tribute-chip"
            >
              {`${formatSeatName(swap.recipientSeat, 0)} 还给 ${formatSeatName(swap.giverSeat, 0)}：${swap.returnCard !== null ? formatCardShort(swap.returnCard) : '已还贡（暗牌）'}`}
            </span>
          ))}
        </div>
      ) : null}
    </section>
  );
}
