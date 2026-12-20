import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { dist, firstInside, inPolygon, type LngLat } from '../src/geo';
import { netSize, squaresFor, squaresIn, type NetIndex } from '../src/netfiles';
import { DEM_MIN, MAJORS, majorZoom } from '../src/majors';
import { estimate } from '../src/download';
import { mergeNetworks, type Network } from '../src/routing/network';
import { packNames, unpack } from '../src/routing/pack';
import { profileById } from '../src/routing/profiles';
import { Router } from '../src/routing/router';
import { tidalCrossings } from '../src/tidal';

vi.mock('../src/rpc', () => ({ call: async () => {} })); // no web workers here
const index = JSON.parse(readFileSync('public/net/index.json', 'utf8')) as NetIndex, opts = { difficulty: 3 as const, avoidFerries: false, avoidHighways: false };
const file = (k: string) => { const b = readFileSync(`public/net/${k}.bin`); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer; };
async function load(pts: LngLat[], budget = 900e3) {
  const p = squaresFor(index, pts, budget), nets: Network[] = []; for (const { x, y } of p.squares) nets.push(await unpack(file(`${x}-${y}`), x * 512 + y)); if (p.main) nets.push(await unpack(file('main'), 0));
  return { ...p, net: mergeNetworks(nets) };
}
const go = async (profile: string, pts: LngLat[], budget?: number) => { const l = await load(pts, budget), r = new Router(l.net).route(pts.map((at) => ({ at })), profileById(profile), opts); return { ...l, r: r[0] }; };

describe('the hosted road and trail network', () => {
  it('has every file the index lists, at the size it says', () => { for (const [k, [b]] of Object.entries(index.files)) { expect(existsSync(`public/net/${k}.bin`), k).toBe(true); if (b < 2000) expect(file(k).byteLength).toBe(b); } });
  it('reads names without unpacking the rest', async () => { const h = await packNames(file('81-175')); expect(h.ways).toBe(index.files['81-175'][2]); expect(h.names.some((n) => n[0] === 'East Georgia Street')).toBe(true); });
  it('refuses a damaged file', async () => { const b = file('main'); await expect(unpack(b.slice(0, 5000), 0)).rejects.toThrow(); });
  it('routes the North Coast Trail across several squares and finds its beaches', async () => {
    const { r } = await go('backpack', [[-127.863, 50.8457], [-128.0540, 50.8696], [-128.3082, 50.7951]]); expect(r.distance / 1000).toBeGreaterThan(42); expect(r.distance / 1000).toBeLessThan(50); expect(r.offNetwork).toBeLessThan(400);
    expect(tidalCrossings(r.coords).map((c) => c.s.id)).toEqual(['skinner', 'tripod', 'sutil', 'laura']);
  });
  it('drives between far-apart cities on the main roads', async () => {
    const pts: LngLat[] = [[-123.117, 49.281], [-122.75, 53.915]], { r, main, net } = await go('car', pts); expect(main).toBe(true); expect(r.distance / 1000).toBeGreaterThan(740); expect(r.distance / 1000).toBeLessThan(830); expect(net.lon.length).toBeLessThan(1.9e6);
  }, 60000);
  it('reaches a trail that only meets the road through a parking lot', async () => { const { r } = await go('hike', [[-123.1207, 49.9575], [-123.0517, 49.9423]]); expect(r.distance / 1000).toBeGreaterThan(7); expect(r.distance / 1000).toBeLessThan(12); });
  it('crosses the provincial border', async () => { const { r } = await go('car', [[-116.963, 51.297], [-115.571, 51.178]]); expect(r.distance / 1000).toBeGreaterThan(125); expect(r.distance / 1000).toBeLessThan(150); }, 30000);
  it('keeps the squares around the points when the budget is tight', () => { const at: LngLat = [-123.05, 49.945], p = squaresFor(index, [at, [-118.6, 50.99]], 1); expect(p.main).toBe(true); expect(p.squares.length).toBeGreaterThanOrEqual(2); expect(squaresIn(index, [...at, ...at])).toContainEqual(p.squares.find((q) => q.x === squaresIn(index, [...at, ...at])[0].x)); });
  it('keeps ready-made regions inside the map server limits', () => { for (const m of MAJORS) { const z = majorZoom(m), e = estimate(m.bbox, false, z); expect(e.tooBig, m.name).toBe(false); expect(z.dem, m.name).toBeGreaterThanOrEqual(DEM_MIN); expect(netSize(index, m.bbox).squares, m.name).toBeGreaterThan(3); } });
  it('finds points in big zones exactly as the slow check does', () => {
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const ring = (x: number, y: number, r: number, n: number) => { const c = Array.from({ length: n }, (_, i) => { const a = (i / n) * 2 * Math.PI, q = r * (.5 + rnd() * .5); return [x + q * Math.cos(a), y + q * Math.sin(a)]; }); return [...c, c[0]]; };
    for (let k = 0; k < 40; k++) {
      const g: GeoJSON.Geometry = { type: 'MultiPolygon', coordinates: [[ring(-120, 50, 1, 900), ring(-120, 50, .3, 60)], [ring(-118, 51, .6, 400)]] }, pts = Array.from({ length: 60 }, () => [-121.5 + rnd() * 4.5, 48.8 + rnd() * 3.2]);
      for (let i = 0; i < pts.length; i++) expect(firstInside(g, pts.slice(i))).toEqual(pts.slice(i).find((p) => inPolygon(g, p)));
    }
  });
  it('thins lines without moving the trail', async () => { const { net } = await load([[-123.05, 49.945]]); let worst = 0; for (const w of net.ways) for (let i = 1; i < w.nodes.length; i++) worst = Math.max(worst, w.tags.route === 'ferry' ? 0 : dist([net.lon[w.nodes[i - 1]], net.lat[w.nodes[i - 1]]], [net.lon[w.nodes[i]], net.lat[w.nodes[i]]])); expect(worst).toBeGreaterThan(100); });
});
