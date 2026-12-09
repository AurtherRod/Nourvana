import { describe, expect, it } from 'vitest';
import { locateCity, type LocateDeps } from './locate';

const fast = { permission: 50, position: 50, geocode: 50 };
const never = <T,>() => new Promise<T>(() => {});
const coords = { coords: { latitude: 22.57, longitude: 88.36 } };
const base: LocateDeps = {
  requestPermission: async () => ({ granted: true }),
  lastKnown: async () => coords,
  current: async () => coords,
  reverseGeocode: async () => [{ city: 'Kolkata', country: 'India' }],
};

describe('locateCity', () => {
  it('returns the city and country', async () => {
    expect(await locateCity(base, fast)).toEqual({ status: 'found', city: 'Kolkata', country: 'India' });
  });
  it('reports denial', async () => {
    expect(await locateCity({ ...base, requestPermission: async () => ({ granted: false }) }, fast)).toEqual({ status: 'denied' });
  });
  it('gives up when no position ever arrives (no GPS fix)', async () => {
    const r = await locateCity({ ...base, lastKnown: async () => null, current: never }, fast);
    expect(r).toEqual({ status: 'unavailable' });
  });
  it('gives up when the geocoder hangs or fails', async () => {
    expect(await locateCity({ ...base, reverseGeocode: never }, fast)).toEqual({ status: 'unavailable' });
    expect(await locateCity({ ...base, reverseGeocode: async () => { throw new Error('x'); } }, fast)).toEqual({ status: 'unavailable' });
  });
  it('falls back to the current position when there is no last known one', async () => {
    expect(await locateCity({ ...base, lastKnown: async () => null }, fast)).toMatchObject({ status: 'found' });
  });
});
