import { describe, expect, it, vi, afterEach } from 'vitest';
import { HealthConnectAdapter, type HealthConnectClient } from './HealthConnectAdapter';
import { HealthKitAdapter, type HealthKitClient } from './HealthKitAdapter';
import { PedometerAdapter, type PedometerClient } from './PedometerAdapter';
import { MAX_REFRESH_INTERVAL_MS, TodayStepsRefresher, runWhileForeground } from './refresh';
import { selectAdapter, selectDataSource, type AdapterFactories } from './selection';
import { createTamperDetector } from './tamper';
import type { HealthSourceAdapter } from './types';

const NOW = new Date('2024-05-10T12:00:00.000Z');
const deps = (tamper = false) => ({
  getDeviceId: async () => 'dev-1',
  detectTamper: async () => tamper,
  now: () => NOW,
});

describe('selectDataSource (Requirements 3.1-3.3)', () => {
  it('uses HealthKit on iOS', () => {
    expect(selectDataSource({ platform: 'ios', healthConnectAvailable: false })).toBe('healthkit');
    expect(selectDataSource({ platform: 'ios', healthConnectAvailable: true })).toBe('healthkit');
  });
  it('uses Health Connect on Android when available, else pedometer', () => {
    expect(selectDataSource({ platform: 'android', healthConnectAvailable: true })).toBe('health_connect');
    expect(selectDataSource({ platform: 'android', healthConnectAvailable: false })).toBe('pedometer');
  });
  it('returns null on unsupported platforms', () => {
    expect(selectDataSource({ platform: 'web', healthConnectAvailable: true })).toBeNull();
  });
  it('selectAdapter builds only the chosen adapter', () => {
    const make = (dataSource: HealthSourceAdapter['dataSource']) =>
      vi.fn(() => ({ dataSource }) as HealthSourceAdapter);
    const factories: AdapterFactories = {
      healthkit: make('healthkit'),
      health_connect: make('health_connect'),
      pedometer: make('pedometer'),
    };
    expect(selectAdapter({ platform: 'android', healthConnectAvailable: false }, factories)?.dataSource).toBe('pedometer');
    expect(factories.pedometer).toHaveBeenCalledTimes(1);
    expect(factories.healthkit).not.toHaveBeenCalled();
    expect(selectAdapter({ platform: 'windows', healthConnectAvailable: false }, factories)).toBeNull();
  });
});

describe('HealthKitAdapter', () => {
  const client = (samples: Awaited<ReturnType<HealthKitClient['getStepSamples']>>): HealthKitClient => ({
    isAvailable: async () => true,
    requestStepReadAuthorization: async () => true,
    getStepTotal: async () => 1234.9,
    getStepSamples: async () => samples,
  });
  it('maps samples, drops zero-step ones, and sets manual and tamper flags', async () => {
    const a = new HealthKitAdapter(
      client([
        { startDate: new Date('2024-05-10T08:00:00Z'), endDate: new Date('2024-05-10T08:10:00Z'), steps: 100, wasUserEntered: false },
        { startDate: new Date('2024-05-10T09:00:00Z'), endDate: new Date('2024-05-10T09:10:00Z'), steps: 0, wasUserEntered: false },
        { startDate: new Date('2024-05-10T10:00:00Z'), endDate: new Date('2024-05-10T10:10:00Z'), steps: 50, wasUserEntered: true },
      ]),
      deps(true),
    );
    const out = await a.getIntervalsSince(new Date('2024-05-10T00:00:00Z'));
    expect(out).toEqual([
      { startTime: '2024-05-10T08:00:00.000Z', endTime: '2024-05-10T08:10:00.000Z', steps: 100, dataSource: 'healthkit', deviceId: 'dev-1', manualEntry: false, tamperIndicator: true },
      { startTime: '2024-05-10T10:00:00.000Z', endTime: '2024-05-10T10:10:00.000Z', steps: 50, dataSource: 'healthkit', deviceId: 'dev-1', manualEntry: true, tamperIndicator: true },
    ]);
  });
  it('floors today steps', async () => {
    expect(await new HealthKitAdapter(client([]), deps()).getTodaySteps()).toBe(1234);
  });
});

describe('HealthConnectAdapter', () => {
  const client = (records: Awaited<ReturnType<HealthConnectClient['getStepRecords']>>): HealthConnectClient => ({
    isSdkAvailable: async () => true,
    requestStepReadPermission: async () => true,
    hasStepReadPermission: async () => true,
    getStepTotal: async () => 77,
    getStepRecords: async () => records,
  });
  it('maps records, drops zero-step ones, and carries manualEntry', async () => {
    const a = new HealthConnectAdapter(
      client([
        { startTime: '2024-05-10T08:00:00Z', endTime: '2024-05-10T08:10:00Z', count: 10, manualEntry: true },
        { startTime: '2024-05-10T09:00:00Z', endTime: '2024-05-10T09:10:00Z', count: 0, manualEntry: false },
      ]),
      deps(false),
    );
    const out = await a.getIntervalsSince(new Date('2024-05-10T00:00:00Z'));
    expect(out).toEqual([
      { startTime: '2024-05-10T08:00:00.000Z', endTime: '2024-05-10T08:10:00.000Z', steps: 10, dataSource: 'health_connect', deviceId: 'dev-1', manualEntry: true, tamperIndicator: false },
    ]);
    expect(await a.getTodaySteps()).toBe(77);
  });
});

