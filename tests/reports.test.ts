import { describe, expect, it } from 'vitest';
import { cleanSaved, merge } from '../src/backup';
import type { Saved } from '../src/db';
import { toGpx } from '../src/gpx';
import { cleanReport, reportsOf, reportsOn, reportText, takeIn, withReports, type Report, type ReportItem } from '../src/reports';
import { buildNetwork, type OsmElement } from '../src/routing/network';
import { waypointText } from '../src/share';
import { findTrail, trailFacts, trailTitle } from '../src/trail';
import { expandTrip } from '../src/trip';

const facts = (t: Record<string, string>) => Object.fromEntries(trailFacts(t).map((f) => [f.name, f.none ? null : f.value]));
describe('trail details', () => {
  it('puts the mapped grades in plain words', () => {
    expect(facts({ highway: 'path', sac_scale: 'demanding_mountain_hiking', trail_visibility: 'intermediate', surface: 'dirt;gravel', 'mtb:scale': '2+' })).toEqual({ Difficulty: 'Hard: rough or exposed, hands needed at times', Visibility: 'Faint in places', Surface: 'Dirt, loose gravel', '4WD': 'A trail, not for 4-wheel vehicles', Biking: 'Bigger obstacles and steps' });
    expect(facts({ highway: 'track', '4wd_only': 'yes', tracktype: 'grade4', smoothness: 'very_bad' })['4WD']).toBe('4WD only. Rough, high clearance needed. Mostly dirt or grass (track grade 4 of 5)'); expect(facts({ highway: 'track', tracktype: 'grade5' })['4WD']).toBe('Soft and unimproved, 4WD advised (track grade 5 of 5)');
  });
  it('says so when nothing is mapped, and copes with odd values', () => {
    expect(facts({ highway: 'track' })).toEqual({ Difficulty: null, Visibility: null, Surface: null, '4WD': null });
    expect(facts({ highway: 'track', '4wd_only': 'no', tracktype: 'grade9', surface: ' ', smoothness: 'toString', trail_visibility: 'constructor', sac_scale: 'x', 'mtb:scale': 'x' })).toEqual({ Difficulty: null, Visibility: null, Surface: null, '4WD': null });
  });
  it('leaves walking grades out for roads', () => { expect(Object.keys(facts({ highway: 'unclassified', surface: 'gravel' }))).toEqual(['Surface', '4WD']); });
  it('mentions closed and private ways', () => { expect(facts({ highway: 'track', motor_vehicle: 'no' }).Access).toContain('motor vehicles'); expect(facts({ highway: 'path', access: 'private', foot: 'yes' }).Access).toBeUndefined(); });
  it('names a trail', () => { expect(trailTitle({ highway: 'path' })).toBe('Unnamed trail'); expect(trailTitle({ highway: 'track', name: 'Elk FSR' })).toBe('Elk FSR'); });
  const way = (id: number, nodes: [number, number, number][], tags: Record<string, string>): OsmElement => ({ type: 'way', id, nodes: nodes.map((n) => n[0]), geometry: nodes.map(([, lon, lat]) => ({ lon, lat })), tags });
  const net = buildNetwork([[
    way(1, [[1, -123, 50], [2, -123, 50.01]], { highway: 'path', name: 'Ridge' }), way(2, [[2, -123, 50.01], [3, -123, 50.02]], { highway: 'path', name: 'Ridge' }), way(3, [[8, -122, 50], [9, -122, 50.01]], { highway: 'path', name: 'Ridge' }),
    way(4, [[4, -122.9998, 50], [5, -122.9998, 50.01]], { highway: 'track' }),
  ]]);
  it('finds the nearest one and every joined piece of the same name', () => {
    const h = findTrail(net, [-123.0001, 50.005], 30)!; expect(h.id).toBe(1); expect(h.away).toBeGreaterThan(6); expect(h.away).toBeLessThan(8); expect(h.ways.sort()).toEqual([1, 2]);
    expect(findTrail(net, [-123.01, 50.005], 30)).toBeNull(); expect(findTrail(net, [-122.99985, 50.005], 30, 'path')!.id).toBe(1); expect(findTrail(net, [-122.99985, 50.005], 30, 'track')!.id).toBe(4);
  });
});

