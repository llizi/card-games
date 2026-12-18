import type { GamePhase } from '../../engine';

export type ShortcutAction =
  | 'play'
  | 'pass'
  | 'hint'
  | 'clear'
  | 'sort'
  | 'submit_tribute'
  | 'submit_return_tribute'
  | 'close_rules';

export interface ShortcutKeyEvent {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly repeat: boolean;
  readonly targetTagName: string | null;
  readonly targetIsContentEditable: boolean;
}

export interface ShortcutContext {
  readonly phase: GamePhase;
  readonly isRulesOpen: boolean;
  readonly canPlay: boolean;
  readonly canPass: boolean;
  readonly canHint: boolean;
  readonly canClear: boolean;
  readonly canSort: boolean;
  readonly canSubmitTribute: boolean;
  readonly canSubmitReturnTribute: boolean;
}

export function isEditableTagName(tagName: string | null): boolean {
  if (tagName === null) {
    return false;
  }
  const normalized = tagName.toUpperCase();
  return normalized === 'INPUT' || normalized === 'SELECT' || normalized === 'TEXTAREA';
}

function isInteractiveTriggerTagName(tagName: string | null): boolean {
  if (tagName === null) {
    return false;
  }
  const normalized = tagName.toUpperCase();
  return normalized === 'BUTTON' || normalized === 'A';
}

export function resolveKeyboardShortcut(
  event: ShortcutKeyEvent,
  context: ShortcutContext,
): ShortcutAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) {
    return null;
  }

  if (context.isRulesOpen) {
    return event.key === 'Escape' ? 'close_rules' : null;
  }

  if (context.phase === 'round_over' || context.phase === 'match_over') {
    return null;
  }

  if (event.targetIsContentEditable || isEditableTagName(event.targetTagName)) {
    return null;
  }

  if (event.key === 'Escape') {
    return context.canClear ? 'clear' : null;
  }

  if (event.key === 'Enter') {
    if (isInteractiveTriggerTagName(event.targetTagName)) {
      return null;
    }
    if (context.phase === 'playing' && context.canPlay) {
      return 'play';
    }
    if (context.phase === 'tribute' && context.canSubmitTribute) {
      return 'submit_tribute';
    }
    if (context.phase === 'return_tribute' && context.canSubmitReturnTribute) {
      return 'submit_return_tribute';
    }
    return null;
  }

  const normalizedKey = event.key.toLowerCase();
  if (context.phase === 'playing' && normalizedKey === 'h' && context.canHint) {
    return 'hint';
  }
  if (context.phase === 'playing' && normalizedKey === 'p' && context.canPass) {
    return 'pass';
  }
  if (normalizedKey === 's' && context.canSort) {
    return 'sort';
  }

  return null;
}
