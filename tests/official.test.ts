import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dist, encodeLine, type LngLat } from '../src/geo';
import { squaresFor, type NetIndex } from '../src/netfiles';
import { addOfficial, OFFICIAL, officialInfo, officialTags, readOfficial, seasonText, trailsIn, type OfficialFile, type OfficialProps } from '../src/official';
import { buildNetwork, mergeNetworks, type Network, type OsmElement } from '../src/routing/network';
import { unpack } from '../src/routing/pack';
import { profileById, PROFILES } from '../src/routing/profiles';
import { Router, typeLabel } from '../src/routing/router';
import { DOWNLOADABLE, OVERLAYS } from '../src/sources';

const file = JSON.parse(readFileSync('public/data/official.json', 'utf8')) as OfficialFile, all = readOfficial(file), opts = { difficulty: 2 as const, avoidFerries: false, avoidHighways: false };
const index = JSON.parse(readFileSync('public/net/index.json', 'utf8')) as NetIndex;
async function load(pts: LngLat[], withOfficial = true) {
  const { squares } = squaresFor(index, pts, 900e3), nets = await Promise.all(squares.map(({ x, y }) => { const b = readFileSync(`public/net/${x}-${y}.bin`); return unpack(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer, x * 512 + y); }));
  const net = mergeNetworks(nets); return withOfficial ? addOfficial(net, trailsIn(all, squares, 9)) : net;
}
const M = 1 / 111320, way = (id: number, pts: number[][], tags: Record<string, string>): OsmElement => ({ type: 'way', id, tags, nodes: pts.map((_, i) => id * 100 + i), geometry: pts.map(([lon, lat]) => ({ lon, lat })) });
const made = (p: OfficialProps, line: number[][]) => readOfficial({ date: '', features: [{ p, t: 'LineString', c: encodeLine(line) }] });
const road = () => buildNetwork([[way(1, [[0, 0], [2000 * M, 0]], { highway: 'track' })]]), run = (net: Network, id: string, a: LngLat, b: LngLat) => new Router(net).route([{ at: a }, { at: b }], profileById(id), opts)[0];

