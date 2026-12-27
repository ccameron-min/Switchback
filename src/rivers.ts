import type { BBox } from './geo';
import { rows, type Overlay, type Props } from './overlay';

/*
 * River gauges from Environment and Climate Change Canada and its partners. Readings come every five minutes or so, usually within two hours,
 * straight from the gauge and unchecked. The level is a height on that gauge's own scale, so it is never shown as a depth.
 */
const API = 'https://api.weather.gc.ca/collections', HOUR = 36e5, KEEP = 5 * 60e3, ROWS = 10000, GRID = .5;
/** Older than this and a reading no longer says what the river is doing. */
export const STALE = 6 * HOUR;
interface Row { n: string; name: string; at: [number, number]; t: number; flow: number | null; level: number | null; sym?: string }
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export function readRow(f: any): Row | null {
  const p = f?.properties, c = f?.geometry?.coordinates, t = Date.parse(p?.DATETIME ?? ''); if (!p || !/^\w{7}$/.test(p.STATION_NUMBER) || !Array.isArray(c) || num(c[0]) === null || num(c[1]) === null) return null;
  return { n: p.STATION_NUMBER, name: title(p.STATION_NAME ?? p.STATION_NUMBER), at: [c[0], c[1]], t: Number.isFinite(t) ? t : 0, flow: num(p.DISCHARGE), level: num(p.LEVEL), sym: p.DISCHARGE_SYMBOL_EN || p.LEVEL_SYMBOL_EN || undefined };
}
const SMALL = /^(near|at|the|above|below|of|and|to|on|in|from)$/;
/** Gauge names come in capitals. */
export const title = (s: string) => s.trim().toLowerCase().split(/\s+/).map((w, i) => (i && SMALL.test(w) ? w : w.replace(/^\d+[a-z]$/, (x) => x.toUpperCase()).replace(/(^|[-(/.])([a-z])/g, (_, a, b) => a + b.toUpperCase()))).join(' ');

/** The reading nearest to a time, no more than `slack` away from it. */
const nearest = (l: Row[], t: number, slack: number) => l.reduce<Row | null>((a, r) => (Math.abs(r.t - t) <= slack && (!a || Math.abs(r.t - t) < Math.abs(a.t - t)) ? r : a), null);
/** One pin for each gauge, with its last reading and what it read about 3 and 24 hours earlier. */
export function toGauges(list: Row[], recent: Row[], day: Row[]): GeoJSON.Feature[] {
  const by = new Map<string, Row[]>(), add = (r: Row) => { const l = by.get(r.n); if (l) l.push(r); else by.set(r.n, [r]); }; for (const r of [...recent, ...day]) if (r.t && (r.flow !== null || r.level !== null)) add(r);
  const cut = day.reduce((a, r) => Math.max(a, r.t), 0), all = new Map([...recent, ...list].map((r) => [r.n, r]));
  return [...all.values()].map((s) => {
    const l = by.get(s.n) ?? [], now = l.reduce<Row | null>((a, r) => (r.t > (a?.t ?? cut) ? r : a), null), before = now && nearest(l, now.t - 3 * HOUR, HOUR), yday = now && nearest(l, now.t - 24 * HOUR, .75 * HOUR);
    return { type: 'Feature', geometry: { type: 'Point', coordinates: s.at }, properties: { _l: 'rivers', _c: 0, _k: s.n, name: s.name, t: now?.t ?? 0, ...(now && { flow: now.flow, level: now.level, ...(now.sym && { sym: now.sym }) }), ...(before && { t3: before.t, flow3: before.flow, level3: before.level }), ...(yday && { flow24: yday.flow, level24: yday.level }) } };
  });
}
export type Trend = 'up' | 'down' | 'flat' | 'none';
/** Rising or falling means a change in flow of 5% or more, or 2 cm where only the level is measured. */
export function trend(p: Props): Trend {
  if (!p.t || !p.t3) return 'none'; const f = num(p.flow), f3 = num(p.flow3), l = num(p.level), l3 = num(p.level3);
  if (f !== null && f3 !== null) { const d = f - f3; return Math.abs(d) < Math.max(.05 * Math.max(f3, 0), .005) ? 'flat' : d > 0 ? 'up' : 'down'; }
  if (l !== null && l3 !== null) { const d = l - l3; return Math.abs(d) < .0195 ? 'flat' : d > 0 ? 'up' : 'down'; } return 'none';
}
/** Sets each pin's arrow. An old reading gets none, since the river may be doing something else by now. */
export const withPins = (l: GeoJSON.Feature[], now = Date.now()) => l.map((f) => ({ ...f, properties: { ...f.properties, pin: now - f.properties!.t < STALE ? trend(f.properties!) : 'none' } }));
/** One of each gauge from several copies, keeping whichever was read last. */
export function newest(l: GeoJSON.Feature[]): GeoJSON.Feature[] { const m = new Map<string, GeoJSON.Feature>(); for (const f of l) { const h = m.get(f.properties!._k); if (!h || f.properties!.t >= h.properties!.t) m.set(f.properties!._k, f); } return [...m.values()]; }

async function read(what: 'hydrometric-realtime' | 'hydrometric-stations', q: Record<string, string>, signal?: AbortSignal, pages = 1): Promise<Row[]> {
  const out: Row[] = [];
  for (let p = 0; p < pages; p++) {
    const r = await fetch(`${API}/${what}/items?${new URLSearchParams({ f: 'json', limit: String(ROWS), offset: String(p * ROWS), ...q })}`, { signal }), l = r.ok ? (await r.json()).features : null; if (!Array.isArray(l)) throw new Error(`River gauges: ${r.status}`);
    for (const x of l) { const y = readRow(x); if (y) out.push(y); } if (l.length < ROWS) break;
  }
  return out;
}
const FIELDS = 'STATION_NUMBER,STATION_NAME,DATETIME,LEVEL,DISCHARGE,LEVEL_SYMBOL_EN,DISCHARGE_SYMBOL_EN', iso = (t: number) => new Date(t).toISOString().slice(0, 19) + 'Z';
const seen = new Map<string, { t: number; f: GeoJSON.Feature[] }>();
async function load(b: BBox, signal?: AbortSignal) {
  const box = [Math.floor(b[0] / GRID), Math.floor(b[1] / GRID), Math.ceil(b[2] / GRID), Math.ceil(b[3] / GRID)].map((v) => v * GRID).join(), now = Date.now(); let had = seen.get(box);
  if (!had || now - had.t > KEEP) {
    const span = (from: number, to: number) => read('hydrometric-realtime', { bbox: box, datetime: `${iso(now - from * HOUR)}/${iso(now - to * HOUR)}`, sortby: '-DATETIME', properties: FIELDS }, signal, 3);
    const [list, recent, day] = await Promise.all([read('hydrometric-stations', { bbox: box, REAL_TIME: '1', STATUS_EN: 'Active', properties: 'STATION_NUMBER,STATION_NAME' }, signal), span(6, 0), span(28, 24)]);
    had = { t: now, f: toGauges(list, recent, day) }; if (seen.size > 30) seen.delete(seen.keys().next().value!); seen.set(box, had);
  }
  const inside = (f: GeoJSON.Feature) => { const [x, y] = (f.geometry as GeoJSON.Point).coordinates; return x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]; };
  return { type: 'FeatureCollection' as const, features: had.f.filter(inside), fetched: had.t };
}
export interface Past { t: number; v: number }
/** Two days of flow at one gauge, or of level where flow isn't measured. */
export async function history(n: string, signal?: AbortSignal): Promise<{ of: 'flow' | 'level'; past: Past[] }> {
  const now = Date.now(), l = (await read('hydrometric-realtime', { STATION_NUMBER: n, datetime: `${iso(now - 48 * HOUR)}/${iso(now)}`, sortby: 'DATETIME', properties: FIELDS }, signal)).sort((a, b) => a.t - b.t);
  const of = l.filter((r) => r.flow !== null).length * 2 >= l.length ? 'flow' : 'level'; return { of, past: l.filter((r) => r.t && r[of] !== null).map((r) => ({ t: r.t, v: r[of]! })) };
}

