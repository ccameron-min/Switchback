import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { MODES } from '../src/modes';
import { WATER_Z, squaresFor, type NetIndex } from '../src/netfiles';
import { mergeNetworks, type Network } from '../src/routing/network';
import { unpack } from '../src/routing/pack';
import { paddleMode, PROFILES, profileById } from '../src/routing/profiles';
import { Router } from '../src/routing/router';

type Tags = Record<string, string>; type D = 1 | 2 | 3;
const p = profileById('paddle'), O = (difficulty: D) => ({ difficulty, avoidFerries: false, avoidHighways: false }), at = (i: number, y = 0): [number, number] => [-123 + i * .005, 50 + y]; // about 357 m apart
/** Ways as [tags, points], where the same point joins them. */
function net(...ways: [Tags, [number, number][]][]): Network {
  const ix = new Map<string, number>(), lon: number[] = [], lat: number[] = [], w = ways.map(([tags, c], id) => ({ id: id + 1, tags, nodes: Int32Array.from(c, (q) => { const k = q.join(); let n = ix.get(k); if (n === undefined) { ix.set(k, n = lon.length); lon.push(q[0]); lat.push(q[1]); } return n; }) }));
  return { ways: w, ids: Float64Array.from(lon, (_, i) => i + 1), lon: Float64Array.from(lon), lat: Float64Array.from(lat), ele: new Float32Array(lon.length).fill(NaN), flags: new Uint8Array(lon.length) };
}
const go = (n: Network, a: [number, number], b: [number, number], d: D) => new Router(n).route([{ at: a }, { at: b }], p, O(d))[0];
const river: Tags = { water: 'river', name: 'Test River' }, falls = { ...river, hz: 'falls', hzname: 'Big Falls' }, rapids = { ...river, hz: 'rapids', grade: '2;3' };
const past = (hz: Tags): [Tags, [number, number][]][] => [[river, [at(0), at(1)]], [hz, [at(1), at(2)]], [river, [at(2), at(3)]]];
const trail = (portage: string): [Tags, [number, number][]] => [{ highway: 'path', portage, name: 'Falls Trail' }, [at(1), at(1.5, .001), at(2)]];

