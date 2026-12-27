import { dist, gainLoss, type LngLat } from './geo.ts';
import type { Saved } from './db';
import type { Cue, RoutePoint, RouteResult } from './routing/router';

/** How a trip is split up. `max` is kilometres or hours a day, depending on `by`. */
export interface TripPrefs { on: boolean; start?: string; by: 'km' | 'h'; max: number; tides?: boolean }
export interface Day { from: number; to: number; start: string; end: string; distance: number; time: number; gain: number; loss: number }
/** The overnight stops of a saved trip. `at` holds positions in the route's coords. */
export interface SavedTrip { start?: string; nights: { at: number; name?: string }[]; times: number[] }
export interface Camp { at: LngLat; name: string; /** metres off the route */ off: number; /** position in the route's coords */ i: number }

export const tripDefaults = (kind: string): TripPrefs => ({ on: false, ...(kind === 'motor' ? { by: 'h', max: 5 } : { by: 'km', max: kind === 'bike' ? 50 : kind === 'paddle' ? 20 : 15 }) });
/** Anything unreadable falls back to the default, so a half-typed number never breaks the plan. */
export const cleanMax = (v: string, by: 'km' | 'h', dflt: number) => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? Math.min(n, by === 'h' ? 24 : 1000) : dflt; };
export const runningDistance = (c: number[][]) => { const o = [0]; for (let i = 1; i < c.length; i++) o.push(o[i - 1] + dist(c[i - 1], c[i])); return o; };

/** Nights that really split the route, with `p` as the point each one is. The start never does, and the finish only does when the route loops on from it. */
export function nightsOf(points: RoutePoint[], stops: number[]) {
  return points.flatMap((p, i) => (p.night && i > 0 && i < stops.length - 1 ? [{ at: stops[i], name: p.name, p: i }] : []));
}
export function splitDays(coords: number[][], cum: number[], nights: { at: number; name?: string }[], timeAt: (i: number) => number): Day[] {
  const cuts = [{ at: 0, name: 'Start' }, ...nights.map((n, k) => ({ at: n.at, name: n.name || `Camp ${k + 1}` })), { at: coords.length - 1, name: 'Finish' }];
  return cuts.slice(1).map((c, k) => { const a = cuts[k]; return { from: a.at, to: c.at, start: a.name, end: c.name, distance: cum[c.at] - cum[a.at], time: timeAt(c.at) - timeAt(a.at), ...gainLoss(coords.slice(a.at, c.at + 1).map((q) => q[2] ?? NaN)) }; });
}
export const daysOfRoute = (r: RouteResult, points: RoutePoint[]) => splitDays(r.coords, runningDistance(r.coords), nightsOf(points, r.stops), (i) => r.clock[i]);
/** The same split for a saved trip, which keeps each day's time rather than one per position. */
export function daysOfSaved(s: Saved): Day[] {
  if (!s.trip) return [];
  return splitDays(s.coords, runningDistance(s.coords), s.trip.nights, () => 0).map((d, i) => ({ ...d, time: s.trip!.times[i] ?? 0 }));
}
export const overLimit = (d: Day, p: TripPrefs) => (p.by === 'km' ? d.distance / 1000 : d.time / 3600) > p.max * 1.005;

/** Turn-by-turn cues for one day, counted from where that day starts. */
export function dayCues(cues: Cue[], cum: number[], d: Day, at: LngLat): Cue[] {
  const a = cum[d.from], b = cum[d.to];
  return [...cues.filter((c) => c.dist >= a - 1 && c.dist < b - 1).map((c) => ({ ...c, dist: Math.max(0, c.dist - a) })), { text: `Arrive at ${d.end}`, at, dist: b - a }];
}

