import { useEffect, useRef } from 'react';

/** Injectable time source so tests can drive the timer without real waiting. */
export interface IdleClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const systemClock: IdleClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface IdleTimer {
  /** Starts counting from now. */
  start(): void;
  /** Records user activity, pushing the idle deadline out. */
  reset(): void;
  stop(): void;
}

export interface IdleTimerOptions {
  timeoutMs: number;
  onIdle: () => void;
  clock?: IdleClock;
}

/**
 * Fires `onIdle` once after `timeoutMs` without `reset()`. A single timeout is armed; activity only
 * updates the last-activity time, and the timeout re-arms for the remainder when it fires early.
 */
export function createIdleTimer({ timeoutMs, onIdle, clock = systemClock }: IdleTimerOptions): IdleTimer {
  let handle: unknown = null;
  let lastActivity = 0;
  let running = false;

  const arm = (ms: number): void => {
    handle = clock.setTimeout(check, ms);
  };
  function check(): void {
    handle = null;
    if (!running) return;
    const remaining = lastActivity + timeoutMs - clock.now();
    if (remaining > 0) {
      arm(remaining);
      return;
    }
    running = false;
    onIdle();
  }

  return {
    start() {
      if (handle !== null) clock.clearTimeout(handle);
      running = true;
      lastActivity = clock.now();
      arm(timeoutMs);
    },
    reset() {
      if (running) lastActivity = clock.now();
    },
    stop() {
      running = false;
      if (handle !== null) clock.clearTimeout(handle);
      handle = null;
    },
  };
}

const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click'] as const;

export interface UseIdleLogoutOptions {
  enabled: boolean;
  timeoutMs: number;
  onIdle: () => void;
  clock?: IdleClock;
  target?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

/** Runs the idle timer while `enabled`, resetting it on user activity events. */
export function useIdleLogout({ enabled, timeoutMs, onIdle, clock, target }: UseIdleLogoutOptions): void {
  const onIdleRef = useRef(onIdle);
  onIdleRef.current = onIdle;

  useEffect(() => {
    if (!enabled) return;
    const events = target ?? window;
    const timer = createIdleTimer({ timeoutMs, onIdle: () => onIdleRef.current(), clock });
    const onActivity = (): void => timer.reset();
    timer.start();
    for (const name of ACTIVITY_EVENTS) events.addEventListener(name, onActivity, { passive: true });
    return () => {
      timer.stop();
      for (const name of ACTIVITY_EVENTS) events.removeEventListener(name, onActivity);
    };
  }, [enabled, timeoutMs, clock, target]);
}
