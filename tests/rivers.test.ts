import { afterEach, describe, expect, it, vi } from 'vitest';
import { ago, amount, gaugeInfo, history, newest, readRow, RIVERS, STALE, title, toGauges, trend, withPins } from '../src/rivers';
import { DOWNLOADABLE } from '../src/sources';

const NOW = Date.parse('2026-12-27T18:00:00Z'), H = 36e5;
const row = (hoursAgo: number, flow: number | null, level: number | null, o: object = {}) => ({ geometry: { type: 'Point', coordinates: [-123.20316, 49.79502] }, properties: { STATION_NUMBER: '08GA022', STATION_NAME: 'SQUAMISH RIVER NEAR BRACKENDALE', DATETIME: new Date(NOW - hoursAgo * H).toISOString(), DISCHARGE: flow, LEVEL: level, LEVEL_SYMBOL_EN: null, DISCHARGE_SYMBOL_EN: null, ...o } });
const R = (...a: Parameters<typeof row>) => readRow(row(...a))!;
const gauge = (recent: ReturnType<typeof R>[], day: ReturnType<typeof R>[] = []) => toGauges([], recent, day)[0].properties!;
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
describe('river gauges', () => {
  it('tidy names', () => { expect(title('SQUAMISH RIVER NEAR BRACKENDALE')).toBe('Squamish River near Brackendale'); expect(title("OLDMAN RIVER AT RANGE ROAD NO. 13A")).toBe('Oldman River at Range Road No. 13A'); expect(title("POTHOLE CREEK AT RUSSELL'S RANCH")).toBe("Pothole Creek at Russell's Ranch"); expect(title('ST. MARY RIVER')).toBe('St. Mary River'); });
  it('drop rows without a place or number, and keep zero as a reading', () => { expect(readRow({ properties: {} })).toBeNull(); expect(readRow({ ...row(1, 1, 1), geometry: null })).toBeNull(); expect(R(1, 0, null)).toMatchObject({ flow: 0, level: null }); });
  it('compare the last reading with 3 and 24 hours before', () => {
    const p = gauge([R(3.6, 70, 2), R(.5, 82.5, 2.113), R(2, 75, 2.05)], [R(24.4, 60, 1.9), R(26, 50, 1.8)]); expect(p).toMatchObject({ flow: 82.5, flow3: 70, flow24: 60, _k: '08GA022' }); expect(trend(p)).toBe('up');
    const i = gaugeInfo(p, NOW); expect(i.rows).toEqual(['Flow: 82.5 m³/s', 'Level on this gauge: 2.11 m', 'Rising: 70 m³/s 3 hours earlier', 'A day earlier: 60 m³/s', expect.stringMatching(/^Read .*, 30 minutes ago$/)]); expect(i.note).toContain("can't tell you whether the river is safe"); expect(i.link).toContain('stn=08GA022');
  });
  it('call small changes steady, and use the level when there is no flow', () => {
    expect(trend(gauge([R(0, 100, 1), R(3, 96, 1)]))).toBe('flat'); expect(trend(gauge([R(0, 90, 1), R(3, 100, 1)]))).toBe('down'); expect(trend(gauge([R(0, .003, 1), R(3, .001, 1)]))).toBe('flat');
    const l = gauge([R(0, null, 1.10), R(3, null, 1.08)]); expect(trend(l)).toBe('up'); expect(gaugeInfo(l, NOW).rows[0]).toBe('Flow is not measured here'); expect(trend(gauge([R(0, null, 1.1), R(3, null, 1.09)]))).toBe('flat');
    expect(trend(gauge([R(0, 5, 1)]))).toBe('none'); expect(trend(gauge([R(0, 5, 1), R(1, 1, 1)]))).toBe('none'); // nothing from about 3 hours before
  });
  it('mark old readings and take their arrow away', () => {
    const p = gauge([R(0, 90, 1), R(3, 100, 1)]), i = gaugeInfo(p, NOW + 72 * H); expect(i.rows[0]).toBe('OLD reading, from 3 days ago. The river may be very different now.'); expect(i.rows.join()).toContain('Falling at the time');
    const f = [{ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [0, 0] }, properties: p }]; expect(withPins(f, NOW)[0].properties!.pin).toBe('down'); expect(withPins(f, NOW + STALE)[0].properties!.pin).toBe('none');
  });
  it('say when a gauge has sent nothing, without using yesterday', () => { const p = toGauges([{ ...R(0, 1, 1), t: 0 }], [], [R(24, 60, 1.9)])[0].properties!; expect(p.t).toBe(0); expect(gaugeInfo(p, NOW).rows[0]).toMatch(/^No reading/); });
  it('keep the newest of several copies, even over a gauge gone quiet', () => { const f = (t: number, flow: number) => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [0, 0] }, properties: { _k: 'a', t, flow } }); expect(newest([f(5, 1), f(9, 2), f(0, 3)])).toEqual([f(9, 2)]); });
  it('write amounts and ages plainly', () => { expect([amount(1234.5, 'flow'), amount(.0344, 'flow'), amount(0, 'flow'), amount(2, 'level')]).toEqual(['1,230 m³/s', '0.034 m³/s', '0 m³/s', '2.00 m']); expect([ago(6e4), ago(20 * 6e4), ago(5 * H), ago(50 * H)]).toEqual(['1 minute ago', '20 minutes ago', '5 hours ago', '2 days ago']); });
  it('load a box, reuse it for a while, and keep to its edges', async () => {
    vi.useFakeTimers({ now: NOW }); const f = vi.fn(async (u: string) => { const q = new URL(u); return { ok: true, status: 200, json: async () => ({ features: q.pathname.includes('stations') ? [row(0, null, null, { DATETIME: undefined }), { ...row(0, null, null, { STATION_NUMBER: '08GA999' }), geometry: { coordinates: [-123.4, 49.99] } }] : q.searchParams.get('datetime')!.startsWith('2026-12-26') ? [row(24, 60, 1.9)] : [row(0, 80, 2), row(3, 81, 2)] }) }; }); vi.stubGlobal('fetch', f);
    const g = await RIVERS.load!([-123.3, 49.7, -123.1, 49.9]); expect(g.features).toHaveLength(1); expect(g.features[0].properties).toMatchObject({ flow: 80, flow24: 60 }); expect(f).toHaveBeenCalledTimes(3); await RIVERS.load!([-123.31, 49.71, -123.1, 49.9]); expect(f).toHaveBeenCalledTimes(3); vi.setSystemTime(NOW + 6 * 6e4); await RIVERS.load!([-123.3, 49.7, -123.1, 49.9]); expect(f).toHaveBeenCalledTimes(6);
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 503 })); await expect(RIVERS.load!([10, 10, 11, 11])).rejects.toThrow('503'); expect(DOWNLOADABLE).toContain(RIVERS); expect(RIVERS.live).toBe(true);
  });
  it('read the last two days', async () => { vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({ features: [row(1, 5, 1), row(2, 4, 1), row(3, null, 1)] }) })); const h = await history('08GA022'); expect(h.of).toBe('flow'); expect(h.past.map((p) => p.v)).toEqual([4, 5]); });
});
