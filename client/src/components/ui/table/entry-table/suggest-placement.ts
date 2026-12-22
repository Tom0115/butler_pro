export type SuggestPlacementSide = 'bottom' | 'top';

export type SuggestPlacement = 'bottom-start' | 'top-start';

export interface SuggestPlacementInput {
  anchorTop: number;
  anchorBottom: number;
  viewportHeight: number;
  naturalHeight: number;
  offset: number;
  padding: number;
  currentSide?: SuggestPlacementSide | null;
  minUsableHeight?: number;
  hysteresis?: number;
}

export interface SuggestPlacementDecision {
  side: SuggestPlacementSide;
  placement: SuggestPlacement;
  space: number;
}

function clampSpace(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

export function resolveSuggestPlacement(
  input: SuggestPlacementInput,
): SuggestPlacementDecision {
  const topSpace = clampSpace(input.anchorTop - input.offset - input.padding);
  const bottomSpace = clampSpace(
    input.viewportHeight - input.anchorBottom - input.offset - input.padding,
  );
  const target = Math.max(0, Math.ceil(input.naturalHeight));
  const minUsable = clampSpace(input.minUsableHeight ?? 0);
  const hysteresis = clampSpace(input.hysteresis ?? 0);
  const fitsTop = topSpace >= target;
  const fitsBottom = bottomSpace >= target;
  const current = input.currentSide ?? null;
  let side: SuggestPlacementSide;
  if (fitsTop && fitsBottom) {
    side = current ?? 'bottom';
  } else if (fitsBottom) {
    side = 'bottom';
  } else if (fitsTop) {
    side = 'top';
  } else if (!current) {
    side = bottomSpace >= topSpace ? 'bottom' : 'top';
  } else {
    const currentSpace = current === 'bottom' ? bottomSpace : topSpace;
    const otherSpace = current === 'bottom' ? topSpace : bottomSpace;
    const otherSide: SuggestPlacementSide = current === 'bottom' ? 'top' : 'bottom';
    const otherWins =
      otherSpace >= currentSpace + hysteresis ||
      (currentSpace < minUsable && otherSpace > currentSpace);
    side = otherWins ? otherSide : current;
  }
  const space = side === 'bottom' ? bottomSpace : topSpace;
  return {
    side,
    placement: side === 'bottom' ? 'bottom-start' : 'top-start',
    space,
  };
}
