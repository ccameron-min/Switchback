// Step 2 of 2 for the land ownership map: turns the parcels from land-fetch.mjs into map tiles in public/land.
// Usage: node --max-old-space-size=12000 scripts/land-build.mjs <cache folder>
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { GeoJSONVT } from '@maplibre/geojson-vt';
import { fromGeojsonVt } from '@maplibre/vt-pbf';
import { decodeLine } from '../src/geo.ts';

const dir = process.argv[2], OUT = 'public/land', Z0 = 8, Z1 = 12, { count, date } = JSON.parse(readFileSync(`${dir}/done.txt`));
const CLASS = { Private: 'private', 'Mixed Ownership': 'mixed', 'Local Government': 'local', Federal: 'federal', 'First Nations': 'nation', 'Crown Agency': 'agency' };
const area = (r) => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return s / 2; };
const inside = (r, [x, y]) => { let h = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) h = !h; return h; };

// Drops bends smaller than about 1.5 m, which the map could not show anyway
const thin = (r) => {
  if (r.length < 6) return r; const keep = new Uint8Array(r.length), k = Math.cos((r[0][1] * Math.PI) / 180), TOL = 1.35e-5 ** 2; keep[0] = keep[r.length - 1] = 1;
  let far = 0, fd = 0; r.forEach((p, i) => { const d = ((p[0] - r[0][0]) * k) ** 2 + (p[1] - r[0][1]) ** 2; if (d > fd) { fd = d; far = i; } }); keep[far] = 1;
  const go = [[0, far], [far, r.length - 1]];
  while (go.length) { const [a, b] = go.pop(), [ax, ay] = r[a], dx = (r[b][0] - ax) * k, dy = r[b][1] - ay, l = dx * dx + dy * dy; let m = 0, at = -1;
    for (let i = a + 1; i < b; i++) { const px = (r[i][0] - ax) * k, py = r[i][1] - ay, u = l ? Math.max(0, Math.min(1, (px * dx + py * dy) / l)) : 0, d = (px - u * dx) ** 2 + (py - u * dy) ** 2; if (d > m) { m = d; at = i; } }
    if (m > TOL) { keep[at] = 1; go.push([a, at], [at, b]); } }
  const o = r.filter((_, i) => keep[i]); return o.length >= 4 ? o : r;
};
// Small lots are merged with neighbours of the same kind, so towns draw as blocks. Larger parcels keep their own outline.
const MERGE_UNDER = 20000, features = [], cells = new Map(); let read = 0;
const add = (o, coordinates) => features.push({ type: 'Feature', properties: { o }, geometry: { type: 'Polygon', coordinates: coordinates.map(thin) } });
for (const f of readdirSync(dir)) {
  if (!f.endsWith('.json')) continue;
  for (const [owner, sqm, polys] of JSON.parse(readFileSync(`${dir}/${f}`))) {
    read++; const o = CLASS[owner] ?? 'unknown';
    for (const p of polys) {
      const rings = p.map((s) => decodeLine(s).map(([x, y]) => [Math.round(x * 1e5), Math.round(y * 1e5)])); // whole numbers, millionths of a degree
      const [x, y] = rings[0][0];
      if (sqm >= MERGE_UNDER) { add(o, rings.map((r) => r.map(([a, b]) => [a / 1e6, b / 1e6]))); continue; }
      const k = `${o}|${Math.floor(x / 50000)}|${Math.floor(y / 50000)}`; let c = cells.get(k); if (!c) cells.set(k, (c = []));
      rings.forEach((r, i) => c.push(area(r) > 0 === (i === 0) ? r : r.slice().reverse()));
    }
  }
}
if (read < count * .995) throw new Error(`Only ${read} of ${count} parcels are in the cache`);
console.log(read, 'parcels,', features.length, 'kept whole,', cells.size, 'cells to merge');

