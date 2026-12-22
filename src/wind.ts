import { db, kvGet, kvSet } from './db';
import { destination, dist, type LngLat } from './geo';

/** Hourly wind for a spot, from Open-Meteo. Kept on the device, so it can be read with no signal. */
export interface Hour { t: number; speed: number; gust: number; /** degrees the wind blows from */ from: number }
export interface Wind { at: LngLat; fetched: number; hours: Hour[] }
/** A saved forecast is used for spots this close to it. Wind in the mountains changes over short distances. */
export const WIND_REACH = 10000;
const KEEP = 20, KEY = 'wind/';

export function readWind(j: any, at: LngLat, now = Date.now()): Wind {
  const x = j?.hourly, hours: Hour[] = (x?.time ?? []).map((t: number, i: number) => ({ t: t * 1000, speed: x.wind_speed_10m?.[i], gust: x.wind_gusts_10m?.[i], from: x.wind_direction_10m?.[i] })).filter((h: Hour) => [h.t, h.speed, h.gust, h.from].every((v) => typeof v === 'number' && Number.isFinite(v)));
  if (!hours.length) throw new Error('The weather service sent no wind forecast for this spot.'); return { at, fetched: now, hours };
}
/** Hours from the current one on. */
export const ahead = (w: Wind, now = Date.now()) => w.hours.filter((h) => h.t > now - 36e5);
const NAMES = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
export const compass = (deg: number) => NAMES[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
/** Half the width of the cone in degrees. Light wind wanders, so its cone is wide. */
export const spread = (speed: number) => (speed < 5 ? 60 : speed < 10 ? 40 : speed < 20 ? 28 : 20);
/** Where scent drifts: a wedge pointing downwind of the spot. */
export function cone(at: LngLat, h: Hour, reach = 800): GeoJSON.Feature {
  const mid = h.from + 180, s = spread(h.speed), arc = Array.from({ length: 13 }, (_, i) => destination(at, mid - s + (i / 12) * 2 * s, reach));
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[at, ...arc, at]] } };
}
const round = (at: LngLat): LngLat => [+at[0].toFixed(2), +at[1].toFixed(2)];
/** Gets the next three days and saves them. The spot is rounded to about 1 km before it is sent. */
export async function fetchWind(at: LngLat, signal: AbortSignal = AbortSignal.timeout(15000)): Promise<Wind> {
  const [lon, lat] = round(at), r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m&forecast_days=4&timeformat=unixtime`, { signal });
  if (!r.ok) throw new Error('The weather service is not answering. Try again later.');
  const w = readWind(await r.json(), [lon, lat]); await kvSet(`${KEY}${lat},${lon}`, w); await tidy(); return w;
}
async function tidy() {
  const d = await db(), keys = await d.getAllKeys('kv', IDBKeyRange.bound(KEY, `${KEY}\uffff`)); if (keys.length <= KEEP) return;
  const all = await Promise.all(keys.map(async (k) => ({ k, t: (await kvGet<Wind | null>(k, null))?.fetched ?? 0 }))); for (const { k } of all.sort((a, b) => b.t - a.t).slice(KEEP)) await d.delete('kv', k);
}
/** The closest saved forecast that still has hours left in it. */
export async function savedWind(at: LngLat, now = Date.now()): Promise<Wind | null> {
  const all: Wind[] = await (await db()).getAll('kv', IDBKeyRange.bound(KEY, `${KEY}\uffff`));
  return all.filter((w) => dist(w.at, at) <= WIND_REACH && ahead(w, now).length).sort((a, b) => dist(a.at, at) - dist(b.at, at) || b.fetched - a.fetched)[0] ?? null;
}
/** Fresh when possible, saved when not. */
export async function windAt(at: LngLat): Promise<Wind> {
  const old = await savedWind(at); if (old && Date.now() - old.fetched < 36e5 && dist(old.at, at) < 1500) return old;
  if (navigator.onLine) try { return await fetchWind(at); } catch (e) { if (!old) throw e; }
  if (old) return old; throw new Error('No wind forecast is saved near here. Look it up while you have a signal and it stays on this device.');
}
