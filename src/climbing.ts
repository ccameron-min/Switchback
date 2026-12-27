import type { BBox } from './geo';
import { rows, type Overlay, type Props } from './overlay';
import { roundBox } from './sightings';

/*
 * Climbing areas from OpenBeta, whose climbing content (not photos) is in the public domain. Only names, places, counts, kinds and grades are read.
 * Many areas have no place of their own and carry their parent's, so areas on the same spot become one pin that lists them.
 */
const API = 'https://api.openbeta.io', KEEP = 6e5;
const KINDS: [string, string][] = [['sport', 'sport'], ['trad', 'trad'], ['tr', 'top rope'], ['bouldering', 'bouldering'], ['alpine', 'alpine'], ['ice', 'ice'], ['mixed', 'mixed'], ['snow', 'snow'], ['aid', 'aid'], ['deepwatersolo', 'deep water solo']];
export const climbsQuery = (b: BBox) => `{cragsWithin(filter:{bbox:[${b.join()}],zoom:14}){uuid area_name totalClimbs pathTokens metadata{lat lng} aggregate{byGrade{label count} byDiscipline{${KINDS.map(([k]) => `${k}{total}`).join(' ')}}}}}`;

export interface Grade { label: string; n: number }
/** How hard a grade is within its own scale. Slash grades and plus or minus fall between their neighbours. */
export function hard(g: string): { scale: 'rope' | 'boulder' | 'other'; at: number; group: string } {
  let m = /^5\.(\d+)(?:([a-d])(?:\/([a-d]))?)?([+-])?/i.exec(g);
  if (m) { const l = (c?: string) => (c ? c.toLowerCase().charCodeAt(0) - 96 : 0), a = m[2] ? (l(m[2]) + l(m[3] ?? m[2])) / 2 : 2.500; return { scale: 'rope', at: +m[1] * 10 + a + (m[4] === '+' ? 1 : m[4] === '-' ? -1 : 0), group: +m[1] < 7 ? '5.6 and under' : `5.${m[1]}` }; }
  if (/^(easy 5th|[34](th|rd))/i.test(g)) return { scale: 'rope', at: -10, group: '5.6 and under' };
  m = /^V-?(easy|b|\d+)(?:-(\d+))?([+-])?/i.exec(g);
  if (m) { const n = /^\d/.test(m[1]) ? +m[1] : -1; return { scale: 'boulder', at: n * 10 + (m[2] ? 5 : 0) + (m[3] === '+' ? 3 : m[3] === '-' ? -3 : 0), group: n < 0 ? 'V-easy' : `V${n}` }; }
  return { scale: 'other', at: 0, group: g };
}
const tidy = (s: string) => s.replace(/^v(?=\d|-)/, 'V');
/** Grades of one scale from easiest to hardest: the range as written, and a count for each step. */
export function spread(grades: Grade[], scale: 'rope' | 'boulder' | 'other'): { from: string; to: string; steps: Grade[] } | null {
  const l = grades.filter((g) => hard(g.label).scale === scale).sort((a, b) => hard(a.label).at - hard(b.label).at || a.label.localeCompare(b.label, undefined, { numeric: true })); if (!l.length) return null;
  const steps = new Map<string, number>(); for (const g of l) { const k = hard(g.label).group; steps.set(k, (steps.get(k) ?? 0) + g.n); }
  return { from: tidy(l[0].label), to: tidy(l[l.length - 1].label), steps: [...steps].map(([label, n]) => ({ label, n })) };
}

