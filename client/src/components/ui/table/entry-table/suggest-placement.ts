export type SuggestPlacementSide = 'bottom' | 'top';

export type SuggestPlacement = 'bottom-start' | 'top-start';

export interface SuggestPlacementInput {
  anchorTop: number;
  anchorBottom: number;
  viewportHeight: number;
  preferredHeight: number;
  offset: number;
  padding: number;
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
  const preferred = Math.max(0, Math.ceil(input.preferredHeight));
  let side: SuggestPlacementSide;
  if (bottomSpace >= preferred) {
    side = 'bottom';
  } else if (topSpace >= preferred) {
    side = 'top';
  } else {
    side = bottomSpace >= topSpace ? 'bottom' : 'top';
  }
  const space = side === 'bottom' ? bottomSpace : topSpace;
  return {
    side,
    placement: side === 'bottom' ? 'bottom-start' : 'top-start',
    space,
  };
}
