import type { ReactElement } from 'react';
import type { PlayerView } from '../../engine';
import {
  formatCardVisibility,
  formatFlushTieBreak,
  formatJiefengMode,
  formatTargetLevel,
  formatTributeLead,
  formatUpgradeMode,
  formatWildcardMode,
} from '../utils/formatters';

export interface RulesModalProps {
  readonly view: PlayerView;
  readonly onClose: () => void;
}

export function RulesModal({ view, onClose }: RulesModalProps): ReactElement {
  return (
    <div className="modal-backdrop">
      <div
        className="modal-card"
        data-testid="rules-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rules-modal-title"
      >
        <h2 id="rules-modal-title" className="modal-title">
          大怪路子 / 中怪路子规则说明
        </h2>

        <div className="rules-section">
          <h3>一、两种模式与发牌</h3>
          <p>
            大怪路子为 6 人 3v3 交替入座、3 副牌共 162 张；中怪路子为 4 人 2v2 交替入座、2 副牌共 108
            张。两种模式均每人发 27 张牌，无底牌。
          </p>
        </div>

        <div className="rules-section">
          <h3>二、合法牌路（严禁 4 张与跨路压牌）</h3>
          <p>
            仅允许 1 路（单张）、2 路（对子）、3 路（三张）、5 路（5 张）。跟牌必须同路且严格更大，同点数不分花色不可压。5 路按从低到高分为：杂顺 &lt; 同花 &lt; 葫芦 &lt; 炸弹（四带一） &lt; 同花顺 &lt; 五同，若同时满足多种牌型自动取最高牌型。
          </p>
        </div>

        <div className="rules-section">
          <h3>三、点数大小与大小怪代牌</h3>
          <p>
            单牌牌力：大怪 &gt; 小怪 &gt; 将牌（当前庄家级牌） &gt; A &gt; K &gt; ... &gt; 2。顺子与同花顺中将牌还原为自然点数，范围 A2345 至 10JQKA，不可回绕。大怪可代任意牌（含小怪），小怪可代任意常规牌或自身，不可代大怪。
          </p>
        </div>

        <div className="rules-section">
          <h3>四、结算、平局与进还贡</h3>
          <p>
            任一队伍全员出完牌即刻结束本局。若头家所在队伍未能先全员出完则为平局（双方不升级、下局免进贡、头家方坐庄）。有胜负时由未出完输家向赢家前列进贡：大怪路子进贡最大牌含大小怪，中怪路子贡将不贡怪（大小怪免贡）；无抗贡，受贡方任选 1 张还贡。
          </p>
        </div>

        <div className="rules-section">
          <h3>五、当前对局生效选项</h3>
          <ul className="modal-list">
            <li>{`玩法模式：${view.config.displayName}`}</li>
            <li>{`目标级数：${formatTargetLevel(view.options.targetLevel)}`}</li>
            <li>{`升级规则：${formatUpgradeMode(view.options.upgradeMode)}`}</li>
            <li>{`代牌取值：${formatWildcardMode(view.options.wildcardRankMode)}`}</li>
            <li>{`同花比较：${formatFlushTieBreak(view.options.flushTieBreakMode)}`}</li>
            <li>{`接风规则：${formatJiefengMode(view.options.jiefengMode)}`}</li>
            <li>{`进贡先手：${formatTributeLead(view.options.tributeLeadMode)}`}</li>
            <li>{`报牌显示：${formatCardVisibility(view.options.cardCountVisibility)}`}</li>
          </ul>
        </div>

        <div className="rules-section">
          <h3>六、键盘快捷键</h3>
          <p>Enter 出牌/提交进还贡 · H 提示 · P 不出 · S 理牌 · Esc 重选或关闭弹窗。</p>
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn-action btn-action-primary"
            data-testid="btn-close-rules"
            onClick={onClose}
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
