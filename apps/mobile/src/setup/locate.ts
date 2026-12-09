/**
 * Best-effort city/country lookup with hard time limits. Location services can hang (no GPS fix
 * indoors, network provider off, geocoder unavailable), so every call is raced against a timeout
 * and any failure resolves to `null` instead of leaving the screen waiting.
 */
export interface LocateDeps {
  requestPermission(): Promise<{ granted: boolean }>;
  lastKnown(): Promise<{ coords: { latitude: number; longitude: number } } | null>;
  current(): Promise<{ coords: { latitude: number; longitude: number } }>;
  reverseGeocode(c: { latitude: number; longitude: number }): Promise<Array<{ city?: string | null; subregion?: string | null; region?: string | null; country?: string | null }>>;
}
export type LocateResult =
  | { status: 'denied' }
  | { status: 'unavailable' }
  | { status: 'found'; city: string; country: string };

export const LOCATE_TIMEOUTS = { permission: 30_000, position: 8_000, geocode: 6_000 };

export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const id = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      () => {
        clearTimeout(id);
        resolve(null);
      },
    );
  });
}

export async function locateCity(deps: LocateDeps, t = LOCATE_TIMEOUTS): Promise<LocateResult> {
  const perm = await withTimeout(deps.requestPermission(), t.permission);
  if (!perm?.granted) return { status: 'denied' };
  const pos = (await withTimeout(deps.lastKnown(), t.position)) ?? (await withTimeout(deps.current(), t.position));
  if (!pos) return { status: 'unavailable' };
  const places = await withTimeout(deps.reverseGeocode(pos.coords), t.geocode);
  const place = places?.[0];
  const city = place?.city ?? place?.subregion ?? place?.region ?? '';
  const country = place?.country ?? '';
  if (!city && !country) return { status: 'unavailable' };
  return { status: 'found', city, country };
}
