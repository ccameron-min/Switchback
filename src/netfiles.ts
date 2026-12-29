import { appUrl } from './base';
import { lat2y, lon2x, type BBox, type LngLat } from './geo';
import { readOfficial, type OfficialTrail } from './official';

/** The road and trail network for BC and Alberta that is hosted with the app, cut into squares. Built by scripts/network.py. */
export const NET_Z = 9, MAIN: [number, number, number] = [0, 0, 0]; // main.bin, the bigger roads of both provinces, is kept as square 0/0/0
export interface NetIndex { date: string; /** bytes, points, ways */ main: number[]; files: Record<string, number[]> }
let index: Promise<NetIndex> | undefined;
export function netIndex(): Promise<NetIndex> {
  index ??= fetch(appUrl('net/index.json')).then((r) => { if (!r.ok) throw new Error(`Trail index: ${r.status}`); return r.json(); });
  index.catch(() => { index = undefined; }); return index;
}
export const netUrl = (z: number, x: number, y: number) => appUrl(z ? `net/${x}-${y}.bin` : 'net/main.bin');

/** The paddling network, built by scripts/water.py. It ships inside the app, so it always works offline. */
export const WATER_Z = 7;
let water: Promise<NetIndex> | undefined;
export function waterIndex(): Promise<NetIndex> { water ??= fetch(appUrl('water/index.json')).then((r) => { if (!r.ok) throw new Error(`Water index: ${r.status}`); return r.json(); }); water.catch(() => { water = undefined; }); return water; }
export const waterFile = (x: number, y: number) => fetch(appUrl(`water/${x}-${y}.pack`)).then((r) => { if (!r.ok) throw new Error(`Water data: ${r.status}`); return r.arrayBuffer(); });

/** Official trails that OpenStreetMap lacks. They ship inside the app too. */
let official: Promise<OfficialTrail[]> | undefined;
export function officialTrails(): Promise<OfficialTrail[]> { official ??= fetch(appUrl('data/official.json')).then(async (r) => { if (!r.ok) throw new Error(`Official trails: ${r.status}`); return readOfficial(await r.json()); }); official.catch(() => { official = undefined; }); return official; }

export interface Square { x: number; y: number }
export function squaresIn(i: NetIndex, [w, s, e, n]: BBox): Square[] {
  const out: Square[] = [];
  for (let x = Math.floor(lon2x(w, NET_Z)); x <= Math.floor(lon2x(e, NET_Z)); x++) for (let y = Math.floor(lat2y(n, NET_Z)); y <= Math.floor(lat2y(s, NET_Z)); y++) if (i.files[`${x}-${y}`]) out.push({ x, y });
  return out;
}
export function netSize(i: NetIndex, b: BBox) {
  const l = squaresIn(i, b).map((q) => i.files[`${q.x}-${q.y}`]); return { squares: l.length, bytes: l.reduce((a, f) => a + f[0], l.length ? i.main[0] : 0), ways: l.reduce((a, f) => a + f[2], 0) };
}

/**
 * Which squares to load for a route: everything around the points when that is small enough for a phone. Otherwise the
 * squares nearest the points and the line between them, with the main roads filling in the rest (`main`).
 */
export function squaresFor(i: NetIndex, points: LngLat[], budget: number, z = NET_Z): { squares: Square[]; main: boolean } {
  const P = points.map((p) => [lon2x(p[0], z), lat2y(p[1], z)]), xs = P.map((p) => p[0]), ys = P.map((p) => p[1]), pad = .35; // about 17 km
  // distance from a square to a point or leg, in squares; 0 when it is inside or within the padding
  const gap = (x: number, y: number, [px, py]: number[]) => Math.hypot(Math.max(x - px, 0, px - x - 1), Math.max(y - py, 0, py - y - 1));
  const all: (Square & { d: number; n: number })[] = [];
  for (let x = Math.floor(Math.min(...xs) - pad); x <= Math.floor(Math.max(...xs) + pad); x++) for (let y = Math.floor(Math.min(...ys) - pad); y <= Math.floor(Math.max(...ys) + pad); y++) {
    const f = i.files[`${x}-${y}`]; if (!f) continue;
    const at = Math.min(...P.map((p) => gap(x, y, p))); let leg = Infinity;
    for (let k = 1; k < P.length; k++) { const [a, b] = [P[k - 1], P[k]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 4)); for (let j = 0; j <= n; j++) leg = Math.min(leg, gap(x, y, [a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n])); }
    all.push({ x, y, n: f[1], d: at <= 0 ? -2 : at <= pad ? -1 + at : leg });
  }
  all.sort((a, b) => a.d - b.d); let used = 0; const squares = all.filter((q) => (q.d === -2 || used + q.n <= budget) && (used += q.n, true));
  return { squares: squares.map(({ x, y }) => ({ x, y })), main: squares.length < all.length };
}
