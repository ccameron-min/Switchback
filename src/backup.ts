import type { Saved } from './db';
import type { BBox } from './geo';
import { cleanReport } from './reports';
import { cleanTags, cleanType } from './waypoints';

/*
 * One file with everything a person made: waypoints, routes, tracks, photos and settings. Maps are left out because they can be
 * downloaded again. A backup may come from somebody else, so nothing in it is trusted until it has been through `cleanSaved`.
 */
export interface Backup { app: 'switchback'; v: 1; made: number; saved: Saved[]; photos: Record<string, [string, string]>; settings: Record<string, unknown>; areas: { name: string; bbox: BBox }[] }
export async function pack(b: Backup): Promise<Blob> { return new Response(new Blob([JSON.stringify(b)]).stream().pipeThrough(new CompressionStream('gzip'))).blob(); }
export async function unpack(f: Blob): Promise<Backup> {
  const bad = new Error('That file is not a Switchback backup.'), m = new Uint8Array(await f.slice(0, 2).arrayBuffer()); let j: any;
  try { j = JSON.parse(await new Response(m[0] === 0x1f && m[1] === 0x8b ? f.stream().pipeThrough(new DecompressionStream('gzip')) : f).text()); } catch { throw bad; }
  if (j?.app !== 'switchback' || !Array.isArray(j.saved)) throw bad; if (!(j.v <= 1)) throw new Error('That backup is from a newer version of Switchback. Update the app first.');
  const saved = j.saved.map(cleanSaved).filter((s: Saved | null): s is Saved => !!s), photos: Backup['photos'] = {}, used = new Set(saved.flatMap((s: Saved) => s.photos ?? []));
  for (const [k, p] of Object.entries(j.photos ?? {})) if (used.has(k) && Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === 'string' && /^[\w+/=]+$/.test(x))) photos[k] = p as [string, string];
  return { app: 'switchback', v: 1, made: num(j.made) ? j.made : 0, saved, photos, settings: j.settings && typeof j.settings === 'object' ? j.settings : {}, areas: Array.isArray(j.areas) ? j.areas.filter((a: any) => typeof a?.name === 'string') : [] };
}
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v), text = (v: unknown, max: number) => (typeof v === 'string' && v ? v.slice(0, max) : undefined), ID = /^[\w-]{1,64}$/;
const spot = (c: any): c is number[] => Array.isArray(c) && num(c[0]) && num(c[1]) && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90;
export function cleanSaved(x: any): Saved | null {
  if (!x || !ID.test(x.id) || !['waypoint', 'track', 'route', 'report'].includes(x.kind) || !Array.isArray(x.coords) || !x.coords.every(spot) || x.coords.length < (/^(waypoint|report)$/.test(x.kind) ? 1 : 2)) return null;
  const report = x.kind === 'report' ? cleanReport(x.report) : undefined; if (x.kind === 'report' && !report) return null;
  const n = x.coords.length, nights = x.trip?.nights, points = Array.isArray(x.points) && x.points.length > 1 && x.points.every((p: any) => spot(p?.at));
  const s: Saved = { id: x.id, kind: x.kind, name: text(x.name, 200) ?? 'Unnamed', created: num(x.created) ? x.created : Date.now(), visible: x.visible !== false, coords: x.coords.map((c: any[]) => (num(c[2]) ? c.slice(0, 3) : c.slice(0, 2))) };
  if (report) s.report = report;
  if (Array.isArray(x.times) && x.times.length === n && x.times.every(num)) s.times = x.times; if (num(x.updated)) s.updated = x.updated;
  s.note = text(x.note, 5000); s.activity = text(x.activity, 40); s.type = cleanType(x.type); s.tags = Array.isArray(x.tags) ? cleanTags(x.tags) : undefined;
  if (x.stats && ['distance', 'gain', 'loss', 'time'].every((k) => num(x.stats[k]))) s.stats = { distance: x.stats.distance, gain: x.stats.gain, loss: x.stats.loss, time: x.stats.time };
  if (points) { s.points = x.points.map((p: any) => ({ at: [p.at[0], p.at[1]], ...(p.straight === true && { straight: true }), ...(p.night === true && { night: true }), ...(p.auto === true && { auto: true }), ...(typeof p.name === 'string' && { name: p.name.slice(0, 200) }) })); if (x.loop === true) s.loop = true; }
  if (Array.isArray(nights) && nights.every((q: any) => Number.isInteger(q?.at) && q.at > 0 && q.at < n - 1) && Array.isArray(x.trip.times) && x.trip.times.length === nights.length + 1 && x.trip.times.every(num)) s.trip = { start: /^\d{4}-\d\d-\d\d$/.test(x.trip.start) ? x.trip.start : undefined, nights: nights.map((q: any) => ({ at: q.at, name: text(q.name, 200) ?? '' })), times: x.trip.times };
  if (Array.isArray(x.photos)) { const p = x.photos.filter((k: unknown) => typeof k === 'string' && ID.test(k)); if (p.length) s.photos = p; }
  return s;
}
/** What a restore changes. Nothing on the device is ever removed, and where both have an item the one edited last wins. */
export function merge(have: Saved[], got: Saved[]) {
  const mine = new Map(have.map((s) => [s.id, s])), when = (s: Saved) => s.updated ?? s.created, add: Saved[] = [], update: Saved[] = []; let same = 0;
  for (const s of new Map(got.map((g) => [g.id, g])).values()) { const m = mine.get(s.id); if (!m) add.push(s); else if (when(s) > when(m)) update.push(s); else same++; }
  return { add, update, same };
}