interface Area { id: string; name: string; n: number; path: string[]; at: [number, number]; grades: Grade[]; kinds: Record<string, number> }
const text = (s: unknown) => String(s ?? '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
export function readArea(x: any): Area | null {
  const lat = x?.metadata?.lat, lng = x?.metadata?.lng, name = text(x?.area_name), n = x?.totalClimbs;
  if (typeof lat !== 'number' || typeof lng !== 'number' || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (!lat && !lng) || !name || !(n > 0) || !/^[\da-f-]{36}$/i.test(x.uuid)) return null;
  const kinds: Record<string, number> = {}; for (const [k] of KINDS) { const t = x.aggregate?.byDiscipline?.[k]?.total; if (t > 0) kinds[k] = t; }
  return { id: x.uuid, name, n, path: Array.isArray(x.pathTokens) ? x.pathTokens.map(text) : [name], at: [+lng.toFixed(5), +lat.toFixed(5)], grades: (x.aggregate?.byGrade ?? []).filter((g: any) => g?.count > 0 && g.label && g.label !== 'Unknown').map((g: any) => ({ label: String(g.label), n: g.count })), kinds };
}
/** One pin for each spot. MapLibre only hands back flat values, so the lists are kept as text. */
export function toPins(areas: Area[]): GeoJSON.Feature[] {
  const spots = new Map<string, Area[]>(); for (const a of areas) { const k = a.at.join(); spots.set(k, [...(spots.get(k) ?? []), a]); }
  return [...spots].map(([k, l]) => {
    l.sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)); const add = (m: Record<string, number>, key: string, n: number) => { m[key] = (m[key] ?? 0) + n; }, grades: Record<string, number> = {}, kinds: Record<string, number> = {};
    for (const a of l) { for (const g of a.grades) add(grades, g.label, g.n); for (const [d, n] of Object.entries(a.kinds)) add(kinds, d, n); }
    let same = 0; const p = l[0].path; while (l.length > 1 && same < p.length && l.every((a) => a.path[same] === p[same])) same++; // the area they all belong to
    const path = l.length > 1 ? p.slice(0, same) : p, name = l.length > 1 ? path[path.length - 1] ?? l[0].name : l[0].name;
    return { type: 'Feature', geometry: { type: 'Point', coordinates: l[0].at }, properties: { _l: 'climbing', _c: 0, _k: k, name, n: l.reduce((t, a) => t + a.n, 0), where: path.slice(1, -1).reverse().join(', '), shut: l.some((a) => /\bclosed\b/i.test(a.path.join(' '))) ? 1 : 0, grades: JSON.stringify(grades), kinds: JSON.stringify(kinds), areas: JSON.stringify(l.map((a) => [a.id, a.name, a.n])) } };
  });
}
export const areaUrl = (id: string) => `https://openbeta.io/area/${id}`;
const plural = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'climb' : 'climbs'}`;
export function readPin(p: Props) {
  const grades: Grade[] = Object.entries(JSON.parse(p.grades) as Record<string, number>).map(([label, n]) => ({ label, n })), kinds = JSON.parse(p.kinds) as Record<string, number>;
  return { rope: spread(grades, 'rope'), boulder: spread(grades, 'boulder'), other: spread(grades, 'other'), none: Math.max(0, p.n - grades.reduce((t, g) => t + g.n, 0)), kinds: KINDS.filter(([k]) => kinds[k]).map(([k, name]) => `${kinds[k]} ${name}`), areas: (JSON.parse(p.areas) as [string, string, number][]).map(([id, name, n]) => ({ id, name, n })) };
}

const seen = new Map<string, { t: number; f: GeoJSON.Feature[] }>();
async function load(b: BBox, signal?: AbortSignal) {
  const box = roundBox(b), k = box.join(); let had = seen.get(k);
  if (!had || Date.now() - had.t > KEEP) {
    const limit = AbortSignal.timeout(30000), r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: climbsQuery(box) }), signal: signal ? AbortSignal.any([signal, limit]) : limit }), l = r.ok ? (await r.json()).data?.cragsWithin : null;
    if (!Array.isArray(l)) throw new Error(`OpenBeta: ${r.status}`);
    had = { t: Date.now(), f: toPins(l.map(readArea).filter((a): a is Area => !!a)) }; if (seen.size > 40) seen.delete(seen.keys().next().value!); seen.set(k, had);
  }
  const inside = (f: GeoJSON.Feature) => { const [x, y] = (f.geometry as GeoJSON.Point).coordinates; return x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]; };
  return { type: 'FeatureCollection' as const, features: had.f.filter(inside), fetched: had.t };
}

export const CLIMBING: Overlay = {
  id: 'climbing', group: 'Climbing', name: 'Climbing areas', about: 'Crags, boulders and ice, with the number of climbs and their grades, from OpenBeta. While this is on and you are online, the area you view is sent to OpenBeta.', area: 'BC + AB', geom: 'point', color: '#b4235a', icon: 'climb', minzoom: 8,
  url: API, fields: [], credit: '<a href="https://openbeta.io">Climbing: OpenBeta</a>', load,
  info: (p) => {
    const i = readPin(p), range = (what: string, s: ReturnType<typeof spread>) => s && `${what}: ${s.from === s.to ? s.from : `${s.from} to ${s.to}`}`;
    return { title: p.name, rows: rows(p.shut && 'CLOSED at some point, going by its OpenBeta name. Check before you go.', p.where && `In ${p.where}`, `${plural(p.n)}${i.areas.length > 1 ? ` in the ${i.areas.length} areas that share this pin` : ''}${i.kinds.length ? `: ${i.kinds.join(', ')}` : ''}`, range('Rope grades', i.rope), range('Boulder grades', i.boulder), range('Other grades', i.other), i.none > 0 && `${i.none === p.n ? 'No grades listed' : `${plural(i.none)} with no grade listed`}`),
      note: 'Written by volunteers. Access changes, and cliffs can close for nesting birds, so check locally before you climb.', link: i.areas.length === 1 ? areaUrl(i.areas[0].id) : undefined };
  },
};
