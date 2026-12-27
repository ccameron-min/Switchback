import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLIMBING, hard, readArea, readPin, spread, toPins } from '../src/climbing';
import { DOWNLOADABLE, OPT_IN } from '../src/sources';

const id = (n: number) => `39dd68da-c608-55cd-b46a-${String(n).padStart(12, '0')}`;
const raw = (n: number, o: object = {}) => ({ uuid: id(n), area_name: `Wall ${n}`, totalClimbs: 6, pathTokens: ['Canada', 'British Columbia', 'Squamish', `Wall ${n}`], metadata: { lat: 49.66841 + n / 100, lng: -123.16594 }, aggregate: { byGrade: [{ label: '5.10b', count: 2 }, { label: '5.9', count: 1 }, { label: 'v2', count: 2 }, { label: 'Unknown', count: 1 }], byDiscipline: { sport: { total: 3 }, bouldering: { total: 2 }, ice: { total: 1 }, trad: null } }, ...o });
const pin = (...l: object[]) => toPins(l.map((x) => readArea(x)!));
afterEach(() => vi.unstubAllGlobals());
describe('climbing areas', () => {
  it('put grades in order', () => {
    const order = (l: string[]) => [...l].sort((a, b) => hard(a).at - hard(b).at);
    const rope = ['Easy 5th', '5.0', '5.6', '5.8-', '5.8', '5.8+', '5.9', '5.10a', '5.10a/b', '5.10b', '5.10c', '5.10d', '5.11a', '5.12a', '5.15b']; expect(order([...rope].reverse())).toEqual(rope);
    const boulder = ['V-easy', 'v0-', 'v0', 'v0+', 'V0-1', 'v1', 'v2-3', 'v3', 'v9', 'v10', 'v14-15']; expect(order([...boulder].reverse())).toEqual(boulder);
    expect(['5.10a/b', '5.4', 'v2-3', 'V-easy', '4th', '6a+'].map((g) => hard(g).group)).toEqual(['5.10', '5.6 and under', 'V2', 'V-easy', '5.6 and under', '6a+']); expect(hard('6a+').scale).toBe('other');
  });
  it('group grades without losing any', () => { const s = spread([{ label: '5.10b', n: 2 }, { label: '5.10+', n: 1 }, { label: '5.9', n: 4 }, { label: 'v1', n: 9 }], 'rope')!; expect(s).toEqual({ from: '5.9', to: '5.10+', steps: [{ label: '5.9', n: 4 }, { label: '5.10', n: 3 }] }); expect(spread([], 'rope')).toBeNull(); });
  it('say how many climbs, what kind and how hard', () => {
    const f = pin(raw(1))[0], i = CLIMBING.info(f.properties!); expect(f.geometry).toEqual({ type: 'Point', coordinates: [-123.16594, 49.67841] });
    expect(i).toMatchObject({ title: 'Wall 1', link: `https://openbeta.io/area/${id(1)}`, rows: ['In Squamish, British Columbia', '6 climbs: 3 sport, 2 bouldering, 1 ice', 'Rope grades: 5.9 to 5.10b', 'Boulder grades: V2', '1 climb with no grade listed'] });
    expect(CLIMBING.info(pin(raw(2, { totalClimbs: 3, aggregate: { byGrade: [{ label: 'Unknown', count: 3 }], byDiscipline: { ice: { total: 3 } } } }))[0].properties!).rows).toContain('No grades listed');
  });
  it('join areas that share a spot, under the area they belong to', () => {
    const at = { lat: 49.3, lng: -117.7 }, l = pin(raw(1, { metadata: at }), raw(2, { metadata: at, totalClimbs: 9 }), raw(3)); expect(l).toHaveLength(2); const p = l[0].properties!, i = readPin(p);
    expect(p.name).toBe('Squamish'); expect(p.n).toBe(15); expect(i.areas.map((a) => a.n)).toEqual([9, 6]); expect(i.rope!.steps).toEqual([{ label: '5.9', n: 2 }, { label: '5.10', n: 4 }]); expect(CLIMBING.info(p).link).toBeUndefined(); expect(CLIMBING.info(p).rows[0]).toBe('In British Columbia'); expect(CLIMBING.info(p).rows[1]).toMatch(/^15 climbs in the 2 areas that share this pin: /);
  });
  it('flag areas whose name says closed', () => { const i = CLIMBING.info(pin(raw(1, { area_name: 'Kamloops Bouldering **AREA CLOSED**', pathTokens: ['Canada', 'British Columbia', 'Kamloops Bouldering **AREA CLOSED**'] }))[0].properties!); expect(i.title).toBe('Kamloops Bouldering AREA CLOSED'); expect(i.rows[0]).toMatch(/^CLOSED/); expect(CLIMBING.info(pin(raw(1))[0].properties!).rows.join()).not.toContain('CLOSED'); });
  it('drop broken and empty ones', () => { for (const bad of [{ metadata: null }, { metadata: { lat: 0, lng: 0 } }, { metadata: { lat: 95, lng: 1 } }, { totalClimbs: 0 }, { area_name: ' ' }, { uuid: 'x"/' }]) expect(readArea(raw(1, bad))).toBeNull(); expect(readArea(null)).toBeNull(); expect(readArea(raw(1, { aggregate: null, pathTokens: null }))).toMatchObject({ grades: [], path: ['Wall 1'] }); });
  it('load a box once, keep to its edges, and report trouble', async () => {
    const f = vi.fn(async (_u: string, _o: RequestInit) => ({ ok: true, status: 200, json: async () => ({ data: { cragsWithin: [raw(1), raw(2, { metadata: { lat: 49.9, lng: -123.16 } })] } }) })); vi.stubGlobal('fetch', f);
    const got = await CLIMBING.load!([-123.3, 49.6, -123.1, 49.7]); expect(got.features.map((x) => x.properties!.name)).toEqual(['Wall 1']); await CLIMBING.load!([-123.29, 49.61, -123.1, 49.7]); expect(f).toHaveBeenCalledTimes(1); expect(String(f.mock.calls[0][1].body)).toContain('cragsWithin');
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({ errors: [{}] }) })); await expect(CLIMBING.load!([10, 10, 11, 11])).rejects.toThrow('OpenBeta'); expect(DOWNLOADABLE).toContain(CLIMBING); expect(OPT_IN).toContain('climbing');
  });
});
