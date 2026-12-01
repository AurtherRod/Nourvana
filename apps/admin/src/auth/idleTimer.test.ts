import { describe, expect, it, vi } from 'vitest';
import { fakeClock } from '../test/fakeClock.js';
import { createIdleTimer } from './idleTimer.js';

describe('createIdleTimer', () => {
  it('fires once after the timeout without activity', () => {
    const clock = fakeClock();
    const onIdle = vi.fn();
    createIdleTimer({ timeoutMs: 1000, onIdle, clock }).start();
    clock.advance(999);
    expect(onIdle).not.toHaveBeenCalled();
    clock.advance(1);
    expect(onIdle).toHaveBeenCalledTimes(1);
    clock.advance(5000);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('activity pushes the deadline out', () => {
    const clock = fakeClock();
    const onIdle = vi.fn();
    const timer = createIdleTimer({ timeoutMs: 1000, onIdle, clock });
    timer.start();
    clock.advance(800);
    timer.reset();
    clock.advance(800);
    expect(onIdle).not.toHaveBeenCalled();
    clock.advance(200);
    expect(onIdle).toHaveBeenCalledTimes(1);
  });

  it('does not fire after stop', () => {
    const clock = fakeClock();
    const onIdle = vi.fn();
    const timer = createIdleTimer({ timeoutMs: 1000, onIdle, clock });
    timer.start();
    timer.stop();
    clock.advance(5000);
    expect(onIdle).not.toHaveBeenCalled();
  });
});