describe('official trails', () => {
  it('meet the middle of a mapped way that they end beside', () => {
    const net = addOfficial(road(), made({ s: 'bc', n: 'Lost Trail' }, [[1000 * M, 40 * M], [1000 * M, 1500 * M]])), r = run(net, 'hike', [0, 0], [1000 * M, 1500 * M]);
    expect(r.distance).toBeGreaterThan(2480); expect(r.distance).toBeLessThan(2520); expect(r.offNetwork).toBe(0); expect(r.warnings[0].text).toMatch(/^1\.5 km on official trails not confirmed on the ground: Lost Trail\. Listed by Recreation Sites and Trails BC\./);
  });
  it('join where they cross a mapped way, and stay apart when too far or over a bridge', () => {
    const line = [[1000 * M, -900 * M], [1000 * M, 10 * M], [1000 * M, 900 * M]]; expect(run(addOfficial(road(), made({ s: 'ab', j: [1] }, line)), 'hike', [0, 0], [1000 * M, 900 * M]).distance).toBeLessThan(1920);
    expect(() => run(addOfficial(road(), made({ s: 'ab' }, [[1000 * M, 150 * M], [1000 * M, 1500 * M]])), 'hike', [0, 0], [1000 * M, 1500 * M])).not.toThrow(/undefined/);
    expect(addOfficial(road(), made({ s: 'ab' }, [[1000 * M, 150 * M], [1000 * M, 1500 * M]])).ways).toHaveLength(2);
    const bridge = buildNetwork([[way(1, [[0, 0], [2000 * M, 0]], { highway: 'track', bridge: 'yes' })]]); expect(addOfficial(bridge, made({ s: 'ab' }, [[1000 * M, 10 * M], [1000 * M, 1500 * M]])).ways).toHaveLength(2);
  });
  it('leave the mapped network as it was', () => {
    const net = addOfficial(road(), made({ s: 'bc' }, [[1000 * M, 40 * M], [1000 * M, 1500 * M]])), w = net.ways[0]; expect(w.id).toBe(1); expect(w.nodes).toHaveLength(3); expect(net.lon[w.nodes[1]]).toBeCloseTo(1000 * M, 5); expect(new Set(net.ids).size).toBe(net.ids.length); const plain = road(); expect(addOfficial(plain, [])).toBe(plain);
  });
  it('are only taken over a mapped trail when clearly better', () => {
    const net = () => buildNetwork([[way(1, [[0, 0], [500 * M, 400 * M], [1000 * M, 0]], { highway: 'path' })]]), t = made({ s: 'bc' }, [[0, 0], [1000 * M, 0]]), far = made({ s: 'bc' }, [[0, 0], [500 * M, -300 * M], [1000 * M, 0]]);
    expect(run(addOfficial(net(), far), 'hike', [0, 0], [1000 * M, 0]).warnings).toEqual([]); expect(run(addOfficial(buildNetwork([[way(1, [[0, 0], [500 * M, 900 * M], [1000 * M, 0]], { highway: 'path' })]]), t), 'hike', [0, 0], [1000 * M, 0]).distance).toBeLessThan(1100);
  });
  it('keep winter trails to winter activities and motors to trails named for them', () => {
    const can = (p: OfficialProps) => PROFILES.filter((x) => x.ride(officialTags(p), { ...opts, difficulty: 3 })).map((x) => x.id), motors = ['4x4', 'overland', 'moto', 'atv', 'car', 'snowmobile'];
    expect(can({ s: 'bc', u: 'sled' })).toEqual(['snowmobile']); expect(can({ s: 'bc', u: 'ski' })).toEqual(['skitour', 'xcski']); expect(can({ s: 'bc', u: 'snowshoe' })).toEqual(['skitour']);
    for (const u of [undefined, 'horse', 'bike']) expect(can({ s: 'bc', u }).filter((x) => motors.includes(x)), u).toEqual([]); expect(can({ s: 'bc' })).toEqual(expect.arrayContaining(['hike', 'backpack', 'horse', 'mtb']));
    expect(can({ s: 'bc', u: 'moto' }).filter((x) => motors.includes(x))).toEqual(['moto']); expect(can({ s: 'bc', u: 'ohv' }).filter((x) => motors.includes(x))).toEqual(['moto', 'atv']); expect(can({ s: 'bc' })).not.toContain('accessible');
    expect(['sled', 'ski', 'snowshoe', 'horse'].map((u) => typeLabel(officialTags({ s: 'bc', u })))).toEqual(['snowmobile trail', 'ski trail', 'winter trail', 'trail']);
  });
  it('explain what is and is not known', () => {
    expect(seasonText('sf')).toBe('spring and fall'); const i = officialInfo({ s: 'pc', n: 'Allenby Pass', x: 'suf' }); expect(i.rows).toEqual(['Listed by Parks Canada', 'Restricted in spring, summer and fall. Check with Parks Canada first.']); expect(i.note).toMatch(/not confirmed on the ground/);
    expect(officialInfo({ s: 'bc', r: 1 })).toMatchObject({ title: 'Unnamed official trail', rows: ['Listed by Recreation Sites and Trails BC', 'Land reserved for a trail. There may be nothing built.'] }); expect(officialInfo({ s: 'ab', u: 'sled' }).note).toMatch(/disappear in summer/);
  });
  it('from old maps give the year, and lose to a mapped trail sooner', () => {
    const i = officialInfo({ s: 'nr', y: 1977 }); expect(i).toMatchObject({ title: 'Unnamed trail from an old map', rows: ['On the federal topographic map, with data from 1977'] }); expect(i.note).toMatch(/Not confirmed since.*gone/); expect(officialInfo({ s: 'hi', n: 'Yukon Telegraph Trail' }).rows).toEqual(['Listed by BC Heritage Branch', 'Historic trail']);
    const net = () => buildNetwork([[way(1, [[0, 0], [500 * M, 550 * M], [1000 * M, 0]], { highway: 'path' })]]), go = (p: OfficialProps) => run(addOfficial(net(), made(p, [[0, 0], [1000 * M, 0]])), 'hike', [0, 0], [1000 * M, 0]);   // the mapped way is 1.49 times as long
    expect(go({ s: 'bc' }).distance).toBeLessThan(1010); expect(go({ s: 'nr', y: 1977 }).warnings).toEqual([]);
    expect(run(addOfficial(road(), made({ s: 'nr', y: 1977 }, [[1000 * M, 40 * M], [1000 * M, 1500 * M]])), 'hike', [0, 0], [1000 * M, 1500 * M]).warnings[0].text).toMatch(/Listed by Natural Resources Canada\. Some of it comes from map data as old as 1977 and may be gone\.$/);
  });
  it('ship inside the app, all in range and readable', () => {
    expect(OFFICIAL.file).toBe(true); expect(OVERLAYS).toContain(OFFICIAL); expect(DOWNLOADABLE).not.toContain(OFFICIAL); expect(new Set(file.features.map((f) => f.p.s))).toEqual(new Set(['bc', 'ab', 'pc', 'hi', 'nr'])); let km = 0;
    expect(file.features.every((f) => (f.p.s === 'nr') === (f.p.y! > 1940 && f.p.y! < 2020))).toBe(true);
    all.forEach((t, i) => {
      if (t.line.length < 2 || t.joins.some((j) => j < 0 || j >= t.line.length)) throw new Error(JSON.stringify(file.features[i].p));
      t.line.forEach(([x, y], k) => { if (x < -139.1 || x > -109.5 || y < 48.2 || y > 60.1) throw new Error(`${x},${y}`); if (k) { const d = dist(t.line[k - 1], t.line[k]); km += d / 1000; } });
      const p = officialInfo(file.features[i].p), s = [p.title, ...p.rows, p.note].join(); if (/undefined|NaN|null|false/.test(s)) throw new Error(s);
    });
    expect(km).toBeGreaterThan(9000); expect(km).toBeLessThan(16000);
  });
});
describe('routes on real official trails', () => {
  const named = (n: string) => all.filter((t) => t.tags.name === n).sort((a, b) => b.line.length - a.line.length)[0];
  for (const [n, act] of [["Peter's Creek", 'hike'], ['Tyrell Creek', 'hike'], ['Bull Mountain Motorcycle', 'moto'], ['Trapping Creek Horse Trails', 'horse']]) it(`uses ${n}`, async () => {
    const t = named(n); expect(t, n).toBeTruthy(); const a = t.line[0] as LngLat, b = t.line[t.line.length >> 1] as LngLat, r = run(await load([a, b]), act, a, b); expect(r.warnings.find((w) => w.kind === 'official')?.text, n).toContain(n); expect(r.offNetwork).toBeLessThan(60);
  }, 30000);
});
