import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeLine, dist } from '../src/geo';
import { crossingsOn, daylight, lowWindows, passTimes, TIDAL, tidalCrossings, tidalText } from '../src/tidal';
import { addDays, cleanMax, dayCues, daysOfRoute, daysOfSaved, expandTrip, insertNights, nightsOf, overLimit, passes, pickCamps, runningDistance, tripDefaults, validDate, type Camp } from '../src/trip';
import { coastStation, localDay, localTime, monthsFor, nearStations, toTides, type Station } from '../src/tides';
import { buildNetwork, type OsmElement } from '../src/routing/network';
import { profileById } from '../src/routing/profiles';
import { Router, type RoutePoint } from '../src/routing/router';
import type { Saved } from '../src/db';

const O = { difficulty: 2 as const, avoidFerries: false, avoidHighways: false };
/** One straight trail, 11 nodes about 720 m apart. */
const spot = (k: number): [number, number] => [-123.1 + k * .01, 49.7];
const trail: OsmElement[] = [{ type: 'way', id: 1, nodes: [...Array(11).keys()], geometry: [...Array(11).keys()].map((k) => ({ lon: spot(k)[0], lat: spot(k)[1] })), tags: { highway: 'path' } }];
const route = (points: RoutePoint[], loop = false) => new Router(buildNetwork([trail])).route(points, profileById('hike'), O, { loop })[0];
const camp = (i: number, off = 0): Camp => ({ i, off, at: [0, 0], name: `c${i}` });

describe('splitting a route into days', () => {
  const points: RoutePoint[] = [{ at: spot(0) }, { at: spot(3), night: true, name: 'Lake' }, { at: spot(5) }, { at: spot(7), night: true }, { at: spot(10) }];
  it('adds up to the whole trip', () => {
    const r = route(points), days = daysOfRoute(r, points);
    expect(days.map((d) => [d.start, d.end])).toEqual([['Start', 'Lake'], ['Lake', 'Camp 2'], ['Camp 2', 'Finish']]);
    expect(days.reduce((s, d) => s + d.distance, 0)).toBeCloseTo(r.distance, 3); expect(days.reduce((s, d) => s + d.time, 0)).toBeCloseTo(r.time, 3);
    expect(days[0].distance / r.distance).toBeCloseTo(.3, 3); expect(r.clock.length).toBe(r.coords.length); expect(r.stops.length).toBe(points.length);
  });
  it('ignores a night at the start, or at the finish unless the route loops on', () => {
    const p: RoutePoint[] = [{ at: spot(0), night: true }, { at: spot(10), night: true }]; expect(daysOfRoute(route(p), p)).toHaveLength(1); expect(daysOfRoute(route(p, true), p)).toHaveLength(2);
  });
  it('times straight-line legs too', () => {
    const p: RoutePoint[] = [{ at: spot(0) }, { at: [-123.08, 49.71], straight: true, night: true }, { at: spot(5), straight: true }], r = route(p), d = daysOfRoute(r, p); expect(d).toHaveLength(2); expect(d[0].time).toBeGreaterThan(0); expect(d[0].time + d[1].time).toBeCloseTo(r.time, 3);
  });
  it('counts directions from the start of each day', () => {
    const r = route(points), d = daysOfRoute(r, points), c = dayCues([{ text: 'a', at: spot(0), dist: 0 }, { text: 'b', at: spot(4), dist: r.distance * .4 }], runningDistance(r.coords), d[1], spot(7));
    expect(c.map((x) => x.text)).toEqual(['b', 'Arrive at Camp 2']); expect(c[0].dist).toBeCloseTo(r.distance * .1, 0); expect(c[1].dist).toBeCloseTo(d[1].distance, 3);
  });
  it('flags days over the limit in either unit', () => {
    const d = { from: 0, to: 1, start: '', end: '', distance: 16000, time: 4 * 3600, gain: 0, loss: 0 }; expect(overLimit(d, { on: true, by: 'km', max: 15 })).toBe(true); expect(overLimit(d, { on: true, by: 'h', max: 5 })).toBe(false);
  });
});

