import type { ReactElement } from 'react';
import type {
  AiDifficulty,
  CardCountVisibility,
  FlushTieBreakMode,
  GuailuziMode,
  JiefengMode,
  RulePresetId,
  TargetLevel,
  TributeLeadMode,
  UpgradeMode,
  WildcardRankMode,
} from '../../engine';
import {
  GAME_SPEED_OPTIONS,
  parseCardCountVisibility,
  parseDifficulty,
  parseFlushTieBreakMode,
  parseJiefengMode,
  parseSpeed,
  parseTargetLevel,
  parseTributeLeadMode,
  parseUpgradeMode,
  parseWildcardRankMode,
  targetLevelToValue,
  type GameSpeed,
  type LobbySettings,
} from '../utils/storage';

export interface LobbyScreenProps {
  readonly settings: LobbySettings;
  readonly activePreset: RulePresetId | null;
  readonly onSelectMode: (mode: GuailuziMode) => void;
  readonly onApplyPreset: (preset: RulePresetId) => void;
  readonly onTargetLevelChange: (value: TargetLevel) => void;
  readonly onUpgradeModeChange: (value: UpgradeMode) => void;
  readonly onWildcardRankModeChange: (value: WildcardRankMode) => void;
  readonly onFlushTieBreakModeChange: (value: FlushTieBreakMode) => void;
  readonly onJiefengModeChange: (value: JiefengMode) => void;
  readonly onTributeLeadModeChange: (value: TributeLeadMode) => void;
  readonly onCardCountVisibilityChange: (value: CardCountVisibility) => void;
  readonly onDifficultyChange: (value: AiDifficulty) => void;
  readonly onSpeedChange: (value: GameSpeed) => void;
  readonly onSeedInputChange: (value: string) => void;
  readonly onStartGame: () => void;
}

