import type { ReactElement } from 'react';
import { useGameController } from './ui/hooks/useGameController';
import { GameScreen } from './ui/screens/GameScreen';
import { LobbyScreen } from './ui/screens/LobbyScreen';

export function App(): ReactElement {
  const controller = useGameController();

  if (controller.playerView === null || controller.selectionPreview === null) {
    return (
      <LobbyScreen
        settings={controller.lobbySettings}
        activePreset={controller.activePreset}
        onSelectMode={controller.selectMode}
        onApplyPreset={controller.applyPreset}
        onTargetLevelChange={controller.setTargetLevel}
        onUpgradeModeChange={controller.setUpgradeMode}
        onWildcardRankModeChange={controller.setWildcardRankMode}
        onFlushTieBreakModeChange={controller.setFlushTieBreakMode}
        onJiefengModeChange={controller.setJiefengMode}
        onTributeLeadModeChange={controller.setTributeLeadMode}
        onCardCountVisibilityChange={controller.setCardCountVisibility}
        onDifficultyChange={controller.setDifficulty}
        onSpeedChange={controller.setSpeed}
        onSeedInputChange={controller.setSeedInput}
        onStartGame={controller.startGame}
      />
    );
  }

  return (
    <GameScreen
      view={controller.playerView}
      sortedHand={controller.sortedHand}
      sortBy={controller.sortBy}
      selectedCardIds={controller.selectedCardIds}
      selectionPreview={controller.selectionPreview}
      hintPlays={controller.hintPlays}
      actionError={controller.actionError}
      speed={controller.lobbySettings.speed}
      isRulesOpen={controller.isRulesOpen}
      onChangeSpeed={controller.setSpeed}
      onOpenRules={controller.openRules}
      onCloseRules={controller.closeRules}
      onRestartMatch={controller.restartMatch}
      onBackLobby={controller.backToLobby}
      onStartNextRound={controller.startNextRound}
      onToggleCard={controller.toggleCard}
      onClearSelection={controller.clearSelection}
      onToggleSort={controller.toggleSort}
      onApplyHint={controller.applyHint}
      onPlaySelected={controller.playSelected}
      onPassTurn={controller.passTurn}
      onSubmitTribute={controller.submitTribute}
      onSubmitReturnTribute={controller.submitReturnTribute}
      onAskCardCount={controller.askCardCount}
    />
  );
}