describe('suggesting camps', () => {
  const used = (i: number) => i; // one unit per position
  const pick = (camps: Camp[], max: number, end = 40) => pickCamps(used, 0, end, camps, max, 1000).map((c) => c.i);
  it('keeps days within the limit, in as few days as it can', () => expect(pick([5, 10, 14, 20, 26, 29, 33].map((i) => camp(i)), 15)).toEqual([14, 26]));
  it('evens out the days', () => expect(pick([2, 10, 20, 28].map((i) => camp(i)), 30)).toEqual([20]));
  it('adds none when it fits in a day', () => expect(pick([camp(10), camp(20)], 40)).toEqual([]));
  it('goes over by as little as it can when camps are far apart', () => expect(pick([camp(5), camp(22), camp(30)], 15)).toEqual([5, 22, 30]));
  it('prefers a camp beside the route to one off it', () => expect(pick([camp(20, 900), camp(21, 0)], 30)).toEqual([21]));
  it('finds both passes of a there-and-back route', () => {
    const out = [...Array(11).keys()].map(spot), c = [...out, ...out.slice(0, -1).reverse()], cum = runningDistance(c); expect(passes(c, cum, spot(3), 300).map((p) => p.i)).toEqual([3, 17]); expect(passes(c, cum, [-120, 49], 300)).toEqual([]);
  });
  it('puts each stop on the right leg and the route still passes the camps in order', () => {
    const pts: RoutePoint[] = [{ at: spot(0) }, { at: spot(5) }, { at: spot(10), straight: true }], r = route([pts[0], pts[1], { at: spot(10) }]);
    const at = (k: number): Camp => ({ i: r.coords.findIndex((c) => Math.abs(c[0] - spot(k)[0]) < 1e-9), off: 0, at: spot(k), name: `n${k}` }), next = insertNights(pts, r.stops, [at(8), at(3)], true);
    expect(next.map((p) => p.name)).toEqual([undefined, 'n3', undefined, 'n8', undefined]); expect(next[1].straight).toBeUndefined(); expect(next[3].straight).toBe(true); expect(next[4].straight).toBe(true); expect(next[1].auto).toBe(true);
    expect(nightsOf(next, route(next).stops).map((n) => n.p)).toEqual([1, 3]);
  });
  it('puts a stop on the way home of a loop after the last point', () => { const p: RoutePoint[] = [{ at: spot(0) }, { at: spot(10) }]; expect(insertNights(p, [0, 10, 20], [camp(15)]).map((x) => x.name)).toEqual([undefined, undefined, 'c15']); });
});

describe('trip details', () => {
  it('counts dates across months, leap days and clock changes', () => { expect(addDays('2028-02-28', 2)).toBe('2028-03-01'); expect(addDays('2026-10-31', 2)).toBe('2026-11-02'); expect(validDate('2026-13-01')).toBe(false); expect(validDate('')).toBe(false); });
  it('keeps the limit sensible', () => { expect(cleanMax('', 'km', 15)).toBe(15); expect(cleanMax('-3', 'km', 15)).toBe(15); expect(cleanMax('90', 'h', 6)).toBe(24); expect(tripDefaults('motor').by).toBe('h'); });
  it('shares a trip as one route per day plus camps', () => {
    const s: Saved = { id: 'x', kind: 'route', name: 'Cape', created: 0, visible: true, coords: [0, 3, 7, 10].map((k) => [...spot(k), 5]), trip: { start: '2027-07-31', nights: [{ at: 1, name: 'Nels Bight' }, { at: 2 }], times: [1, 2, 3] } };
    expect(daysOfSaved(s).map((d) => d.time)).toEqual([1, 2, 3]); const all = expandTrip(s);
    expect(all.map((x) => x.name)).toEqual(['Cape, day 1', 'Cape, day 2', 'Cape, day 3', 'Night 1: Nels Bight', 'Night 2: Camp 2']); expect(all[1].note).toBe('2027-08-01: Nels Bight to Camp 2'); expect(all[1].coords).toHaveLength(2);
    expect(expandTrip({ ...s, trip: undefined })).toHaveLength(1);
  });
});

describe('tides', () => {
  const H = (iso: string, h: number): [number, number] => [Date.parse(iso), h];
  it('tells highs from lows, in any order and without repeats', () => {
    const e = [H('2026-12-20T16:47Z', 3.918), H('2026-12-20T10:22Z', 1.854), H('2026-12-20T23:53Z', .811), H('2026-12-20T16:47Z', 3.918)]; expect(toTides(e).map((x) => x.high)).toEqual([false, true, false]);
  });
  it('uses year-round UTC-7, whatever this device thinks', () => { const t = Date.parse('2026-12-21T06:21Z'); expect(localDay(t)).toBe('2026-12-20'); expect(localTime(t)).toBe('23:21'); });
  it('asks for every month the local days touch', () => { expect(monthsFor('2026-12-20', '2026-12-20')).toEqual(['2026-12']); expect(monthsFor('2026-12-31', '2026-12-31')).toEqual(['2026-12', '2027-01']); expect(monthsFor('2027-01-30', '2027-03-02')).toEqual(['2027-01', '2027-02', '2027-03']); });
  const list: Station[] = [{ id: 'a', name: 'Near', at: [-128.43, 50.78] }, { id: 'b', name: 'Far', at: [-127.5, 50.7] }];
  it('finds the nearest stations', () => expect(nearStations(list, [-127.6, 50.7], 1)[0].id).toBe('b'));
  it('only gives tides to days that reach the sea', () => {
    expect(coastStation(list, [[-128.41, 50.77, 60], [-128.42, 50.78, 3]])?.id).toBe('a'); expect(coastStation(list, [[-128.41, 50.77, 60], [-128.42, 50.78, 45]])).toBeNull();
    expect(coastStation(list, [[-123, 49.3, 2]])).toBeNull(); expect(coastStation(list, [[-128.42, 50.78]])).toBeNull();
  });
});

