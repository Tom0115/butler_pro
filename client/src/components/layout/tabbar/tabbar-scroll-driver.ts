export type TabbarRevealBehavior = 'smooth' | 'auto';

export interface TabbarRevealMeasurement {
  target: number;
}

export interface TabbarScrollElement {
  scrollLeft: number;
  addEventListener(
    type: 'wheel' | 'pointerdown' | 'touchstart',
    listener: () => void,
    options?: { passive?: boolean },
  ): void;
  removeEventListener(type: 'wheel' | 'pointerdown' | 'touchstart', listener: () => void): void;
}

export interface TabbarScrollDriverDeps {
  measure: () => TabbarRevealMeasurement | null;
  requestFrame: (callback: (now: number) => void) => () => void;
  scheduleTimer: (callback: () => void, ms: number) => () => void;
  onVisibilityChange: (listener: () => void) => () => void;
  prefersReducedMotion: () => boolean;
  isDocumentHidden: () => boolean;
  durationMs?: number;
  settleTimeoutMs?: number;
  externalMoveTolerancePx?: number;
  settleTolerancePx?: number;
}

interface TabbarScrollTween {
  target: number;
  from: number;
  startedAt: number | null;
  lastWritten: number;
}

const DEFAULT_DURATION_MS = 200;
const DEFAULT_SETTLE_TIMEOUT_MS = 1000;
const DEFAULT_EXTERNAL_MOVE_TOLERANCE_PX = 2;
const DEFAULT_SETTLE_TOLERANCE_PX = 1;

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

const USER_INTENT_EVENT_OPTIONS = { passive: true } as const;

export class TabbarScrollDriver {
  private element: TabbarScrollElement | null = null;
  private tween: TabbarScrollTween | null = null;
  private frameCancel: (() => void) | null = null;
  private timerCancel: (() => void) | null = null;
  private readonly durationMs: number;
  private readonly settleTimeoutMs: number;
  private readonly externalMoveTolerancePx: number;
  private readonly settleTolerancePx: number;
  private readonly detachVisibility: () => void;

  constructor(private readonly deps: TabbarScrollDriverDeps) {
    this.durationMs = deps.durationMs ?? DEFAULT_DURATION_MS;
    this.settleTimeoutMs = deps.settleTimeoutMs ?? DEFAULT_SETTLE_TIMEOUT_MS;
    this.externalMoveTolerancePx = deps.externalMoveTolerancePx ?? DEFAULT_EXTERNAL_MOVE_TOLERANCE_PX;
    this.settleTolerancePx = deps.settleTolerancePx ?? DEFAULT_SETTLE_TOLERANCE_PX;
    this.detachVisibility = deps.onVisibilityChange(() => this.handleVisibilityChange());
  }

  bind(element: TabbarScrollElement | null) {
    if (this.element === element) return;
    if (this.element) this.detachIntentListeners(this.element);
    this.element = element;
    this.cancel();
    if (!element) return;
    element.addEventListener('wheel', this.handleUserIntent, USER_INTENT_EVENT_OPTIONS);
    element.addEventListener('pointerdown', this.handleUserIntent);
    element.addEventListener('touchstart', this.handleUserIntent, USER_INTENT_EVENT_OPTIONS);
  }

  reveal(behavior: TabbarRevealBehavior) {
    const el = this.element;
    if (!el) {
      this.cancel();
      return;
    }
    const measured = this.deps.measure();
    if (!measured) {
      this.cancel();
      return;
    }
    const target = measured.target;
    if (this.tween && Math.abs(this.tween.target - target) <= this.settleTolerancePx) return;
    if (behavior === 'auto' || this.deps.prefersReducedMotion() || this.deps.isDocumentHidden()) {
      this.stopTween();
      el.scrollLeft = target;
      return;
    }
    if (this.tween) {
      this.tween.target = target;
      this.tween.startedAt = null;
      this.tween.lastWritten = el.scrollLeft;
    } else {
      this.tween = { target, from: el.scrollLeft, startedAt: null, lastWritten: el.scrollLeft };
    }
    this.restartSettleTimer();
    this.ensureFrame();
  }

  cancel() {
    this.tween = null;
    if (this.frameCancel) {
      this.frameCancel();
      this.frameCancel = null;
    }
    if (this.timerCancel) {
      this.timerCancel();
      this.timerCancel = null;
    }
  }

  destroy() {
    this.cancel();
    this.bind(null);
    this.detachVisibility();
  }

  private stopTween() {
    this.tween = null;
    if (this.frameCancel) {
      this.frameCancel();
      this.frameCancel = null;
    }
    if (this.timerCancel) {
      this.timerCancel();
      this.timerCancel = null;
    }
  }

  private ensureFrame() {
    if (this.frameCancel) return;
    this.frameCancel = this.deps.requestFrame(this.tick);
  }

  private restartSettleTimer() {
    if (this.timerCancel) this.timerCancel();
    this.timerCancel = this.deps.scheduleTimer(this.handleSettle, this.settleTimeoutMs);
  }

  private tick = (now: number) => {
    this.frameCancel = null;
    const el = this.element;
    const tween = this.tween;
    if (!el || !tween) return;
    if (Math.abs(el.scrollLeft - tween.lastWritten) > this.externalMoveTolerancePx) {
      this.cancel();
      return;
    }
    if (tween.startedAt === null) {
      tween.startedAt = now;
      tween.from = el.scrollLeft;
    }
    const progress = Math.min((now - tween.startedAt) / this.durationMs, 1);
    const value = tween.from + (tween.target - tween.from) * easeOutCubic(progress);
    el.scrollLeft = value;
    tween.lastWritten = value;
    if (progress >= 1) {
      this.stopTween();
      return;
    }
    this.ensureFrame();
  };

  private handleSettle = () => {
    this.timerCancel = null;
    const el = this.element;
    const tween = this.tween;
    if (!el || !tween) return;
    this.stopTween();
    if (Math.abs(el.scrollLeft - tween.target) > this.settleTolerancePx) {
      el.scrollLeft = tween.target;
    }
  };

  private handleVisibilityChange = () => {
    if (this.deps.isDocumentHidden()) return;
    const el = this.element;
    const tween = this.tween;
    if (!el || !tween) return;
    this.stopTween();
    if (Math.abs(el.scrollLeft - tween.target) > this.settleTolerancePx) {
      el.scrollLeft = tween.target;
    }
  };

  private handleUserIntent = () => {
    this.cancel();
  };

  private detachIntentListeners(element: TabbarScrollElement) {
    element.removeEventListener('wheel', this.handleUserIntent);
    element.removeEventListener('pointerdown', this.handleUserIntent);
    element.removeEventListener('touchstart', this.handleUserIntent);
  }
}
