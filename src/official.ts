import { decodeLine, dist, lat2y, lon2x, project, type LngLat } from './geo.ts';
import { rows, type Overlay, type Props } from './overlay.ts';
import type { Network, Tags, Way } from './routing/network.ts';

/*
 * Trails that governments list and OpenStreetMap doesn't have. All of them ship with the app, see scripts/official.py.
 * Nobody has checked them on the ground for this app, so the map, the details and every route that uses one say so.
 */
export type Agency = 'bc' | 'ab' | 'pc' | 'hi' | 'nr';
/** Short names, since there are thousands: name, source, use when the name says it, reserved only, seasons with limits, positions that cross a mapped way, year of the topographic map data. */
export interface OfficialProps { n?: string; s: Agency; u?: string; r?: 1; x?: string; j?: number[]; y?: number }
export interface OfficialFile { date: string; features: { p: OfficialProps; t: 'LineString'; c: string }[] }

export const AGENCY: Record<Agency, string> = { bc: 'Recreation Sites and Trails BC', ab: 'Government of Alberta', pc: 'Parks Canada', hi: 'BC Heritage Branch', nr: 'Natural Resources Canada' };
const USES: Record<string, string> = { moto: 'Named as a motorcycle trail', ohv: 'Named as an off-road vehicle trail', sled: 'Named as a snowmobile trail', snowshoe: 'Named as a snowshoe trail', ski: 'Named as a ski trail', winter: 'Named as a winter trail', horse: 'Named as a horse trail', bike: 'Named as a mountain bike trail' };
export const WINTER = ['sled', 'snowshoe', 'ski', 'winter'];
const SEASONS: Record<string, string> = { w: 'winter', s: 'spring', u: 'summer', f: 'fall' };
export const seasonText = (x: string) => { const l = [...x].map((k) => SEASONS[k]).filter(Boolean); return l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}` : l[0] ?? ''; };

export function officialInfo(p: Props) {
  return { title: p.n || (p.y ? 'Unnamed trail from an old map' : 'Unnamed official trail'), rows: rows(p.y ? `On the federal topographic map, with data from ${p.y}` : `Listed by ${AGENCY[p.s as Agency]}`, p.s === 'hi' && 'Historic trail', USES[p.u], p.r && 'Land reserved for a trail. There may be nothing built.', p.x && `Restricted in ${seasonText(p.x)}. Check with Parks Canada first.`),
    note: `${p.y ? 'Not confirmed since, and not on OpenStreetMap. It may be overgrown, moved, closed or gone.' : 'Official record, not confirmed on the ground, and not on OpenStreetMap. It may be faint, overgrown or closed.'}${WINTER.includes(p.u) ? ' Many winter trails cross water or swamp and disappear in summer.' : ''}` };
}
export const OFFICIAL: Overlay = {
  id: 'official', group: 'Roads, places and land', name: 'Official trails', about: 'Trails on government lists that the main map lacks. Not confirmed on the ground. Blue ones are named for winter use. Faint ones, in BC parks, come from old topographic maps.', area: 'BC + AB', geom: 'line', color: '#4d7c0f', minzoom: 8, file: true,
  paint: ['match', ['get', 'u'], WINTER, '#3b82c4', '#4d7c0f'], label: ['step', ['zoom'], '', 12, ['coalesce', ['get', 'n'], '']], legend: [['#4d7c0f', 'Trail'], ['#3b82c4', 'Winter trail']],
  url: '', fields: [], credit: 'Official trails: Open Government Licence - British Columbia, Alberta and Canada', info: officialInfo,
};

/** Routing tags. A winter trail has no `highway`, so only winter activities use it. Motors need a trail named for them. */
export function officialTags(p: OfficialProps): Tags {
  const t: Tags = { official: p.s, ...(p.n && { name: p.n }), ...(p.r && { reserve: 'yes' }), ...(p.x && { limits: p.x }), ...(p.y && { mapped: String(p.y) }) };
  if (p.u === 'sled') return { ...t, snowmobile: 'designated' }; if (p.u === 'ski') return { ...t, 'piste:type': 'nordic' }; if (p.u === 'snowshoe' || p.u === 'winter') return { ...t, 'piste:type': 'skitour' };
  return { ...t, highway: 'path', ...(p.u === 'moto' && { motorcycle: 'designated' }), ...(p.u === 'ohv' && { ohv: 'designated' }), ...(p.u === 'horse' && { horse: 'designated' }), ...(p.u === 'bike' && { bicycle: 'designated' }) };
}

export interface OfficialTrail { tags: Tags; line: number[][]; joins: number[] }
export const readOfficial = (f: OfficialFile): OfficialTrail[] => f.features.map(({ p, c }) => { const line = decodeLine(c); return { tags: officialTags(p), line, joins: [0, ...(p.j ?? []), line.length - 1] }; });
/** The trails that pass through any of these squares. */
export function trailsIn(all: OfficialTrail[], squares: { x: number; y: number }[], z: number): OfficialTrail[] {
  const want = new Set(squares.map((q) => `${q.x}-${q.y}`)); return all.filter((t) => t.line.some(([x, y]) => want.has(`${Math.floor(lon2x(x, z))}-${Math.floor(lat2y(y, z))}`)));
}

/** An end or a crossing this close to a mapped way meets it. The official lines are often a few tens of metres off. */
export const REACH = 60;
const CELL = .0025, NO_JOIN = /^(motorway|trunk)/, WAY0 = -1e6, NODE0 = -1e15;
const crossable = (t: Tags) => !!t.highway && !NO_JOIN.test(t.highway) && (t.bridge ?? 'no') === 'no' && (t.tunnel ?? 'no') === 'no';
/**
 * Adds official trails to a network and ties them in: where one ends at or crosses a mapped way, that way gets a point there and
 * a short link leads to it. Official trails share exact positions where they meet each other.
 */
export function addOfficial(net: Network, trails: OfficialTrail[]): Network {
  if (!trails.length) return net;
  const lon = Array.from(net.lon), lat = Array.from(net.lat), ids = Array.from(net.ids), flags = Array.from(net.flags), ele = Array.from(net.ele), extra: Way[] = [], at = new Map<string, number>(), ties = new Map<number, Tags>(); let fresh = 0;
  const node = (p: ArrayLike<number>) => { lon.push(p[0]); lat.push(p[1]); ids.push(NODE0 - fresh++); flags.push(0); ele.push(NaN); return lon.length - 1; };
  const way = (tags: Tags, nodes: number[]) => { extra.push({ id: WAY0 - extra.length, tags, nodes: Int32Array.from(nodes) }); };
  for (const t of trails) { const n = t.line.map((p) => { const k = p.join(); let i = at.get(k); if (i === undefined) at.set(k, i = node(p)); return i; }); way(t.tags, n); for (const j of t.joins) if (!ties.has(n[j])) ties.set(n[j], t.tags); }
  // each tie is listed in the cells around it, so one pass over the network finds what is close
  const cells = new Map<string, number[]>(); for (const i of ties.keys()) { const x = Math.floor(lon[i] / CELL), y = Math.floor(lat[i] / CELL); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const k = `${x + a},${y + b}`, l = cells.get(k); if (l) l.push(i); else cells.set(k, [i]); } }
  const rowsY = new Set([...cells.keys()].map((k) => +k.split(',')[1])), best = new Map<number, { d: number; way: number; seg: number; t: number; pt: LngLat }>();
  net.ways.forEach((w, wi) => {
    if (!crossable(w.tags)) return;
    for (let s = 1; s < w.nodes.length; s++) {
      const a = w.nodes[s - 1], b = w.nodes[s], y0 = Math.floor(Math.min(lat[a], lat[b]) / CELL), y1 = Math.floor(Math.max(lat[a], lat[b]) / CELL), x0 = Math.floor(Math.min(lon[a], lon[b]) / CELL), x1 = Math.floor(Math.max(lon[a], lon[b]) / CELL);
      for (let y = y0; y <= y1; y++) if (rowsY.has(y)) for (let x = x0; x <= x1; x++) for (const i of cells.get(`${x},${y}`) ?? []) { const q = project([lon[i], lat[i]], [lon[a], lat[a]], [lon[b], lat[b]]); if (q.d <= REACH && q.d < (best.get(i)?.d ?? Infinity)) best.set(i, { d: q.d, way: wi, seg: s, t: q.t, pt: q.pt as LngLat }); }
    }
  });
  const cuts = new Map<number, { seg: number; t: number; node: number }[]>();
  for (const [i, b] of best) {
    const w = net.ways[b.way], ends = [w.nodes[b.seg - 1], w.nodes[b.seg]], on = ends.find((n) => dist([lon[n], lat[n]], b.pt) < 3); let to = on;
    if (to === undefined) { to = node(b.pt); const l = cuts.get(b.way), c = { seg: b.seg, t: b.t, node: to }; if (l) l.push(c); else cuts.set(b.way, [c]); }
    way({ ...ties.get(i)!, link: 'yes' }, [i, to]);
  }
  const ways = net.ways.map((w, wi) => {
    const c = cuts.get(wi); if (!c) return w; c.sort((a, b) => a.seg - b.seg || a.t - b.t); const n: number[] = []; let k = 0;
    w.nodes.forEach((x, s) => { while (k < c.length && c[k].seg === s) n.push(c[k++].node); n.push(x); }); return { ...w, nodes: Int32Array.from(n) };
  });
  return { ways: [...ways, ...extra], ids: Float64Array.from(ids), lon: Float64Array.from(lon), lat: Float64Array.from(lat), ele: Float32Array.from(ele), flags: Uint8Array.from(flags) };
}
