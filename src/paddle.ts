import type { Overlay, Props } from './overlay.ts';
import { rows } from './overlay.ts';
import { dist, lineLength } from './geo.ts';

/** Rapids, waterfalls, dams, weirs and boat launches from OpenStreetMap. The whole of BC and Alberta ships with the app, see scripts/paddle.mjs. */
export const PADDLE_KINDS: Record<string, { name: string; icon: string; color: string }> = {
  dam: { name: 'Dam', icon: 'dam', color: '#9f1239' }, weir: { name: 'Weir', icon: 'dam', color: '#9f1239' }, falls: { name: 'Waterfall', icon: 'falls', color: '#6d28d9' },
  rapids: { name: 'Rapids', icon: 'rapids', color: '#c2570c' }, launch: { name: 'Boat launch', icon: 'boat', color: '#0f766e' }, private: { name: 'Private boat launch', icon: 'boat', color: '#64748b' },
};
type Tags = Record<string, string>;
export function paddleKind(t: Tags): string | null {
  const w = t.waterway; if (t.natural === 'beaver_dam' || /\bbeaver dam\b/i.test(t.name ?? '') || t.disused === 'yes') return null;
  if (w === 'dam' || w === 'weir' || w === 'rapids') return w; if (w === 'waterfall' || t.natural === 'waterfall') return 'falls';
  return t.leisure === 'slipway' || /put_in|egress/.test(t.whitewater ?? '') || t.canoe === 'put_in' ? (/^(private|no)$/.test(t.access ?? '') ? 'private' : 'launch') : null;
}
/** The details worth keeping, under short names since there are thousands. */
export function paddleProps(t: Tags): Props {
  const k = paddleKind(t)!, launch = k === 'launch' || k === 'private', yes = (v?: string) => /^(yes|designated)$/.test(v ?? ''), grade = [t['whitewater:rapid_grade'], t['whitewater:section_grade'], t.rapids].find((g) => /^[1-6IV][\dIV+\-; ]*$/.test(g ?? '')), high = /^(\d+(?:\.\d+)?) ?m?$/.exec(t.height ?? '')?.[1];
  const x: Props = { k, name: t.name, n: t.description?.slice(0, 300), url: [t.website, t.url].find((u) => /^https?:\/\//.test(u ?? '')), ...(k === 'rapids' && { g: grade }), ...((k === 'falls' || k === 'dam') && { h: high }), ...(k === 'falls' && t.intermittent === 'yes' && { dry: 1 }), ...((k === 'dam' || k === 'weir') && /unidentified/i.test(t.fixme ?? '') && { q: 1 }),
    ...(launch && { a: t.access, fee: t.charge || t.fee, s: t.surface?.replaceAll('_', ' '), tr: t.trailer === 'no' ? 0 : yes(t.trailer) ? 1 : undefined, w: t.leisure === 'slipway' ? undefined : /put_in;egress/.test(t.whitewater ?? '') ? 'both' : t.whitewater === 'egress' ? 'out' : 'in' }) };
  return Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined && v !== ''));
}

