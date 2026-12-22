export type LngLat = [number, number];
/** west, south, east, north */
export type BBox = [number, number, number, number];
const R = 6371008.8, RAD = Math.PI / 180;

export function haversine(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const a = Math.sin(((lat2 - lat1) * RAD) / 2) ** 2 +
    Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lon2 - lon1) * RAD) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
export const dist = (a: ArrayLike<number>, b: ArrayLike<number>) => haversine(a[0], a[1], b[0], b[1]);

export function bearing(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const y = Math.sin((b[0] - a[0]) * RAD) * Math.cos(b[1] * RAD);
  const x = Math.cos(a[1] * RAD) * Math.sin(b[1] * RAD) -
    Math.sin(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos((b[0] - a[0]) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** Closest point on segment ab to p (local planar approximation). */
/** The point this many metres away in a direction, in degrees from north. */
export function destination([lon, lat]: LngLat, deg: number, m: number): LngLat {
  const r = Math.PI / 180, d = m / 6371008.8, b = deg * r, p = lat * r, q = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(b));
  return [lon + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(q)) / r, q / r];
}
/** Square metres inside a ring of points, on a sphere. */
export function ringArea(c: ArrayLike<number>[]): number {
  const r = Math.PI / 180; let a = 0; for (let i = 0; i < c.length; i++) { const p = c[i], q = c[(i + 1) % c.length]; a += (q[0] - p[0]) * r * (2 + Math.sin(p[1] * r) + Math.sin(q[1] * r)); } return Math.abs((a * 6371008.8 ** 2) / 2);
}
export function project(p: ArrayLike<number>, a: ArrayLike<number>, b: ArrayLike<number>) {
  const k = Math.cos(p[1] * RAD);
  const bx = (b[0] - a[0]) * k, by = b[1] - a[1], px = (p[0] - a[0]) * k, py = p[1] - a[1];
  const l2 = bx * bx + by * by;
  const t = l2 ? Math.max(0, Math.min(1, (px * bx + py * by) / l2)) : 0;
  const pt: LngLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return { t, pt, d: dist(p, pt) };
}

export const lon2x = (lon: number, z: number) => ((lon + 180) / 360) * 2 ** z;
export const lat2y = (lat: number, z: number) =>
  ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * 2 ** z;

export interface Tile { z: number; x: number; y: number }
export function tileRange(b: BBox, z: number) {
  const max = 2 ** z - 1, c = (v: number) => Math.max(0, Math.min(max, Math.floor(v)));
  return { x0: c(lon2x(b[0], z)), x1: c(lon2x(b[2], z)), y0: c(lat2y(b[3], z)), y1: c(lat2y(b[1], z)) };
}
export function countTiles(b: BBox, z0: number, z1: number): number {
  let n = 0;
  for (let z = z0; z <= z1; z++) { const r = tileRange(b, z); n += (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1); }
  return n;
}
/** Low zooms first, so a capped download degrades to less detail rather than a missing area. */
export function listTiles(b: BBox, z0: number, z1: number): Tile[] {
  const out: Tile[] = [];
  for (let z = z0; z <= z1; z++) {
    const r = tileRange(b, z);
    for (let x = r.x0; x <= r.x1; x++) for (let y = r.y0; y <= r.y1; y++) out.push({ z, x, y });
  }
  return out;
}
export function splitBBox(b: BBox, step: number): BBox[] {
  const nx = Math.max(1, Math.ceil((b[2] - b[0]) / step - 1e-9)), ny = Math.max(1, Math.ceil((b[3] - b[1]) / step - 1e-9));
  const w = (b[2] - b[0]) / nx, h = (b[3] - b[1]) / ny, out: BBox[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
    out.push([b[0] + i * w, b[1] + j * h, b[0] + (i + 1) * w, b[1] + (j + 1) * h]);
  return out;
}
/** Says which route points lie outside every downloaded area, or nothing if they are all covered. */
export function outsideText(points: LngLat[], areas: BBox[]): string {
  const out = points.flatMap(([x, y], i) => (areas.some((b) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) ? [] : [i + 1])); if (!out.length) return '';
  const who = out.length === points.length ? 'These points are' : out.length === 1 ? `Point ${out[0]} is` : `Points ${out.slice(0, -1).join(', ')} and ${out[out.length - 1]} are`;
  return `${who} outside your downloaded areas. Download the area to plan a route here.`;
}
export const bboxContains = (a: BBox, b: BBox) => a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3];
export function bboxAreaKm2(b: BBox) {
  const mid = (b[1] + b[3]) / 2;
  return (haversine(b[0], mid, b[2], mid) * haversine(b[0], b[1], b[0], b[3])) / 1e6;
}
export function lineLength(c: ArrayLike<number>[]) {
  let d = 0; for (let i = 1; i < c.length; i++) d += dist(c[i - 1], c[i]); return d;
}
/** Climb and descent, ignoring wiggles under `h` metres so DEM and GPS noise doesn't inflate totals. */
export function gainLoss(ele: number[], h = 5) {
  let gain = 0, loss = 0, ref = NaN;
  for (const e of ele) {
    if (!Number.isFinite(e)) continue;
    if (Number.isNaN(ref)) { ref = e; continue; }
    if (e - ref >= h) { gain += e - ref; ref = e; } else if (ref - e >= h) { loss += ref - e; ref = e; }
  }
  return { gain, loss };
}
/** Accepts "49.7, -123.1", "49.7N 123.1W" and degrees-minutes(-seconds). */
export function parseCoords(s: string): LngLat | null {
  if (/[a-df-mo-rt-vx-z]/i.test(s)) return null;
  const m = [...s.trim().matchAll(/([NSEW])?\s*(-?\d+(?:\.\d+)?)\s*°?\s*(?:(\d+(?:\.\d+)?)\s*['′])?\s*(?:(\d+(?:\.\d+)?)\s*["″])?\s*([NSEW])?/gi)];
  if (m.length !== 2) return null;
  const v = m.map((g) => {
    const hemi = (g[1] || g[5] || '').toUpperCase(), n = Math.abs(+g[2]) + (+(g[3] || 0)) / 60 + (+(g[4] || 0)) / 3600;
    return { hemi, n: g[2].startsWith('-') || hemi === 'S' || hemi === 'W' ? -n : n };
  });
  const swap = /[EW]/.test(v[0].hemi) || /[NS]/.test(v[1].hemi);
  const lat = swap ? v[1].n : v[0].n, lon = swap ? v[0].n : v[1].n;
  return Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? [lon, lat] : null;
}

/** Compact text form for the bundled boundary files: about a fifth of the size of plain coordinates, to 5 decimals. */
export function encodeLine(c: number[][]): string {
  let out = '', px = 0, py = 0;
  const put = (v: number) => { let n = v < 0 ? ~(v << 1) : v << 1; while (n >= 32) { out += String.fromCharCode((32 | (n & 31)) + 63); n >>>= 5; } out += String.fromCharCode(n + 63); };
  for (const p of c) { const x = Math.round(p[0] * 1e5), y = Math.round(p[1] * 1e5); put(x - px); put(y - py); px = x; py = y; }
  return out;
}
export function decodeLine(s: string): number[][] {
  const out: number[][] = []; let i = 0, x = 0, y = 0;
  const get = () => { let r = 0, shift = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << shift; shift += 5; } while (b >= 32); return r & 1 ? ~(r >>> 1) : r >>> 1; };
  while (i < s.length) { x += get(); y += get(); out.push([x / 1e5, y / 1e5]); }
  return out;
}
/** Even-odd test over every ring, so holes and multi-part shapes both work. */
export function inPolygon(g: GeoJSON.Geometry, [x, y]: number[]): boolean {
  const rings = g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : []; let hit = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit;
  return hit;
}
/**
 * The first of many points inside a shape. Same answer as `inPolygon` on each, but the edges are sorted into bands by
 * latitude first, so a long route against a province-wide zone with a huge outline doesn't freeze the page.
 */
export function firstInside(g: GeoJSON.Geometry, pts: number[][], b: BBox = geomBBox(g)): number[] | undefined {
  const near = pts.filter((p) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]); if (near.length < 8) return near.find((p) => inPolygon(g, p));
  const rings = g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : [], N = 1024, h = (b[3] - b[1]) / N || 1, bands: number[][][][] = [];
  const band = (y: number) => Math.max(0, Math.min(N - 1, Math.floor((y - b[1]) / h))), wanted = new Set(near.map((p) => band(p[1])));
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] !== r[j][1]) for (let k = band(Math.min(r[i][1], r[j][1])), e = band(Math.max(r[i][1], r[j][1])); k <= e; k++) if (wanted.has(k)) (bands[k] ??= []).push([r[i], r[j]]);
  return near.find(([x, y]) => { let hit = false; for (const [p, q] of bands[band(y)] ?? []) if (p[1] > y !== q[1] > y && x < ((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1]) + p[0]) hit = !hit; return hit; });
}
export function geomBBox(g: GeoJSON.Geometry): BBox {
  const b: BBox = [180, 90, -180, -90], walk = (c: any): void => { if (typeof c[0] === 'number') { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); } else c.forEach(walk); };
  walk((g as any).coordinates); return b;
}
