import type { ReactElement } from 'react';
import type { Card, RegularRank } from '../../engine';
import { PlayingCard } from './PlayingCard';

export interface HandAreaProps {
  readonly cards: readonly Card[];
  readonly trumpRank: RegularRank;
  readonly selectedCardIds: readonly string[];
  readonly tributeEligibleIds: readonly string[];
  readonly onToggleCard: (cardId: string) => void;
}

export function HandArea({
  cards,
  trumpRank,
  selectedCardIds,
  tributeEligibleIds,
  onToggleCard,
}: HandAreaProps): ReactElement {
  const selectedSet = new Set(selectedCardIds);
  const eligibleSet = new Set(tributeEligibleIds);

  return (
    <div className="human-hand" data-testid="human-hand">
      {cards.length === 0 ? (
        <div className="hand-empty-note">手牌已出完，等待本局结束</div>
      ) : (
        cards.map((card) => (
          <PlayingCard
            key={card.id}
            card={card}
            trumpRank={trumpRank}
            size="hand"
            interactive={true}
            selected={selectedSet.has(card.id)}
            tributeEligible={eligibleSet.has(card.id)}
            testId={`card-${card.id}`}
            onToggle={onToggleCard}
          />
        ))
      )}
    </div>
  );
}
