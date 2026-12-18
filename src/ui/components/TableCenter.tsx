import type { ReactElement } from 'react';
import type { PlayerView, WildSubstitution } from '../../engine';
import {
  formatCountReportSummary,
  formatEvaluatedPlay,
  formatSeatName,
  formatWildSubstitutions,
} from '../utils/formatters';
import { PlayingCard } from './PlayingCard';

export interface TableCenterProps {
  readonly view: PlayerView;
}

export function TableCenter({ view }: TableCenterProps): ReactElement {
  let badgeText: string;
  if (view.phase === 'tribute') {
    badgeText = '进贡阶段';
  } else if (view.phase === 'return_tribute') {
    badgeText = '还贡阶段';
  } else if (view.phase === 'round_over') {
    badgeText = '本局已结束';
  } else if (view.phase === 'match_over') {
    badgeText = '整场比赛结束';
  } else if (view.trick !== null) {
    badgeText = `${formatEvaluatedPlay(view.trick.currentWinningPlay)} · ${formatSeatName(view.trick.currentWinningSeat, view.viewerSeat)}领先`;
  } else {
    badgeText = `新一墩 · ${formatSeatName(view.currentTurnSeat, view.viewerSeat)}领出`;
  }

  const winningPlay = view.phase === 'playing' && view.trick !== null ? view.trick.currentWinningPlay : null;
  const subMap = new Map<string, WildSubstitution>();
  if (winningPlay !== null) {
    for (const sub of winningPlay.substitutions) {
      subMap.set(sub.cardId, sub);
    }
  }
  const substitutionLabels = winningPlay !== null ? formatWildSubstitutions(winningPlay) : [];
  const reportSummary = formatCountReportSummary(view.lastCardCountReports, view.viewerSeat);

  return (
    <section className="table-center" data-testid="table-center">
      <div className="trick-pattern-badge" data-testid="trick-pattern-badge">
        {badgeText}
      </div>

      {winningPlay !== null ? (
        <>
          <div className="center-cards-row">
            {winningPlay.cards.map((card) => (
              <PlayingCard
                key={card.id}
                card={card}
                trumpRank={view.trumpRank}
                size="center"
                substitution={subMap.get(card.id)}
              />
            ))}
          </div>
          {substitutionLabels.length > 0 ? (
            <div className="wild-sub-strip">
              {substitutionLabels.map((label, index) => (
                <span key={`${label}-${index}`} className="wild-sub-chip">
                  {label}
                </span>
              ))}
            </div>
          ) : null}
        </>
      ) : (
        <div className="center-empty-note">
          {view.phase === 'playing'
            ? `已完结 ${view.completedTrickCount} 墩 · 等待领出`
            : '请按提示完成当前阶段'}
        </div>
      )}

      {reportSummary.length > 0 ? (
        <div className="count-report-banner" role="status">
          问牌结果：{reportSummary}
        </div>
      ) : null}
    </section>
  );
}