export function LobbyScreen({
  settings,
  activePreset,
  onSelectMode,
  onApplyPreset,
  onTargetLevelChange,
  onUpgradeModeChange,
  onWildcardRankModeChange,
  onFlushTieBreakModeChange,
  onJiefengModeChange,
  onTributeLeadModeChange,
  onCardCountVisibilityChange,
  onDifficultyChange,
  onSpeedChange,
  onSeedInputChange,
  onStartGame,
}: LobbyScreenProps): ReactElement {
  return (
    <main className="lobby-screen" data-testid="lobby-screen">
      <header className="lobby-hero">
        <span className="lobby-emblem">上海经典升级牌局 · 本地离线即玩</span>
        <h1 className="lobby-title">大怪路子 / 中怪路子</h1>
        <p className="lobby-subtitle">
          1/2/3/5 路严规 · 非对称大小怪百搭 · 团队配合战术 AI
        </p>
      </header>

      <section className="lobby-panel" aria-label="玩法模式选择">
        <h2 className="section-heading">选择玩法模式</h2>
        <div className="mode-grid">
          <button
            type="button"
            className="mode-card"
            data-testid="mode-daguai"
            aria-pressed={settings.mode === 'daguai'}
            data-active={settings.mode === 'daguai' ? 'true' : 'false'}
            onClick={() => {
              onSelectMode('daguai');
            }}
          >
            <span className="mode-card-header">
              <span className="mode-card-title">大怪路子</span>
              <span className="mode-card-tag">6人 3v3 · 3副牌</span>
            </span>
            <span className="mode-card-desc">
              162 张牌每人 27 张无底牌 · 3 张大怪 + 3 张小怪 · 进贡含大小怪
            </span>
          </button>

          <button
            type="button"
            className="mode-card"
            data-testid="mode-zhongguai"
            aria-pressed={settings.mode === 'zhongguai'}
            data-active={settings.mode === 'zhongguai' ? 'true' : 'false'}
            onClick={() => {
              onSelectMode('zhongguai');
            }}
          >
            <span className="mode-card-header">
              <span className="mode-card-title">中怪路子</span>
              <span className="mode-card-tag">4人 2v2 · 2副牌</span>
            </span>
            <span className="mode-card-desc">
              108 张牌每人 27 张无底牌 · 2 张大怪 + 2 张小怪 · 贡将不贡怪
            </span>
          </button>
        </div>
      </section>

      <section className="lobby-panel" aria-label="规则与对局设置">
        <div className="section-heading">
          <span>规则预设与上海地方选项</span>
          <div className="preset-row">
            <button
              type="button"
              className="preset-btn"
              data-testid="preset-traditional"
              aria-pressed={activePreset === 'traditional'}
              data-active={activePreset === 'traditional' ? 'true' : 'false'}
              onClick={() => {
                onApplyPreset('traditional');
              }}
            >
              上海传统规则
            </button>
            <button
              type="button"
              className="preset-btn"
              data-testid="preset-shanghai-tv"
              aria-pressed={activePreset === 'shanghai_tv'}
              data-active={activePreset === 'shanghai_tv' ? 'true' : 'false'}
              onClick={() => {
                onApplyPreset('shanghai_tv');
              }}
            >
              上海电视赛规则
            </button>
          </div>
        </div>

        <div className="settings-grid">
          <label className="field-group">
            <span className="field-label">目标级数</span>
            <select
              className="field-control"
              data-testid="select-target-level"
              value={targetLevelToValue(settings.targetLevel)}
              onChange={(event) => {
                const parsed = parseTargetLevel(event.currentTarget.value);
                if (parsed !== null) {
                  onTargetLevelChange(parsed);
                }
              }}
            >
              <option value="14">打到 A（2→A · 必打A）</option>
              <option value="5">2→5 快速赛（必打5）</option>
              <option value="single_round">单局胜负</option>
            </select>
          </label>

          <label className="field-group">
            <span className="field-label">升级计分</span>
            <select
              className="field-control"
              data-testid="select-upgrade-mode"
              value={settings.upgradeMode}
              onChange={(event) => {
                const parsed = parseUpgradeMode(event.currentTarget.value);
                if (parsed !== null) {
                  onUpgradeModeChange(parsed);
                }
              }}
            >
              <option value="traditional">传统（守庄+L / 换庄+L-1）</option>
              <option value="shanghai_tv">电视赛（守庄+1 / 换庄+0）</option>
            </select>
          </label>

          <label className="field-group">
            <span className="field-label">百搭代牌取值</span>
            <select
              className="field-control"
              data-testid="select-wildcard-mode"
              value={settings.wildcardRankMode}
              onChange={(event) => {
                const parsed = parseWildcardRankMode(event.currentTarget.value);
                if (parsed !== null) {
                  onWildcardRankModeChange(parsed);
                }
              }}
            >
              <option value="strongest">自动最大牌力（标准）</option>
              <option value="weakest">顺子/同花低位补齐</option>
            </select>
          </label>

          <label className="field-group">
            <span className="field-label">同花比大小</span>
            <select
              className="field-control"
              data-testid="select-flush-tiebreak"
              value={settings.flushTieBreakMode}
              onChange={(event) => {
                const parsed = parseFlushTieBreakMode(event.currentTarget.value);
                if (parsed !== null) {
                  onFlushTieBreakModeChange(parsed);
                }
              }}
            >
              <option value="lexicographic">逐张降序比较</option>
              <option value="high_card">仅比较最大单牌</option>
            </select>
          </label>

          <label className="field-group">
            <span className="field-label">空手接风规则</span>
            <select
              className="field-control"
              data-testid="select-jiefeng-mode"
              value={settings.jiefengMode}
              onChange={(event) => {
                const parsed = parseJiefengMode(event.currentTarget.value);
                if (parsed !== null) {
                  onJiefengModeChange(parsed);
                }
              }}
            >
              <option value="next_seat">顺延下家接风（经典）</option>
              <option value="teammate">同队队友接风</option>
            </select>
          </label>

          <label className="field-group">
            <span className="field-label">进贡后先手</span>
            <select
              className="field-control"
              data-testid="select-tribute-lead"
              value={settings.tributeLeadMode}
              onChange={(event) => {
                const parsed = parseTributeLeadMode(event.currentTarget.value);
                if (parsed !== null) {
                  onTributeLeadModeChange(parsed);
                }
              }}
            >
              <option value="first_finisher">头家先出</option>
              <option value="highest_tribute_giver">大贡先出</option>
            </select>
          </label>

          <label className="field-group">
            <span className="field-label">余牌报牌规则</span>
            <select
              className="field-control"
              data-testid="select-card-visibility"
              value={settings.cardCountVisibility}
              onChange={(event) => {
                const parsed = parseCardCountVisibility(event.currentTarget.value);
                if (parsed !== null) {
                  onCardCountVisibilityChange(parsed);
                }
              }}
            >
              <option value="strict_10">10张以内报牌（&gt;10不报）</option>
              <option value="always_visible">始终显示精确张数</option>
            </select>
          </label>

          <label className="field-group">
            <span className="field-label">AI 难度</span>
            <select
              className="field-control"
              data-testid="select-difficulty"
              value={settings.difficulty}
              onChange={(event) => {
                const parsed = parseDifficulty(event.currentTarget.value);
                if (parsed !== null) {
                  onDifficultyChange(parsed);
                }
              }}
            >
              <option value="easy">休闲 AI</option>
              <option value="normal">标准 AI</option>
              <option value="hard">高手 AI</option>
            </select>
          </label>

          <label className="field-group">
            <span className="field-label">出牌速度</span>
            <select
              className="field-control"
              data-testid="select-speed"
              value={settings.speed}
              onChange={(event) => {
                const parsed = parseSpeed(event.currentTarget.value);
                if (parsed !== null) {
                  onSpeedChange(parsed);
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

          <label className="field-group">
            <span className="field-label">牌局随机种子（可复现）</span>
            <input
              type="text"
              inputMode="numeric"
              className="field-control"
              data-testid="input-seed"
              value={settings.seedInput}
              placeholder="2026"
              onChange={(event) => {
                onSeedInputChange(event.currentTarget.value);
              }}
            />
          </label>
        </div>

        <div className="lobby-launch-row">
          <button
            type="button"
            className="btn-primary-gold"
            data-testid="btn-start-game"
            onClick={onStartGame}
          >
            开始牌局
          </button>
          <span className="lobby-hint-note">
            所有配置会自动保存至本地浏览器，输入相同种子可复现完全一致的发牌。
          </span>
        </div>
      </section>
    </main>
  );
}