const rep = (id: string, o: Partial<Report> = {}, s: Partial<Saved> = {}): ReportItem => ({ id, kind: 'report', name: 'Ridge', created: 1, visible: true, coords: [[-123, 50]], report: { stars: 4, date: '2026-08-02', edited: 10, ...o }, ...s });
const track: Saved = { id: 't1', kind: 'track', name: 'Walk', created: 1, visible: true, coords: [[-123, 50], [-123, 50.01], [-123, 50.02]] };
describe('trip reports', () => {
  it('refuse bad ratings and dates, and drop what is not expected', () => {
    expect(cleanReport({ stars: 6, date: '2026-08-02' })).toBeUndefined(); expect(cleanReport({ stars: 3.5, date: '2026-08-02' })).toBeUndefined(); expect(cleanReport({ stars: 3, date: '2026-02-31' })).toBeUndefined();
    expect(cleanReport({ stars: 3, date: '2026-08-02', cond: ['mud', 'mud', 'toString', 5], way: -1, item: '<x>', by: ' Sam ', extra: 1, edited: 9e15 })).toEqual({ stars: 3, date: '2026-08-02', cond: ['mud'], by: 'Sam', edited: expect.any(Number) });
    expect(cleanReport({ stars: 3, date: '2026-08-02', edited: 9e15 })!.edited).toBeLessThanOrEqual(Date.now());
  });
  it('show on their own trail only', () => {
    const l = [rep('a', { way: 2, trail: 'Ridge' }), rep('b', { way: 99, trail: 'Ridge' }), rep('c', { way: 98, trail: 'Ridge' }, { coords: [[-122, 50]] }), rep('d', { item: 't1' }), rep('e')];
    expect(reportsOn(l, { name: 'Ridge', ways: [1, 2], at: [-123, 50.01] }).map((s) => s.id).sort()).toEqual(['a', 'b']); expect(reportsOf(l, 't1').map((s) => s.id)).toEqual(['d']);
    expect(reportsOn(l, { ways: [5], at: [-123, 50] }).map((s) => s.id)).toEqual(['e']);
  });
  it('go out with their track, but only your own', () => { const mine = rep('m', { item: 't1', mine: true }), theirs = rep('f', { item: 't1' }); expect(withReports([track], [track, mine, theirs])).toEqual([track, mine]); expect(withReports([track, mine], [track, mine])).toHaveLength(2); });
  it('are readable in a message and in other apps', () => {
    const r = rep('a', { cond: ['mud', 'trees'], by: 'Sam' }, { note: 'Bring <boots>' }); expect(reportText(r)).toBe('★★★★☆ 4 of 5, 2026-08-02, by Sam\nMuddy, Fallen trees\nBring <boots>'); expect(waypointText(r)).toContain('50.00000, -123.00000');
    const x = toGpx([track, r, rep('b', { item: 't1', mine: true })]); expect(x).toContain('Bring &lt;boots&gt;</sb:report>'); expect(x).toContain('conditions="mud trees" by="Sam"'); expect(x).toContain('<sb:item id="t1"/>'); expect(x).not.toContain('mine'); expect(x.indexOf('<wpt')).toBeLessThan(x.indexOf('<trk>'));
    expect(toGpx([track])).not.toContain('sb:item');
  });
  it('stay with the first day of a trip', () => { const trip: Saved = { ...track, trip: { nights: [{ at: 1, name: 'Camp' }], times: [1, 1] } }; const x = toGpx([...expandTrip(trip), rep('a', { item: 't1' })]); expect(x.match(/<sb:item id="t1"/g)!.length).toBeGreaterThan(0); let n = 0; const got = takeIn([], [...expandTrip(trip), rep('a', { item: 't1' })], () => `n${n++}`).put; expect(got.find((s) => s.kind === 'report')!.report!.item).toBe('n0'); });
  it('come in once, follow their track, and never replace your own', () => {
    const got = [track, rep('a', { item: 't1', mine: true, edited: 5 })], one = takeIn([], got, () => 'new'); expect(one.put.map((s) => s.id)).toEqual(['new', 'a']); expect(one.put[1].report).toMatchObject({ item: 'new' }); expect(one.put[1].report!.mine).toBeUndefined();
    expect(takeIn(one.put, [got[1]], () => 'x')).toEqual({ put: [], same: 1 });
    const later = takeIn(one.put.map((s) => ({ ...s, visible: false })), [rep('a', { item: 't1', edited: 9, stars: 1 })], () => 'x').put[0]; expect(later.report).toMatchObject({ stars: 1, item: 'new' }); expect(later.visible).toBe(false);
    expect(takeIn([rep('a', { mine: true, edited: 1 })], [rep('a', { edited: 99 })], () => 'x').same).toBe(1); expect(takeIn([{ ...track, id: 'a' }], [rep('a')], () => 'x').put).toEqual([]);
  });
  it('survive a backup', () => { const r = rep('a', { mine: true, cond: ['dry'], way: 7, trail: 'Ridge' }, { note: 'Nice', updated: 20 }), c = cleanSaved(JSON.parse(JSON.stringify(r)))!; expect(c).toMatchObject(r); expect(cleanSaved({ ...r, report: { stars: 9 } })).toBeNull(); expect(merge([r], [c]).same).toBe(1); });
});