describe('PedometerAdapter', () => {
  function fakeClient() {
    let emit: (n: number) => void = () => {};
    const unsubscribe = vi.fn();
    const c: PedometerClient = {
      isAvailable: async () => true,
      requestPermission: async () => true,
      hasPermission: async () => true,
      subscribe: (cb) => {
        emit = cb;
        return unsubscribe;
      },
    };
    return { c, emit: (n: number) => emit(n), unsubscribe };
  }
  it('accumulates live steps, reports one interval, then none, ignoring zero deltas', async () => {
    const f = fakeClient();
    const a = new PedometerAdapter(f.c, deps(true));
    expect(await a.getTodaySteps()).toBe(0);
    f.emit(0);
    f.emit(5);
    f.emit(7);
    expect(await a.getTodaySteps()).toBe(12);
    const out = await a.getIntervalsSince(new Date('2024-05-10T00:00:00Z'));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ steps: 12, dataSource: 'pedometer', manualEntry: false, tamperIndicator: true, deviceId: 'dev-1' });
    expect(await a.getIntervalsSince(new Date('2024-05-10T00:00:00Z'))).toEqual([]);
    a.stop();
    expect(f.unsubscribe).toHaveBeenCalled();
  });
  it('returns no intervals when nothing was counted', async () => {
    const a = new PedometerAdapter(fakeClient().c, deps());
    expect(await a.getIntervalsSince(new Date(0))).toEqual([]);
  });
});

describe('createTamperDetector (Requirement 4.8)', () => {
  const yes = async () => true;
  const no = async () => false;
  const boom = async (): Promise<boolean> => {
    throw new Error('probe failed');
  };
  it('is false when no signal fires', async () => {
    expect(await createTamperDetector({ isRootedOrJailbroken: no, hasMockLocation: no, isEmulator: no })()).toBe(false);
  });
  it.each([
    ['rooted', { isRootedOrJailbroken: yes, hasMockLocation: no, isEmulator: no }],
    ['mock location', { isRootedOrJailbroken: no, hasMockLocation: yes, isEmulator: no }],
    ['emulator', { isRootedOrJailbroken: no, hasMockLocation: no, isEmulator: yes }],
  ])('is true when %s', async (_n, signals) => {
    expect(await createTamperDetector(signals)()).toBe(true);
  });
  it('treats a throwing probe as not detected', async () => {
    expect(await createTamperDetector({ isRootedOrJailbroken: boom, hasMockLocation: no, isEmulator: no })()).toBe(false);
    expect(await createTamperDetector({ isRootedOrJailbroken: boom, hasMockLocation: yes, isEmulator: no })()).toBe(true);
  });
});

describe('TodayStepsRefresher (Requirement 3.4)', () => {
  afterEach(() => vi.useRealTimers());

  it('refreshes immediately and at most every 10 seconds, even if a longer interval is requested', async () => {
    vi.useFakeTimers();
    const getTodaySteps = vi.fn(async () => 42);
    const onSteps = vi.fn();
    const r = new TodayStepsRefresher({ adapter: { getTodaySteps }, onSteps, intervalMs: 60_000 });
    r.start();
    r.start();
    expect(r.running).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(getTodaySteps).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(MAX_REFRESH_INTERVAL_MS);
    expect(getTodaySteps).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(MAX_REFRESH_INTERVAL_MS);
    expect(getTodaySteps).toHaveBeenCalledTimes(3);
    expect(onSteps).toHaveBeenLastCalledWith(42);
    r.stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(getTodaySteps).toHaveBeenCalledTimes(3);
    expect(r.running).toBe(false);
  });

  it('reports errors and keeps running', async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const r = new TodayStepsRefresher({
      adapter: { getTodaySteps: async () => { throw new Error('x'); } },
      onSteps: vi.fn(),
      onError,
    });
    r.start();
    await vi.advanceTimersByTimeAsync(MAX_REFRESH_INTERVAL_MS);
    expect(onError).toHaveBeenCalledTimes(2);
    r.stop();
  });

  it('runs only while the app is active', () => {
    const refresher = { start: vi.fn(), stop: vi.fn() } as unknown as TodayStepsRefresher;
    let listener: (s: string) => void = () => {};
    const remove = vi.fn();
    const dispose = runWhileForeground(refresher, {
      currentState: 'background',
      addEventListener: (_t, l) => {
        listener = l;
        return { remove };
      },
    });
    expect(refresher.stop).toHaveBeenCalledTimes(1);
    listener('active');
    expect(refresher.start).toHaveBeenCalledTimes(1);
    listener('inactive');
    expect(refresher.stop).toHaveBeenCalledTimes(2);
    dispose();
    expect(remove).toHaveBeenCalled();
  });
});