/** 'YYYY-MM-DD' plus whole days, worked out in UTC so a clock change can't skip or repeat a day. */
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const validDate = (s?: string | null): s is string => /^\d{4}-\d\d-\d\d$/.test(s ?? '') && Number.isFinite(Date.parse(`${s}T00:00Z`));
export const dayLabel = (iso: string) => new Date(`${iso}T00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Every place the route goes by a point: more than one on loops and there-and-back trips. */
export function passes(coords: number[][], cum: number[], at: LngLat, reach: number): { i: number; off: number }[] {
  const out: { i: number; off: number }[] = [], dy = reach / 110000, dx = dy / Math.cos((at[1] * Math.PI) / 180);
  for (let i = 0; i < coords.length; i++) {
    const c = coords[i]; if (Math.abs(c[1] - at[1]) > dy || Math.abs(c[0] - at[0]) > dx) continue;
    const off = dist(c, at); if (off > reach) continue;
    const l = out[out.length - 1];
    if (l && cum[i] - cum[l.i] < Math.max(1000, reach * 2)) { if (off < l.off) out[out.length - 1] = { i, off }; } else out.push({ i, off });
  }
  return out;
}

/**
 * Picks camps so that days stay within the limit, then so that there are few of them and they are even.
 * Where camps are too far apart it goes over by as little as it can: the caller shows which days those are.
 */
export function pickCamps(used: (i: number) => number, start: number, end: number, camps: Camp[], max: number, reach: number): Camp[] {
  const list = camps.filter((c) => c.i > start && c.i < end && used(c.i) - used(start) > max * .05 && used(end) - used(c.i) > max * .05).sort((a, b) => a.i - b.i);
  const stops = [start, ...list.map((c) => c.i), end], best = stops.map(() => Infinity), prev = stops.map(() => -1); best[0] = 0;
  const cost = (u: number) => (u > 1.005 ? 100 + 1000 * (u - 1) : 1 + .5 * (1 - u) ** 2);
  for (let j = 1; j < stops.length; j++) for (let k = 0; k < j; k++) {
    const v = best[k] + cost((used(stops[j]) - used(stops[k])) / max) + (j < stops.length - 1 ? .2 * (list[j - 1].off / reach) : 0);
    if (v < best[j]) { best[j] = v; prev[j] = k; }
  }
  const out: Camp[] = []; for (let k = prev[stops.length - 1]; k > 0; k = prev[k]) out.unshift(list[k - 1]);
  return out;
}

/** Adds overnight stops to the plan, each on the leg it falls on. A straight leg stays straight on both sides. */
export function insertNights(points: RoutePoint[], stops: number[], camps: Camp[], auto = false): RoutePoint[] {
  const legs = stops.length - 1, list = [...camps].sort((a, b) => a.i - b.i);
  const legOf = (i: number) => { let k = 0; while (k < legs - 1 && i >= stops[k + 1]) k++; return k; };
  return points.flatMap((p, k) => [p, ...list.filter((c) => legOf(c.i) === k).map((c): RoutePoint => ({ at: c.at, night: true, name: c.name, ...(auto && { auto }), ...(points[k + 1]?.straight && { straight: true }) }))]);
}

/** One route per day plus the camps, because other apps and GPS units have no idea of a trip. */
export function expandTrip(s: Saved): Saved[] {
  const days = daysOfSaved(s); if (days.length < 2) return [s];
  const base = { created: s.created, visible: s.visible };
  return [
    ...days.map((d, i): Saved => ({ ...base, id: `${s.id}-${i + 1}`, kind: s.kind, activity: s.activity, name: `${s.name}, day ${i + 1}`, note: [s.trip!.start && addDays(s.trip!.start, i), `${d.start} to ${d.end}`].filter(Boolean).join(': '), coords: s.coords.slice(d.from, d.to + 1), stats: { distance: d.distance, gain: d.gain, loss: d.loss, time: d.time } })),
    ...days.slice(0, -1).map((d, i): Saved => ({ ...base, id: `${s.id}-n${i + 1}`, kind: 'waypoint', type: 'camp', name: `Night ${i + 1}: ${d.end}`, coords: [s.coords[d.to]] })),
  ];
}
