import type { ReactElement } from 'react';
import type { Card, RegularRank, WildSubstitution } from '../../engine';
import {
  SUIT_SYMBOLS,
  formatCardRankAttr,
  formatCardSuitAttr,
  formatRank,
  formatWildSubstitutionTarget,
} from '../utils/formatters';

export interface PlayingCardProps {
  readonly card: Card;
  readonly trumpRank: RegularRank;
  readonly size: 'hand' | 'center' | 'mini';
  readonly interactive?: boolean;
  readonly selected?: boolean;
  readonly tributeEligible?: boolean;
  readonly testId?: string;
  readonly substitution?: WildSubstitution;
  readonly onToggle?: (cardId: string) => void;
}

function JokerEmblem({ isBig }: { readonly isBig: boolean }): ReactElement {
  if (isBig) {
    return (
      <svg
        className="card-joker-emblem"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M3 17L5.5 7.5L9.5 11.5L12 5L14.5 11.5L18.5 7.5L21 17H3Z"
          fill="#d97706"
          stroke="#b91c1c"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <rect x="4" y="18.5" width="16" height="2.2" rx="1.1" fill="#b91c1c" />
      </svg>
    );
  }

  return (
    <svg
      className="card-joker-emblem"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M12 3.5L19.5 12L12 20.5L4.5 12L12 3.5Z"
        fill="#c7d2fe"
        stroke="#312e81"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="2.6" fill="#4338ca" />
    </svg>
  );
}

export function PlayingCard({
  card,
  trumpRank,
  size,
  interactive = false,
  selected = false,
  tributeEligible = false,
  testId,
  substitution,
  onToggle,
}: PlayingCardProps): ReactElement {
  const rankAttr = formatCardRankAttr(card);
  const suitAttr = formatCardSuitAttr(card);
  const isJoker = card.kind === 'joker';
  const isBigJoker = isJoker && card.joker === 'big';
  const isSmallJoker = isJoker && card.joker === 'small';
  const isTrump = card.kind === 'regular' && card.rank === trumpRank;
  const isRedSuit = card.kind === 'regular' && (card.suit === 'hearts' || card.suit === 'diamonds');

  const classNames = [
    'playing-card',
    `size-${size}`,
    interactive ? 'is-interactive' : '',
    isBigJoker ? 'is-big-joker' : '',
    isSmallJoker ? 'is-small-joker' : '',
    !isJoker ? (isRedSuit ? 'suit-red' : 'suit-black') : '',
    isTrump ? 'is-trump' : '',
  ]
    .filter((name) => name.length > 0)
    .join(' ');

  const subText =
    substitution !== undefined ? `替${formatWildSubstitutionTarget(substitution)}` : null;

  const content =
    card.kind === 'joker' ? (
      <>
        <span className="card-top-row">
          <span className="card-joker-label">{isBigJoker ? '大怪' : '小怪'}</span>
        </span>
        <span className="card-center-glyph">
          <JokerEmblem isBig={isBigJoker} />
        </span>
        <span className="card-bottom-row">
          <span>{isBigJoker ? '王' : '怪'}</span>
        </span>
        {subText !== null ? <span className="card-sub-badge">{subText}</span> : null}
      </>
    ) : (
      <>
        <span className="card-top-row">
          <span className="card-corner-rank">{formatRank(card.rank)}</span>
          {isTrump ? <span className="card-trump-badge">将</span> : null}
        </span>
        <span className="card-center-glyph">{SUIT_SYMBOLS[card.suit]}</span>
        <span className="card-bottom-row">
          <span>{SUIT_SYMBOLS[card.suit]}</span>
          <span>{formatRank(card.rank)}</span>
        </span>
        {subText !== null ? <span className="card-sub-badge">{subText}</span> : null}
      </>
    );

  if (interactive) {
    return (
      <button
        type="button"
        className={classNames}
        data-testid={testId}
        data-selected={selected ? 'true' : 'false'}
        data-rank={rankAttr}
        data-suit={suitAttr}
        data-tribute-eligible={tributeEligible ? 'true' : undefined}
        aria-pressed={selected}
        onClick={() => {
          if (onToggle !== undefined) {
            onToggle(card.id);
          }
        }}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className={classNames}
      data-rank={rankAttr}
      data-suit={suitAttr}
    >
      {content}
    </div>
  );
}
