import { useEffect, type ReactElement } from 'react';
import type { Card, EvaluatedPlay, HandSortMode, PlayerView } from '../../engine';
import { ActionControls } from '../components/ActionControls';
import { HandArea } from '../components/HandArea';
import { MatchOverModal } from '../components/MatchOverModal';
import { RoundSummaryModal } from '../components/RoundSummaryModal';
import { RulesModal } from '../components/RulesModal';
import { ScoreHeader } from '../components/ScoreHeader';
import { TableCenter } from '../components/TableCenter';
import { SelfSeatBar, TableSeats } from '../components/TableSeats';
import { TributePanel } from '../components/TributePanel';
import type { SelectionPreview } from '../utils/formatters';
import { resolveKeyboardShortcut } from '../utils/shortcuts';
import type { GameSpeed } from '../utils/storage';

export interface GameScreenProps {
  readonly view: PlayerView;
  readonly sortedHand: readonly Card[];
  readonly sortBy: HandSortMode;
  readonly selectedCardIds: readonly string[];
  readonly selectionPreview: SelectionPreview;
  readonly hintPlays: readonly EvaluatedPlay[];
  readonly actionError: string | null;
  readonly speed: GameSpeed;
  readonly isRulesOpen: boolean;
  readonly onChangeSpeed: (speed: GameSpeed) => void;
  readonly onOpenRules: () => void;
  readonly onCloseRules: () => void;
  readonly onRestartMatch: () => void;
  readonly onBackLobby: () => void;
  readonly onStartNextRound: () => void;
  readonly onToggleCard: (cardId: string) => void;
  readonly onClearSelection: () => void;
  readonly onToggleSort: () => void;
  readonly onApplyHint: () => void;
  readonly onPlaySelected: () => void;
  readonly onPassTurn: () => void;
  readonly onSubmitTribute: () => void;
  readonly onSubmitReturnTribute: () => void;
  readonly onAskCardCount: () => void;
}

