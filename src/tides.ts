import { db, kvGet, kvSet } from './db';
import { dist, type LngLat } from './geo';
import { addDays } from './trip';

/**
 * Canadian Hydrographic Service predictions. Its licence forbids passing the data on, so nothing ships with the app
 * and tides are left out of shared files: each person fetches their own. Its limits are 3 requests a second,
 * 30 a minute and one month of data each.
 */
const API = 'https://api-iwls.dfo-mpo.gc.ca/api/v1';
export const TIDE_LICENCE = 'https://tides.gc.ca/en/licence-agreement';
export const TIDE_REACH = 25000;
export interface Station { id: string; name: string; at: LngLat }
export interface Tide { t: number; h: number; high: boolean }
type Chunk = { t: number; e: [number, number][] };

// BC stayed on daylight time for good in March 2026. A device that hasn't been updated would be an hour out, so use the offset itself.
const OFFSET = -7 * 36e5;
export const localDay = (t: number) => new Date(t + OFFSET).toISOString().slice(0, 10);
export const localTime = (t: number) => new Date(t + OFFSET).toISOString().slice(11, 16);
export const monthsFor = (from: string, to: string) => { const out: string[] = []; for (let d = `${addDays(from, 0).slice(0, 7)}`, end = addDays(to, 1).slice(0, 7); d <= end;) { out.push(d); d = addDays(`${d}-28`, 5).slice(0, 7); } return out; };
/** High or low is worked out from the neighbours: the service sends only times and heights. */
export function toTides(events: [number, number][]): Tide[] {
  const e = [...new Map(events).entries()].sort((a, b) => a[0] - b[0]);
  return e.map(([t, h], i) => { const n = e[i - 1] ?? e[i + 1]; return { t, h, high: n ? h > n[1] : true }; });
}

const sent: number[] = []; let line: Promise<unknown> = Promise.resolve();
/** One request at a time, kept just under the service's limits. */
function get(path: string): Promise<any> {
  const run = async () => {
    for (;;) {
      const now = Date.now(), wait = Math.max(sent.length >= 2 ? sent[sent.length - 2] + 1000 - now : 0, sent.length >= 28 ? sent[sent.length - 28] + 60000 - now : 0);
      if (wait <= 0) break; await new Promise((r) => setTimeout(r, wait));
    }
    sent.push(Date.now()); if (sent.length > 40) sent.shift();
    const r = await fetch(API + path, { signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(r.status === 429 ? 'The tide service is busy. Try again in a minute.' : "The tide service couldn't answer. Try again later.");
    return r.json();
  };
  const p = line.then(run, run); line = p.catch(() => {}); return p;
}

export async function tideStations(): Promise<Station[]> {
  const old = await kvGet<{ t: number; list: Station[] } | null>('tideStations', null);
  if (old && (!navigator.onLine || Date.now() - old.t < 90 * 864e5)) return old.list;
  try {
    const list = (await get('/stations?chs-region-code=PAC&time-series-code=wlp-hilo') as any[]).map((s): Station => ({ id: s.id, name: s.officialName, at: [s.longitude, s.latitude] }));
    if (!list.length) throw new Error("The tide service couldn't answer. Try again later.");
    await kvSet('tideStations', { t: Date.now(), list }); return list;
  } catch (e) { if (old) return old.list; throw navigator.onLine ? e : new Error('Connect once to get the list of tide stations.'); }
}
export const nearStations = (list: Station[], at: LngLat, n = 6) => list.map((s) => ({ ...s, away: dist(s.at, at) })).sort((a, b) => a.away - b.away).slice(0, n);

/**
 * The station for a stretch of route, or null if it doesn't reach the sea. Distance alone isn't enough: an inlet can be
 * close by on the far side of a mountain, so some of the stretch has to be near sea level too.
 */
export function coastStation(list: Station[], coords: number[][]): (Station & { away: number }) | null {
  const low = coords.filter((c) => (Number.isFinite(c[2]) ? c[2] <= 10 : false)); if (!low.length) return null;
  const step = Math.max(1, Math.floor(low.length / 40)), votes = new Map<string, { s: Station & { away: number }; n: number }>();
  for (let i = 0; i < low.length; i += step) { const s = nearStations(list, low[i] as unknown as LngLat, 1)[0]; if (!s || s.away > TIDE_REACH) continue; const v = votes.get(s.id); if (v) { v.n++; if (s.away < v.s.away) v.s = s; } else votes.set(s.id, { s, n: 1 }); }
  return [...votes.values()].sort((a, b) => b.n - a.n || a.s.away - b.s.away)[0]?.s ?? null;
}

const key = (id: string, m: string) => `tide/${id}/${m}`;
/** Saved months first. Fetches what is missing, or over 90 days old, when there is a connection. */
export async function tides(id: string, from: string, to: string): Promise<Tide[]> {
  const all: [number, number][] = [];
  for (const m of monthsFor(from, to)) {
    const old = await kvGet<Chunk | null>(key(id, m), null); let c = old;
    if (navigator.onLine && (!old || Date.now() - old.t > 90 * 864e5)) try {
      const a = `${m}-01T00:00:00Z`, b = new Date(Date.parse(`${addDays(`${m}-28`, 5).slice(0, 7)}-01T00:00:00Z`) - 1000).toISOString().replace('.000', '');
      const rows = await get(`/stations/${id}/data?time-series-code=wlp-hilo&from=${a}&to=${b}`) as { eventDate: string; value: number; qcFlagCode: string }[];
      // an empty answer isn't kept, so it is asked for again next time
      if (rows.length) { c = { t: Date.now(), e: rows.filter((r) => r.qcFlagCode !== '3').map((r) => [Date.parse(r.eventDate), r.value]) }; await kvSet(key(id, m), c); }
    } catch (e) { if (!old) throw e; }
    if (!c) throw new Error(navigator.onLine ? 'No tide predictions are published for these dates.' : 'Not saved for these dates. Connect to add them.');
    all.push(...c.e);
  }
  return toTides(all).filter((x) => localDay(x.t) >= from && localDay(x.t) <= to);
}
export async function savedTides(): Promise<{ id: string; months: string[] }[]> {
  const out = new Map<string, string[]>();
  for (const k of await (await db()).getAllKeys('kv', IDBKeyRange.bound('tide/', 'tide/\uffff'))) { const [, id, m] = k.split('/'); out.set(id, [...(out.get(id) ?? []), m]); }
  return [...out].map(([id, months]) => ({ id, months: months.sort() }));
}
export const dropTides = async (id: string) => (await db()).delete('kv', IDBKeyRange.bound(`tide/${id}/`, `tide/${id}/\uffff`));