export const amount = (v: number, of: 'flow' | 'level') => (of === 'flow' ? `${(+v.toPrecision(3)).toLocaleString(undefined, { maximumFractionDigits: 3 })} m³/s` : `${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`);
export function ago(ms: number): string { const m = Math.max(0, Math.round(ms / 6e4)), say = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'} ago`; return m < 90 ? say(m, 'minute') : m < 48 * 60 ? say(Math.round(m / 60), 'hour') : say(Math.round(m / 1440), 'day'); }
export function gaugeInfo(p: Props, now = Date.now()) {
  const link = `https://wateroffice.ec.gc.ca/report/real_time_e.html?stn=${p._k}`; if (!p.t) return { title: p.name, rows: ['No reading in the last 6 hours. The gauge may be frozen, being repaired or out of contact.'], link };
  const f = num(p.flow), l = num(p.level), of = f !== null ? 'flow' : 'level', was = num(p[`${of}3`]), yday = num(p[`${of}24`]), d = trend(p), hours = Math.round((p.t - p.t3) / HOUR), old = now - p.t >= STALE, when = new Date(p.t).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return { title: p.name, link, rows: rows(old && `OLD reading, from ${ago(now - p.t)}. The river may be very different now.`, f !== null ? `Flow: ${amount(f, 'flow')}` : 'Flow is not measured here', l !== null && `Level on this gauge: ${amount(l, 'level')}`,
    was !== null && d !== 'none' && `${{ up: 'Rising', down: 'Falling', flat: 'Steady' }[d]}${old ? ' at the time' : ''}: ${amount(was, of)} ${hours} ${hours === 1 ? 'hour' : 'hours'} earlier`, yday !== null && `A day earlier: ${amount(yday, of)}`, `Read ${when}, ${ago(now - p.t)}`, p.sym && `Marked by the operator: ${p.sym}`),
    note: "Straight from the gauge and not yet checked. The level is a height on this gauge, not the water's depth, and ice can throw it off. It can't tell you whether the river is safe." };
}

export const RIVERS: Overlay = {
  id: 'rivers', group: 'Rivers', name: 'River levels and flow', about: 'Live gauges on rivers and some lakes. Arrows show rising or falling water. Readings you have seen or saved stay on this device, marked with their age.', area: 'BC + AB', geom: 'point', color: '#0b63a5', minzoom: 8, live: true,
  url: API, fields: [], credit: '<a href="https://eccc-msc.github.io/open-data/en/licence/">River gauges. Data Source: Environment and Climate Change Canada</a>', load, info: (p) => gaugeInfo(p),
};
