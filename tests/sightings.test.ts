import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanSorts, readSighting, roundBox, SIGHTINGS, sightingsIn, sightingsUrl, SORT_IDS, SORTS_FIRST } from '../src/sightings';
import { DOWNLOADABLE } from '../src/sources';

const bear = { id: 5, observed_on: '2026-09-26', obscured: false, location: '49.7776848997,-123.1236068997', public_positional_accuracy: 20, license_code: 'cc-by', user: { login: 'sam', name: null }, taxon: { name: 'Ursus americanus', preferred_common_name: 'American Black Bear' } };
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
describe('sightings', () => {
  it('ask only for confirmed, openly licensed ones in public places', () => {
    const q = new URL(sightingsUrl('fungi', [-123.5, 49, -123, 49.5], 2)).searchParams; expect(Object.fromEntries(q)).toMatchObject({ quality_grade: 'research', license: 'cc0,cc-by', geoprivacy: 'open', taxon_geoprivacy: 'open', captive: 'false', taxon_id: '47170', without_taxon_id: '54743', page: '2', swlng: '-123.5', nelat: '49.5' });
    const birds = new URL(sightingsUrl('bird', [0, 0, 1, 1])).searchParams; expect(birds.get('without_taxon_id')).toBe(new URL(sightingsUrl('fowl', [0, 0, 1, 1])).searchParams.get('taxon_id'));
  });
  it('are read with their credit', () => {
    const f = readSighting(bear, 'game')!; expect((f.geometry as GeoJSON.Point).coordinates).toEqual([-123.12361, 49.77768]); const i = SIGHTINGS.info(f.properties!);
    expect(i.title).toBe('American Black Bear'); expect(i.rows).toContain('Ursus americanus'); expect(i.rows).toContain('By sam, CC BY 4.0'); expect(i.rows.join()).toContain('20 m'); expect(i.link).toBe('https://www.inaturalist.org/observations/5'); expect(i.note).toContain('Rules');
    expect(SIGHTINGS.info(readSighting({ ...bear, taxon: { name: 'Boletus edulis' }, public_positional_accuracy: null }, 'fungi')!.properties!)).toMatchObject({ title: 'Boletus edulis', note: expect.stringContaining('Never eat') });
  });
  it('are dropped when hidden, vague, closed or broken', () => { for (const bad of [{ obscured: true }, { obscured: undefined }, { public_positional_accuracy: 5000 }, { license_code: 'cc-by-nc' }, { license_code: null }, { location: null }, { location: '95,10' }, { taxon: null }, { id: 'x' }]) expect(readSighting({ ...bear, ...bad }, 'game')).toBeNull(); expect(readSighting(null, 'game')).toBeNull(); });
  it('use a steady box while the map moves a little', () => { const a = roundBox([-123.41, 49.61, -123.02, 49.9]), b = roundBox([-123.40, 49.62, -123.01, 49.91]); expect(a).toEqual(b); expect(a[0]).toBeLessThanOrEqual(-123.41); expect(a[2]).toBeGreaterThanOrEqual(-123.01); });
  it('keep only known sorts', () => { expect(cleanSorts(['fish', 'x', 'game'])).toEqual(['game', 'fish']); expect(cleanSorts([])).toEqual([]); expect(cleanSorts(null)).toEqual(SORTS_FIRST); expect(DOWNLOADABLE).toContain(SIGHTINGS); });
  it('go out one at a time, remember a view, and read more pages for a saved area', async () => {
    vi.useFakeTimers({ now: 1e12 }); const at: number[] = [], full = Array.from({ length: 200 }, (_, i) => ({ ...bear, id: i + 1 }));
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { at.push(Date.now()); const p = Number(new URL(u).searchParams.get('page')); return { ok: true, status: 200, json: async () => ({ results: p === 1 ? full : [{ ...bear, id: 999 }] }) }; }));
    const box: [number, number, number, number] = [-124, 49, -123.5, 49.4], all = SIGHTINGS.load!(box); await vi.advanceTimersByTimeAsync(60000); expect((await all).features).toHaveLength(201 * SORT_IDS.length);
    expect(at).toHaveLength(2 * SORT_IDS.length); for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(1200);
    const n = at.length, a = sightingsIn('fish', box); await vi.advanceTimersByTimeAsync(3000); await a; await sightingsIn('fish', box); expect(at).toHaveLength(n + 1);
    const stop = new AbortController(), first = sightingsIn('game', box), gone = expect(sightingsIn('bird', box, stop.signal)).rejects.toBeTruthy(); stop.abort(); await vi.advanceTimersByTimeAsync(3000); await gone; await first; expect(at).toHaveLength(n + 2); // the cancelled one never went out
  });
  it('wait a minute when asked to slow down', async () => {
    vi.useFakeTimers({ now: 2e12 }); let n = 0; vi.stubGlobal('fetch', async () => (n++ ? { ok: true, status: 200, json: async () => ({ results: [] }) } : { ok: false, status: 429 }));
    await expect(sightingsIn('bird', [1, 1, 2, 2])).rejects.toThrow('429'); const next = sightingsIn('bird', [1, 1, 2, 2]); await vi.advanceTimersByTimeAsync(50000); expect(n).toBe(1); await vi.advanceTimersByTimeAsync(11000); expect(await next).toEqual([]);
  });
});