export function GameScreen({
  view,
  sortedHand,
  sortBy,
  selectedCardIds,
  selectionPreview,
  hintPlays,
  actionError,
  speed,
  isRulesOpen,
  onChangeSpeed,
  onOpenRules,
  onCloseRules,
  onRestartMatch,
  onBackLobby,
  onStartNextRound,
  onToggleCard,
  onClearSelection,
  onToggleSort,
  onApplyHint,
  onPlaySelected,
  onPassTurn,
  onSubmitTribute,
  onSubmitReturnTribute,
  onAskCardCount,
}: GameScreenProps): ReactElement {
  const isPlaying = view.phase === 'playing';
  const isHumanTurn = isPlaying && view.currentTurnSeat === 0;
  const canPlay = isHumanTurn && selectionPreview.canSubmit;
  const canPass = isHumanTurn && view.trick !== null;
  const canHint = isHumanTurn && hintPlays.length > 0;

  const isSeat0Tribute = view.phase === 'tribute' && view.tribute.myRequirement !== null;
  const isSeat0Return = view.phase === 'return_tribute' && view.tribute.myPendingReturn !== null;
  const canSubmitTribute =
    isSeat0Tribute && selectionPreview.status === 'tribute_valid' && selectionPreview.canSubmit;
  const canSubmitReturnTribute =
    isSeat0Return && selectionPreview.status === 'tribute_valid' && selectionPreview.canSubmit;

  const canClear =
    selectedCardIds.length > 0 && (isPlaying || isSeat0Tribute || isSeat0Return);
  const canSort =
    sortedHand.length > 1 &&
    (isPlaying || view.phase === 'tribute' || view.phase === 'return_tribute');
  const canAskCount = isPlaying;

  const tributeEligibleIds: readonly string[] =
    view.phase === 'tribute' && view.tribute.myRequirement !== null
      ? view.tribute.myRequirement.eligibleCardIds
      : [];

  const seatZero = view.seats.find((seat) => seat.seat === 0);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      const targetElement = event.target instanceof HTMLElement ? event.target : null;
      const action = resolveKeyboardShortcut(
        {
          key: event.key,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
          repeat: event.repeat,
          targetTagName: targetElement?.tagName ?? null,
          targetIsContentEditable: targetElement?.isContentEditable ?? false,
        },
        {
          phase: view.phase,
          isRulesOpen,
          canPlay,
          canPass,
          canHint,
          canClear,
          canSort,
          canSubmitTribute,
          canSubmitReturnTribute,
        },
      );

      if (action === null) {
        return;
      }

      event.preventDefault();
      switch (action) {
        case 'close_rules':
          onCloseRules();
          break;
        case 'clear':
          onClearSelection();
          break;
        case 'play':
          onPlaySelected();
          break;
        case 'pass':
          onPassTurn();
          break;
        case 'hint':
          onApplyHint();
          break;
        case 'sort':
          onToggleSort();
          break;
        case 'submit_tribute':
          onSubmitTribute();
          break;
        case 'submit_return_tribute':
          onSubmitReturnTribute();
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    view.phase,
    isRulesOpen,
    canPlay,
    canPass,
    canHint,
    canClear,
    canSort,
    canSubmitTribute,
    canSubmitReturnTribute,
    onCloseRules,
    onClearSelection,
    onPlaySelected,
    onPassTurn,
    onApplyHint,
    onToggleSort,
    onSubmitTribute,
    onSubmitReturnTribute,
  ]);

  return (
    <main className="game-screen" data-testid="game-screen" data-mode={view.config.mode}>
      <ScoreHeader
        view={view}
        speed={speed}
        onChangeSpeed={onChangeSpeed}
        onOpenRules={onOpenRules}
        onRestartMatch={onRestartMatch}
        onBackLobby={onBackLobby}
      />

      <section className="table-arena" data-mode={view.config.mode} aria-label="牌桌区域">
        <TableSeats
          seats={view.seats}
          playerCount={view.config.playerCount}
          trumpRank={view.trumpRank}
        />
        <TableCenter view={view} />
      </section>

      {view.phase === 'tribute' || view.phase === 'return_tribute' ? (
        <TributePanel
          view={view}
          canSubmitTribute={canSubmitTribute}
          canSubmitReturnTribute={canSubmitReturnTribute}
          onSubmitTribute={onSubmitTribute}
          onSubmitReturnTribute={onSubmitReturnTribute}
        />
      ) : null}

      <section className="player-dock" aria-label="玩家操作区">
        {seatZero !== undefined ? (
          <SelfSeatBar
            seat={seatZero}
            playerCount={view.config.playerCount}
            trumpRank={view.trumpRank}
          />
        ) : null}

        <div className="feedback-row">
          <div
            className="selection-preview"
            data-testid="selection-preview"
            data-status={selectionPreview.status}
            role="status"
          >
            {selectionPreview.text}
          </div>
          {actionError !== null ? (
            <div className="action-error" data-testid="action-error" role="alert">
              {actionError}
            </div>
          ) : null}
        </div>

        <ActionControls
          sortBy={sortBy}
          canPlay={canPlay}
          canPass={canPass}
          canHint={canHint}
          canClear={canClear}
          canSort={canSort}
          canAskCount={canAskCount}
          onPlay={onPlaySelected}
          onPass={onPassTurn}
          onHint={onApplyHint}
          onClear={onClearSelection}
          onToggleSort={onToggleSort}
          onAskCount={onAskCardCount}
        />

        <HandArea
          cards={sortedHand}
          trumpRank={view.trumpRank}
          selectedCardIds={selectedCardIds}
          tributeEligibleIds={tributeEligibleIds}
          onToggleCard={onToggleCard}
        />
      </section>

      {view.phase === 'round_over' ? (
        <RoundSummaryModal view={view} onNextRound={onStartNextRound} />
      ) : null}

      {view.phase === 'match_over' ? (
        <MatchOverModal
          view={view}
          onPlayAgain={onRestartMatch}
          onReturnLobby={onBackLobby}
        />
      ) : null}

      {isRulesOpen ? <RulesModal view={view} onClose={onCloseRules} /> : null}
    </main>
  );
}