describe('paddling', () => {
  it('carries around a hazard on a mapped trail, and says how sure it is', () => {
    const r = go(net(...past(falls), trail('yes')), at(0), at(3), 1); expect(r.carries).toHaveLength(1); expect(r.carries![0]).toMatchObject({ kind: 'yes', name: 'Falls Trail' }); expect(r.warnings).toEqual([]); expect(r.surfaces.map((s) => s.name).sort()).toEqual(['Portage', 'River']);
    expect(r.cues.map((c) => c.text)).toEqual(['Paddle Test River', expect.stringMatching(/^Take out and carry \d+ m on Falls Trail$/), 'Paddle Test River', 'Arrive']);
    const m = go(net(...past(falls), trail('maybe')), at(0), at(3), 1); expect(m.carries![0].kind).toBe('maybe'); expect(m.warnings[0].text).toMatch(/^Possible portage, not confirmed/);
  });
  it('never paddles through falls, dams or weirs, at any setting', () => {
    for (const hz of ['falls', 'dam', 'weir', 'tunnel']) for (const d of [2, 3] as D[]) { const r = go(net(...past({ ...river, hz })), at(0), at(3), d); expect(r.carries![0].kind).toBe('rough'); expect(r.warnings[0].text).toMatch(/^No trail is mapped around/); expect(paddleMode({ ...river, hz }, O(d), false)).toBe('rough'); }
    expect(() => go(net(...past(falls)), at(0), at(3), 1)).toThrow('No mapped water or portage');
  });
  it('never slips past a hazard with a straight line, and warns about ones you draw', () => {
    const R = new Router(net(...past(falls))); expect(() => R.route([{ at: at(.2) }, { at: at(2.2) }], p, O(1))).toThrow(); expect(() => R.route([{ at: at(0) }, { at: at(1.9) }], p, O(1))).toThrow('No mapped water or portage');
    expect(R.route([{ at: at(.5) }, { at: at(2.5), straight: true }], p, O(1))[0].warnings[0].text).toMatch(/^Straight line of \d+ m, not checked/);
  });
  it('runs rapids only downstream and only when asked to', () => {
    const n = net(...past(rapids)); expect(() => go(n, at(0), at(3), 1)).toThrow(); expect(go(n, at(0), at(3), 2).carries![0].hazards).toEqual(['rapids']);
    const r = go(n, at(0), at(3), 3); expect(r.carries).toEqual([]); expect(r.warnings[0].text).toBe('Rapids to run: on Test River, grade 2 or 3. Scout from shore first.');
    const up = go(n, at(3), at(0), 3); expect(up.carries![0].kind).toBe('rough'); expect(up.warnings.some((w) => w.text.startsWith('Upstream on Test River'))).toBe(true); expect(up.time).toBeGreaterThan(r.time * 2);
  });
  it('keeps nearer to shore at lower settings', () => {
    const lake = (open: string): Tags => ({ water: 'lake', name: 'Long Lake', ...(open && { open }) }), n = net([lake('1300'), [at(0), at(4)]], [lake(''), [at(0), at(1, .01), at(3, .01), at(4)]]);
    expect(go(n, at(0), at(4), 1).distance).toBeGreaterThan(1500); const r = go(n, at(0), at(4), 3); expect(r.distance).toBeLessThan(1500); expect(r.warnings[0].text).toContain('over 300 m from shore: Long Lake');
  });
  it('counts climb on carries only', () => { const n = net(...past(falls), trail('yes')); n.ele.set([10, 40, 30, 90, 35].slice(0, n.ele.length)); const r = go(n, at(0), at(3), 1), c = r.carries![0], e = r.coords.slice(c.from, c.to + 1).map((q) => q[2]); expect(r.gain).toBeLessThanOrEqual(Math.max(...e) - Math.min(...e)); });
  it('stays off private portages, and other activities stay off the water', () => { expect(p.ride({ highway: 'path', portage: 'yes', access: 'private' }, O(3))).toBeNull(); for (const q of PROFILES) if (q !== p) expect(q.ride(river, O(3)), q.id).toBeNull(); expect(p.ride({ highway: 'path' }, O(3))).toBeNull(); });
});

it('draws an icon for every map mode', () => { const ui = readFileSync('src/ui.ts', 'utf8'); for (const m of MODES) expect(ui, m.id).toMatch(new RegExp(`\\b${m.icon}: '`)); });

describe('the paddling network that ships', () => {
  let R: Router; const ix: NetIndex = JSON.parse(readFileSync('public/water/index.json', 'utf8'));
  const pts: [number, number][] = [[-121.336, 53.26], [-121.2346, 53.2701], [-120.9403, 53.2156], [-120.9335, 53.0543], [-121.1871, 53.084], [-121.3099, 53.1788], [-121.3602, 53.2301]];
  beforeAll(async () => { const l = squaresFor(ix, pts, 900e3, WATER_Z).squares; R = new Router(mergeNetworks(await Promise.all(l.map(async ({ x, y }) => { const d = readFileSync(`public/water/${x}-${y}.pack`); return unpack(d.buffer.slice(d.byteOffset, d.byteOffset + d.length) as ArrayBuffer, x * 512 + y); })))); });
  it('goes all the way around the Bowron Lakes on mapped portages', () => {
    const r = R.route(pts.map((q) => ({ at: q })), p, O(1))[0]; expect(r.distance / 1000).toBeGreaterThan(105); expect(r.distance / 1000).toBeLessThan(125); expect(r.carries!.length).toBeGreaterThanOrEqual(7); expect(r.carries!.every((c) => c.kind === 'yes')).toBe(true);
    const names = r.cues.map((c) => c.text).join(); for (const n of ['Indianpoint Lake', 'Isaac Lake', 'Lanezi Lake', 'Babcock Lake', 'Spectacle Lakes', 'Bowron Lake']) expect(names).toContain(n);
  });
  it('fits comfortably on a phone', () => { for (const [k, f] of Object.entries(ix.files)) expect(f[0], k).toBeLessThan(700e3); expect(Object.values(ix.files).reduce((a, f) => a + f[0], 0)).toBeLessThan(20e6); });
});