for (const [k, rings] of cells) {
  const o = k.split('|')[0], edges = new Map(), key = (p) => p[0] * 1e9 + p[1], at = new Map();
  // parcels can overlap, so repeated sides are kept: dropping one would leave a shape that never closes
  const dup = new Set(); for (const r of rings) { const id = r.map(key).sort().join(); if (dup.has(id)) continue; dup.add(id); for (let i = 1; i < r.length; i++) { const a = key(r[i - 1]), b = key(r[i]); if (a === b) continue; at.set(a, r[i - 1]); at.set(b, r[i]); const s = edges.get(a); s ? s.push(b) : edges.set(a, [b]); } }
  for (const [a, s] of edges) for (let i = s.length - 1; i >= 0; i--) { const back = edges.get(s[i]), j = back ? back.indexOf(a) : -1; if (j >= 0) { back.splice(j, 1); s.splice(i, 1); } } // a shared side, so drop it from both
  const outer = [], holes = [];
  for (const start of edges.keys()) while (edges.get(start)?.length) {
    const path = [start], seen = new Map([[start, 0]]); let cur = start;
    while (true) {
      const s = edges.get(cur); if (!s?.length) throw new Error('A shape did not close'); const n = s.pop();
      if (seen.has(n)) { const i = seen.get(n), loop = path.slice(i).map((q) => at.get(q)); loop.push(loop[0]); const w = area(loop); if (w > 0) outer.push(loop); else if (w < 0) holes.push(loop); for (const q of path.splice(i + 1)) seen.delete(q); cur = n; if (i === 0) break; }
      else { seen.set(n, path.length); path.push(n); cur = n; }
    }
  }
  const info = outer.map((r) => ({ rings: [r], a: area(r), b: r.reduce((m, p) => [Math.min(m[0], p[0]), Math.min(m[1], p[1]), Math.max(m[2], p[0]), Math.max(m[3], p[1])], [1e12, 1e12, -1e12, -1e12]) })).sort((p, q) => p.a - q.a);
  for (const r of holes) { const m = [(r[0][0] + r[1][0]) / 2, (r[0][1] + r[1][1]) / 2], a = -area(r); info.find((p) => p.a > a && m[0] >= p.b[0] && m[0] <= p.b[2] && m[1] >= p.b[1] && m[1] <= p.b[3] && inside(p.rings[0], m))?.rings.push(r); }
  for (const p of info) add(o, p.rings.map((r) => r.map(([x, y]) => [x / 1e6, y / 1e6])));
}
cells.clear(); console.log(features.length, 'shapes after merging');

rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
const X = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z), Y = (lat, z) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);
// One file per zoom 8 square, holding every tile under it
const groups = new Map();
for (const f of features) {
  let w = 999, s = 999, e = -999, n = -999; for (const [x, y] of f.geometry.coordinates[0]) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  const m = .03; for (let x = X(w - m, Z0); x <= X(e + m, Z0); x++) for (let y = Y(n + m, Z0); y <= Y(s - m, Z0); y++) { const k = `${x}-${y}`, g = groups.get(k); g ? g.push(f) : groups.set(k, [f]); }
}
let total = 0, tiles = 0; const index = [];
for (const [k, list] of groups) {
  const vt = new GeoJSONVT({ type: 'FeatureCollection', features: list }, { maxZoom: Z1, indexMaxZoom: Z0, indexMaxPoints: 0, extent: 4096, buffer: 64, tolerance: 2 }), [bx, by] = k.split('-').map(Number), dirs = {}, parts = []; let off = 0;
  for (let z = Z0; z <= Z1; z++) { const n = 2 ** (z - Z0); for (let x = bx * n; x < (bx + 1) * n; x++) for (let y = by * n; y < (by + 1) * n; y++) { const t = vt.getTile(z, x, y); if (!t?.features.length) continue; const b = fromGeojsonVt({ land: t }, { version: 2, extent: 4096 }); dirs[`${z}/${x}/${y}`] = [off, b.length]; parts.push(b); off += b.length; tiles++; } }
  if (!parts.length) continue;
  const head = Buffer.from(JSON.stringify(dirs)), len = Buffer.alloc(4); len.writeUInt32LE(head.length); const gz = gzipSync(Buffer.concat([len, head, ...parts]), { level: 9 });
  writeFileSync(`${OUT}/${k}.bin`, gz); index.push(k); total += gz.length;
}
writeFileSync(`${OUT}/index.json`, JSON.stringify({ date, files: index.sort() })); console.log(index.length, 'files,', tiles, 'tiles,', (total / 1e6).toFixed(1), 'MB');