describe('beach sections and the tide', () => {
  const sec = (id: string) => TIDAL.find((s) => s.id === id)!, ids = (c: number[][]) => tidalCrossings(c).map((x) => x.s.id), wct = JSON.parse(readFileSync('tests/wct-lines.json', 'utf8')) as Record<string, number[][]>;
  it('flags the beach route but not the inland trail beside it', () => {
    expect(ids(wct.beachDarling)).toEqual(['darling']); expect(ids(wct.beachOwen)).toEqual(['owen', 'owenpt']); for (const k of ['inlandPachena', 'inlandDarling', 'inlandTsusiat', 'inlandOwen']) expect(ids(wct[k]), k).toEqual([]);
  });
  it('finds every section in both directions, and twice there and back', () => {
    for (const s of TIDAL) { const l = decodeLine(s.line); expect(ids(l), s.id).toContain(s.id); expect(ids([...l].reverse()), s.id).toContain(s.id); }
    const l = decodeLine(sec('tripod').line), out = [...l, [l.at(-1)![0] + .01, l.at(-1)![1]]]; expect(ids([...out, ...[...out].reverse()])).toEqual(['tripod', 'tripod']);
  });
  it('puts the Tripod Beach cliffs by the stairs, not at the Cape Sutil camp', () => { for (const p of decodeLine(sec('tripod').line)) expect(dist(p, [-128.05395, 50.8696])).toBeGreaterThan(1000); });
  it('leaves out a section that a day only touches', () => {
    const l = decodeLine(sec('laura').line), n = l.length - 1; expect(crossingsOn(l, 0, n)).toHaveLength(1); expect(crossingsOn(l, n - 1, n)).toHaveLength(0); expect(crossingsOn(l, 0, n >> 1)).toHaveLength(1); expect(crossingsOn(l, n >> 1, n)).toHaveLength(1);
  });
  it('finds a section on a route with few points', () => { const l = decodeLine(sec('tripod').line); expect(ids([[-128.07, 50.871], l[0], l.at(-1)!, [-128.04, 50.867]])).toContain('tripod'); });
  it('gives a table for every height, and says when a figure is not official', () => { for (const s of TIDAL) { if (s.limit) expect(s.station, s.id).toBeTruthy(); expect(s.url).toMatch(/^https:/); } expect(tidalText(sec('tripod'))).toContain('hiker guides'); expect(tidalText(sec('owenpt'))).toBe('Owen Point: only passable when the tide is below 1.8 m'); });
  const T = (iso: string, h: number, high: boolean) => ({ t: Date.parse(iso), h, high }), day = [T('2027-07-31T06:00Z', 4, true), T('2027-07-31T12:00Z', 0, false), T('2027-07-31T18:00Z', 4, true), T('2027-08-01T00:00Z', 2, false)];
  it('finds when the water is below a limit', () => {
    const w = lowWindows(day, 2, day[0].t, day[2].t); expect(w).toHaveLength(1); expect(w[0].map((t) => new Date(t).toISOString().slice(11, 16))).toEqual(['09:00', '15:00']);
    expect(lowWindows(day, -1, day[0].t, day[2].t)).toEqual([]); expect(lowWindows(day, 9, day[0].t, day[2].t)).toEqual([[day[0].t, day[2].t]]);
  });
  it('never calls a time without tide data passable', () => expect(lowWindows(day, 9, day[0].t - 36e5, day[3].t + 36e5)).toEqual([[day[0].t, day[3].t]]));
  it('works out daylight on the BC coast', () => { // Port Hardy, 31 July: sunrise 05:53 and sunset 21:11 at UTC-7, within a few minutes
    const [a, b] = daylight('2027-07-31', [-127.49, 50.72])!; expect(Math.abs(a - Date.parse('2027-07-31T12:53Z'))).toBeLessThan(10 * 6e4); expect(Math.abs(b - Date.parse('2027-08-01T04:11Z'))).toBeLessThan(10 * 6e4); expect(daylight('2027-12-21', [-128, 80])).toBeNull();
  });
  it('keeps to daylight, leaves a margin and drops windows too short to cross', () => {
    const at = [-128.05, 50.87], w = passTimes(day, 2, '2027-07-31', at, 600); expect(w).toHaveLength(1); expect(localTime(w[0][0]) >= '05:45').toBe(true); expect(w[0][1]).toBeLessThan(Date.parse('2027-07-31T15:00Z')); expect(passTimes(day, 2, '2027-07-31', at, 3 * 3600)).toEqual([]);
  });
});
