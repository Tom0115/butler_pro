import type { TabDiscardTarget } from '../../stores/tabbar/model';

export interface DiscardDialogHandle {
  destroy(): void;
}

export interface DiscardDialogGate {
  confirm(targets: readonly TabDiscardTarget[]): Promise<boolean>;
  sweep(): void;
  hasActive(): boolean;
}

export function createDiscardDialogGate(
  present: (targets: readonly TabDiscardTarget[], settle: (abandon: boolean) => void) => DiscardDialogHandle,
): DiscardDialogGate {
  let active: {
    handle: DiscardDialogHandle;
    settle: (abandon: boolean) => void;
  } | null = null;

  function closeActive(): void {
    const current = active;
    if (!current) return;
    active = null;
    current.settle(false);
    try {
      current.handle.destroy();
    } catch {
      return;
    }
  }

  return {
    confirm(targets: readonly TabDiscardTarget[]): Promise<boolean> {
      closeActive();
      return new Promise<boolean>((resolve) => {
        let settled = false;
        const settle = (abandon: boolean) => {
          if (settled) return;
          settled = true;
          if (active?.settle === settle) active = null;
          resolve(abandon);
        };
        active = { handle: present(targets, settle), settle };
      });
    },
    sweep() {
      closeActive();
    },
    hasActive() {
      return active !== null;
    },
  };
}