type XY = { lon: number; lat: number };
interface Element { type: string; id: number; lon?: number; lat?: number; bounds?: { minlon: number; minlat: number; maxlon: number; maxlat: number }; geometry?: (XY | null)[]; tags?: Tags }
interface Piece { tags: Tags; line?: number[][]; at: number[] }
const same = (a: number[], b: number[]) => a[0] === b[0] && a[1] === b[1];
/** The point halfway along a line. */
export function middle(l: number[][]): number[] {
  let left = lineLength(l) / 2; for (let i = 1; i < l.length; i++) { const d = dist(l[i - 1], l[i]); if (d >= left && d) { const f = left / d; return [0, 1].map((j) => l[i - 1][j] + (l[i][j] - l[i - 1][j]) * f); } left -= d; } return l[0];
}
/** One set of rapids is often drawn as several lines end to end. Joins them, but leaves places where channels split or meet. */
function join(all: Piece[]): Piece[] {
  const ends = new Map<string, Piece[]>(), key = (p: Piece, c: number[]) => `${paddleKind(p.tags)}/${p.tags.name ?? ''}/${c.join()}`, gone = new Set<Piece>(), lines = all.filter((p) => p.line);
  const tips = (p: Piece) => [p.line![0], p.line![p.line!.length - 1]]; for (const p of lines) for (const c of tips(p)) { const k = key(p, c); ends.set(k, [...(ends.get(k) ?? []), p]); }
  for (const [k, two] of ends) {
    if (two.length !== 2 || two[0] === two[1]) continue; const [a, b] = two, at = tips(a).find((c) => key(a, c) === k), a2 = at && (same(at, tips(a)[1]) ? a.line! : [...a.line!].reverse()), b2 = at && (same(at, tips(b)[0]) ? b.line! : [...b.line!].reverse()); if (!a2 || !b2) continue;
    const far = b2[b2.length - 1]; a.line = [...a2, ...b2.slice(1)]; a.tags = { ...b.tags, ...a.tags }; gone.add(b); const f = key(b, far); ends.set(f, (ends.get(f) ?? []).map((x) => (x === b ? a : x)));
  }
  return all.filter((p) => !gone.has(p));
}
/** Small enough to ship: short names, whole-number metres, and one pin where the same thing is mapped twice. */
export function compactPaddle(all: Element[]) {
  const seen = new Set<string>(), list: Piece[] = [], count: Record<string, number> = {};
  for (const e of all) {
    const id = e.type + e.id; if (!e.tags || !paddleKind(e.tags) || seen.has(id)) continue; seen.add(id);
    const g = e.type === 'way' ? (e.geometry ?? []).filter((p): p is XY => !!p).map((p) => [p.lon, p.lat]) : [], b = e.bounds, line = g.length > 1 && !same(g[0], g[g.length - 1]) ? g : undefined, at = e.lon !== undefined ? [e.lon, e.lat!] : b && [(b.minlon + b.maxlon) / 2, (b.minlat + b.maxlat) / 2];
    if (at) list.push({ tags: e.tags, line, at });
  }
  const type = (k: string) => (k === 'weir' ? 'dam' : k === 'private' ? 'launch' : k), cells = new Map<string, { c: number[]; p: Props }[]>(), out: { t: 'Point'; c: number[]; p: Props }[] = [];
  const rich = (p: Piece) => (p.tags.name ? 100 : 0) + Object.keys(paddleProps(p.tags)).length * 2 + +!!p.line;
  for (const p of join(list).sort((a, b) => rich(b) - rich(a))) {
    const long = p.line && lineLength(p.line), c = p.line ? middle(p.line) : p.at, q = paddleProps(p.tags), x = Math.floor(c[0] / .01), y = Math.floor(c[1] / .01);
    if (q.k === 'rapids' && long && long >= 30) q.l = Math.round(long / 10) * 10;
    let twin: { c: number[]; p: Props } | undefined; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) twin ??= cells.get(`${type(q.k)}${x + i},${y + j}`)?.find((o) => dist(o.c, c) < 30 && (!q.name || !o.p.name || q.name === o.p.name));
    if (twin) { twin.p.l ??= q.l; if (twin.p.l === undefined) delete twin.p.l; continue; }
    const f = { t: 'Point' as const, c: c.map((v) => Math.round(v * 1e5) / 1e5), p: q }, k = `${type(q.k)}${x},${y}`; cells.set(k, [...(cells.get(k) ?? []), f]); out.push(f); count[q.k] = (count[q.k] ?? 0) + 1;
  }
  return { features: out, count };
}

const WHO: Record<string, string> = { private: 'Private. Ask before using it.', no: 'Not open to the public', customers: 'For customers only', permit: 'A permit is needed', permissive: 'Open by permission of the owner' };
const length = (m: number) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`);
export function paddleInfo(p: Props) {
  const kind = PADDLE_KINDS[p.k], what = p.w ? { in: 'Put-in', out: 'Take-out', both: 'Put-in and take-out' }[p.w as string]! : kind.name, launch = p.k === 'launch' || p.k === 'private';
  return { title: p.name || what, link: p.url, rows: rows(p.name && !p.name.toLowerCase().includes(what.toLowerCase()) && what, p.q && "The mapper wasn't sure what this is", p.l && `About ${length(p.l)} long. The pin is at the middle, so the rapids start before it.`, p.g && `Grade on the map: ${String(p.g).replace(/\s*;\s*/g, ' or ')}`, p.h && `About ${p.h} m high`, p.dry && 'Can be dry for part of the year',
    WHO[p.a], p.tr === 1 ? 'Takes trailers' : p.tr === 0 && 'Hand launch only, no trailers', p.s && `Surface: ${p.s}`, p.fee && (p.fee === 'no' ? 'No fee' : p.fee === 'yes' ? 'There is a fee' : `Fee: ${p.fee}`), (p.k === 'dam' || p.k === 'weir') && 'Get out well upstream and carry around. The water below can trap a boat or a swimmer.', p.n),
    note: launch ? 'Mapped by volunteers. Check access and conditions before you go.' : 'Mapped by volunteers and from older government maps. Some hazards are missing, so scout from shore.' };
}
export const PADDLE: Overlay = {
  id: 'paddle', group: 'Rivers', name: 'Rapids, falls, dams and launches', about: 'From OpenStreetMap. A stretch with no pins can still have hazards, so scout from shore. Zoom in to see them.', area: 'BC + AB', geom: 'point', color: PADDLE_KINDS.rapids.color, minzoom: 7, file: true,
  legend: Object.entries(PADDLE_KINDS).filter(([k]) => k !== 'weir').map(([k, v]) => [v.color, k === 'dam' ? 'Dam or weir' : v.name]), url: '', fields: [], credit: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>', info: paddleInfo,
};
