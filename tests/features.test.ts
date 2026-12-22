import { describe, expect, it } from 'vitest';
import { cleanSaved, merge, pack, unpack, type Backup } from '../src/backup';
import type { Saved } from '../src/db';
import { destination, dist, inPolygon, ringArea, type LngLat } from '../src/geo';
import { MODES, modeOf, withMode } from '../src/modes';
import { fitSize } from '../src/photos';
import { PROFILES } from '../src/routing/profiles';
import { TOPICS } from '../src/rules';
import { overlayById } from '../src/sources';
import { ahead, compass, cone, readWind, spread } from '../src/wind';

const at: LngLat = [-123, 50];
describe('measuring', () => {
  it('goes the right way and distance', () => {
    const n = destination(at, 0, 1000), e = destination(at, 90, 1000); expect(dist(at, n)).toBeCloseTo(1000, 0); expect(dist(at, e)).toBeCloseTo(1000, 0);
    expect(n[1]).toBeGreaterThan(50); expect(n[0]).toBeCloseTo(-123, 6); expect(e[0]).toBeGreaterThan(-123);
  });
  it('gets the area of a 1 km square, whichever way round it is drawn', () => {
    const e = destination(at, 90, 1000), n = destination(at, 0, 1000), sq = [at, e, [e[0], n[1]], n]; expect(ringArea(sq) / 1e6).toBeCloseTo(1, 2); expect(ringArea([...sq].reverse()) / 1e6).toBeCloseTo(1, 2);
  });
});
describe('map modes', () => {
  const L = { base: 'map' as const, hillshade: true, contours: true, slope: false, terrain: false, poi: true, overlays: ['bc_fsr'] };
  it('only use layers, activities and rule topics that exist', () => { for (const m of MODES) { for (const o of m.overlays) expect(overlayById(o), o).toBeTruthy(); expect(new Set(m.overlays).size).toBe(m.overlays.length); expect(PROFILES.some((p) => p.id === m.profile), m.profile).toBe(true); expect(TOPICS.some((t) => t.id === m.topic)).toBe(true); } });
  it('are recognized until something changes', () => { for (const m of MODES) { const l = withMode(L, m); expect(modeOf(l)).toBe(m); expect(modeOf({ ...l, overlays: l.overlays.slice(1) })).not.toBe(m); } expect(modeOf(L)).toBeUndefined(); expect(L.overlays).toEqual(['bc_fsr']); });
  it('keep fire closures in every summer mode', () => { for (const m of MODES.filter((x) => x.id !== 'winter')) expect(m.overlays).toEqual(expect.arrayContaining(['bc_fires', 'bc_evac', 'bc_area'])); });
});
describe('wind', () => {
  const now = 1.8e12, s = now / 1000, j = { hourly: { time: [s - 7200, s, s + 3600], wind_speed_10m: [5, 15, null], wind_gusts_10m: [9, 30, 9], wind_direction_10m: [0, 270, 10] } };
  it('reads the forecast, skips gaps and hours that have passed', () => { const w = readWind(j, at, now); expect(w.hours).toHaveLength(2); expect(ahead(w, now)).toEqual([{ t: now, speed: 15, gust: 30, from: 270 }]); expect(() => readWind({}, at)).toThrow(); });
  it('names directions', () => { expect([0, 44, 90, 200, 270, 350, 360, -45].map(compass)).toEqual(['north', 'northeast', 'east', 'south', 'west', 'north', 'north', 'northwest']); });
  it('points the cone downwind', () => {
    const g = cone(at, { t: 0, speed: 15, gust: 20, from: 270 }).geometry; // from the west, so it drifts east
    expect(inPolygon(g, destination(at, 90, 500))).toBe(true); expect(inPolygon(g, destination(at, 270, 500))).toBe(false); expect(inPolygon(g, destination(at, 0, 500))).toBe(false); expect(spread(3)).toBeGreaterThan(spread(30));
  });
});
describe('photos', () => { it('shrink without changing shape, and never grow', () => { expect(fitSize(4000, 3000, 1600)).toEqual([1600, 1200]); expect(fitSize(800, 600, 1600)).toEqual([800, 600]); expect(fitSize(9000, 2, 320)).toEqual([320, 1]); }); });
describe('backup', () => {
  const wp = (id: string, o: Partial<Saved> = {}): Saved => ({ id, kind: 'waypoint', name: 'Camp', created: 100, visible: true, coords: [[-123, 50]], ...o });
  const full = (saved: unknown[], o = {}): Backup => ({ app: 'switchback', v: 1, made: 5, saved: saved as Saved[], photos: {}, settings: {}, areas: [], ...o });
  it('comes back the same', async () => {
    const route: Saved = { id: 'r1', kind: 'route', name: 'Trip <b>', created: 1, updated: 2, visible: false, coords: [[-123, 50, 10], [-123.1, 50, 20], [-123.2, 50]], activity: 'hike', points: [{ at: [-123, 50] }, { at: [-123.2, 50], straight: true }], loop: true, stats: { distance: 1, gain: 2, loss: 3, time: 4 }, trip: { start: '2027-07-01', nights: [{ at: 1, name: 'Lake' }], times: [2, 2] } };
    const b = await unpack(await pack(full([wp('a', { photos: ['p1'], type: 'camp', tags: ['hunt'], note: 'x' }), route], { photos: { p1: ['AAAA', 'BBBB'], stray: ['AAAA', 'BBBB'] } })));
    expect(JSON.parse(JSON.stringify(b.saved))).toEqual([wp('a', { photos: ['p1'], type: 'camp', tags: ['hunt'], note: 'x' }), route]); expect(b.photos).toEqual({ p1: ['AAAA', 'BBBB'] });
  });
  it('turns away other files and newer versions', async () => { for (const x of ['', 'hello', '{}', '[1]', 'null']) await expect(unpack(new Blob([x]))).rejects.toThrow('not a Switchback backup'); await expect(unpack(await pack(full([], { v: 2 })))).rejects.toThrow('newer version'); });
  it('drops damaged items and unknown values', () => {
    for (const x of [null, {}, wp('../x'), wp('a', { coords: [] }), wp('a', { coords: [[200, 5]] }), { ...wp('a'), kind: 'evil' }, { ...wp('a'), kind: 'track' }]) expect(cleanSaved(x)).toBeNull();
    const c = cleanSaved({ ...wp('a'), name: 5, type: 'constructor', tags: ['hunt', 'nope'], stats: { distance: 'x' }, photos: ['ok', 'a/b', 3], extra: 1 })!; expect(c.name).toBe('Unnamed'); expect(c.type).toBeUndefined(); expect(c.tags).toEqual(['hunt']); expect(c.stats).toBeUndefined(); expect(c.photos).toEqual(['ok']); expect(c).not.toHaveProperty('extra');
  });
  it('never replaces something newer', () => {
    const m = merge([wp('a', { updated: 500 }), wp('b', { updated: 200 }), wp('c')], [wp('a', { updated: 300 }), wp('b', { updated: 300 }), wp('c'), wp('d')]); expect(m.add.map((s) => s.id)).toEqual(['d']); expect(m.update.map((s) => s.id)).toEqual(['b']); expect(m.same).toBe(2);
  });
});
