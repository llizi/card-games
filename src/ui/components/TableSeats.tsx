import type { ReactElement } from 'react';
import type { RegularRank, SeatPublicInfo, WildSubstitution } from '../../engine';
import {
  formatSeatName,
  formatSeatStatus,
  formatTeamName,
  formatVisibleCardCount,
} from '../utils/formatters';
import { PlayingCard } from './PlayingCard';

export interface TableSeatsProps {
  readonly seats: readonly SeatPublicInfo[];
  readonly playerCount: 4 | 6;
  readonly trumpRank: RegularRank;
}

export interface SelfSeatBarProps {
  readonly seat: SeatPublicInfo;
  readonly playerCount: 4 | 6;
  readonly trumpRank: RegularRank;
}

function SeatPlaySlot({
  seat,
  trumpRank,
}: {
  readonly seat: SeatPublicInfo;
  readonly trumpRank: RegularRank;
}): ReactElement {
  const lastAction = seat.lastActionInTrick;

  if (lastAction?.kind === 'play') {
    const subMap = new Map<string, WildSubstitution>();
    for (const sub of lastAction.play.substitutions) {
      subMap.set(sub.cardId, sub);
    }
    return (
      <div className="seat-play" data-testid={`seat-${seat.seat}-play`}>
        {lastAction.play.cards.map((card) => (
          <PlayingCard
            key={card.id}
            card={card}
            trumpRank={trumpRank}
            size="mini"
            substitution={subMap.get(card.id)}
          />
        ))}
      </div>
    );
  }

  if (lastAction?.kind === 'pass' || seat.hasPassedCurrentTrick) {
    return (
      <div className="seat-play" data-testid={`seat-${seat.seat}-play`}>
        <span className="pass-tag">不出</span>
      </div>
    );
  }

  return <div className="seat-play" data-testid={`seat-${seat.seat}-play`} />;
}

export function TableSeats({
  seats,
  playerCount,
  trumpRank,
}: TableSeatsProps): ReactElement {
  const opponentSeats = seats.filter((seat) => seat.seat !== 0);

  return (
    <>
      {opponentSeats.map((seat) => (
        <article
          key={seat.seat}
          className={`seat-card seat-slot-${seat.seat}`}
          data-testid={`seat-${seat.seat}`}
          data-active={seat.isCurrentTurn ? 'true' : 'false'}
        >
          <div className="seat-header">
            <span className="seat-identity">
              <span>{formatSeatName(seat.seat, 0)}</span>
              <span className={`team-pill team-${seat.team}`}>
                {formatTeamName(seat.team)}
              </span>
            </span>
            <span
              className="seat-status"
              data-testid={`seat-${seat.seat}-status`}
              data-turn={seat.isCurrentTurn ? 'true' : 'false'}
              data-finished={seat.isFinished ? 'true' : 'false'}
            >
              {formatSeatStatus(seat, playerCount)}
            </span>
          </div>
          <div className="seat-meta">
            <span className="seat-count" data-testid={`seat-${seat.seat}-count`}>
              {formatVisibleCardCount(seat.visibleCardCount)}
            </span>
          </div>
          <SeatPlaySlot seat={seat} trumpRank={trumpRank} />
        </article>
      ))}
    </>
  );
}

export function SelfSeatBar({
  seat,
  playerCount,
  trumpRank,
}: SelfSeatBarProps): ReactElement {
  return (
    <div
      className="seat-self-bar"
      data-testid="seat-0"
      data-active={seat.isCurrentTurn ? 'true' : 'false'}
    >
      <div className="seat-self-left">
        <span className="seat-identity">
          <span>{formatSeatName(seat.seat, 0)}</span>
          <span className={`team-pill team-${seat.team}`}>{formatTeamName(seat.team)}</span>
        </span>
        <span className="seat-count" data-testid="seat-0-count">
          {formatVisibleCardCount(seat.visibleCardCount)}
        </span>
        <span
          className="seat-status"
          data-testid="seat-0-status"
          data-turn={seat.isCurrentTurn ? 'true' : 'false'}
          data-finished={seat.isFinished ? 'true' : 'false'}
        >
          {formatSeatStatus(seat, playerCount)}
        </span>
      </div>
      <SeatPlaySlot seat={seat} trumpRank={trumpRank} />
    </div>
  );
}
