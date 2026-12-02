/** 时间轴卡片左上角勾选按钮的纯函数辅助：形态判定与撤销 notice 的 3 秒过期语义。 */
export const UNDO_DURATION_MS = 3000;

export type CheckButtonShape = {
  /** dot：密集列只留小圆点；icon：常规列显示完整勾选图标。 */
  variant: 'dot' | 'icon';
  /** hover：桌面端默认半透明、悬停显形；always：移动端常显。 */
  reveal: 'hover' | 'always';
  /** 缺少 onToggleTask 时为 false，按钮不可点。 */
  interactive: boolean;
};

export function checkButtonShape(input: { dense: boolean; mobile: boolean; interactive: boolean }): CheckButtonShape {
  return {
    variant: input.dense ? 'dot' : 'icon',
    reveal: input.mobile ? 'always' : 'hover',
    interactive: input.interactive,
  };
}

export type CompletionUndo = { count: number; duration: number; expiresAt: number };

export function createCompletionUndo(now: number): CompletionUndo {
  return { count: 1, duration: UNDO_DURATION_MS, expiresAt: now + UNDO_DURATION_MS };
}

export function undoRemainingMs(notice: Pick<CompletionUndo, 'expiresAt'>, now: number): number {
  return Math.max(0, notice.expiresAt - now);
}

export function isUndoExpired(notice: Pick<CompletionUndo, 'expiresAt'>, now: number): boolean {
  return now >= notice.expiresAt;
}
