import { gunzipSync } from 'node:zlib';
import { decodeLand, landTileAt, shapesAt } from '../src/land';
import { compactPlaces, mergePlaces, placeFeature, poiKind } from '../src/places';
import { cleanTags, liveFilter, matches, tagCounts, typeFromSym, UNTAGGED } from '../src/waypoints';
import { gpxFile, send, waypointText } from '../src/share';
import { nearPins } from '../src/rules';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { closes, TOPICS, type Where } from '../src/rules';
import { OVERLAYS } from '../src/sources';
import { countTiles, decodeLine, encodeLine, geomBBox, inPolygon, gainLoss, outsideText, listTiles, parseCoords, splitBBox, type BBox } from '../src/geo';
import { buildNetwork, levelStructures, mergeNetworks, type OsmElement, type Tags } from '../src/routing/network';
import { PROFILES, profileById, travelTime, type Options } from '../src/routing/profiles';
import { RouteError, Router } from '../src/routing/router';
import { toGpx } from '../src/gpx';

const O: Options = { difficulty: 2, avoidFerries: false, avoidHighways: false };
// grid of nodes: id = row*10+col, 0.01 deg apart near Squamish
const ll = (id: number) => ({ lon: -123.1 + (id % 10) * .01, lat: 49.7 + Math.floor(id / 10) * .01 });
const way = (id: number, nodes: number[], tags: Tags): OsmElement => ({ type: 'way', id, nodes, geometry: nodes.map(ll), tags });
const node = (id: number, tags: Tags): OsmElement => ({ type: 'node', id, ...ll(id), tags });
const at = (id: number): [number, number] => [ll(id).lon, ll(id).lat];
const go = (els: OsmElement[], prof: string, a: number, b: number, o = O, x = {}) =>
  new Router(buildNetwork([els])).route([{ at: at(a) }, { at: at(b) }], profileById(prof), o, x);
const passes = (r: { coords: number[][] }, id: number) => r.coords.some((c) => Math.abs(c[0] - ll(id).lon) < 1e-9 && Math.abs(c[1] - ll(id).lat) < 1e-9);
/** direct way 0-1-2, and a detour 0-10-11-12-2 */
const fork = (direct: Tags, detour: Tags) => [way(1, [0, 1, 2], direct), way(2, [0, 10, 11, 12, 2], detour)];
const path = { highway: 'path' }, track = { highway: 'track', surface: 'gravel' };

describe('access and activity rules', () => {
  it('hikers take the trail, 4x4s take the track', () => {
    expect(passes(go(fork(path, track), 'hike', 0, 2)[0], 1)).toBe(true);
    const rig = go(fork(path, track), '4x4', 0, 2)[0];
    expect(passes(rig, 1)).toBe(false); expect(passes(rig, 11)).toBe(true);
  });
  it('dirt bikes only use trails mapped as open to them', () => {
    expect(passes(go(fork(path, track), 'moto', 0, 2)[0], 1)).toBe(false);
    expect(passes(go(fork({ highway: 'path', motorcycle: 'yes' }, track), 'moto', 0, 2)[0], 1)).toBe(true);
  });
  it('never uses private roads, but a specific tag overrides a general one', () => {
    const t = { highway: 'track', access: 'private' };
    for (const p of PROFILES) expect(p.ride(t, { ...O, difficulty: 3 }), p.id).toBeNull();
    expect(profileById('hike').ride({ ...t, foot: 'yes' }, O)).not.toBeNull();
    expect(profileById('4x4').ride({ highway: 'track', motor_vehicle: 'no' }, O)).toBeNull();
  });
  it('difficulty gates rough terrain', () => {
    const t = { highway: 'track', smoothness: 'horrible' }, p = profileById('4x4');
    expect(p.ride(t, { ...O, difficulty: 1 })).toBeNull(); expect(p.ride(t, O)).not.toBeNull();
    expect(profileById('car').ride({ highway: 'track', '4wd_only': 'yes' }, { ...O, difficulty: 3 })).toBeNull();
    const alp = { highway: 'path', sac_scale: 'alpine_hiking' };
    expect(profileById('hike').ride(alp, O)).toBeNull(); expect(profileById('hike').ride(alp, { ...O, difficulty: 3 })).not.toBeNull();
  });
  it('penalties never drop below 1 and speed never beats vmax, so A* stays exact', () => {
    const ways: Tags[] = ['motorway', 'trunk', 'primary', 'tertiary', 'service', 'track', 'path', 'footway', 'cycleway', 'steps', 'bridleway']
      .flatMap((highway) => [{ highway }, ...['asphalt', 'gravel', 'dirt'].map((surface) => ({ highway, surface }))]);
    ways.push({ route: 'ferry' }, { 'piste:type': 'nordic' }, { highway: 'motorway', maxspeed: '120' }, { highway: 'track', snowmobile: 'yes' });
    for (const p of PROFILES) for (const t of ways) {
      const r = p.ride(t, O); if (!r) continue;
      expect(r.pen).toBeGreaterThanOrEqual(1);
      for (const g of [-.5, -.05, 0, .1, .5]) expect((1000 / travelTime(p.kind, r.speed, p.vmax, 1000, g)) * 3.6).toBeLessThanOrEqual(p.vmax + 1e-6);
    }
  });
});

describe('router', () => {
  it('respects one-way roads for vehicles but not walkers', () => {
    const els = [way(1, [2, 1, 0], { highway: 'tertiary', oneway: 'yes' }), way(2, [0, 10, 11, 12, 2], { highway: 'tertiary' })];
    expect(passes(go(els, 'car', 0, 2)[0], 1)).toBe(false);
    expect(passes(go(els, 'car', 2, 0)[0], 1)).toBe(true);
    expect(passes(go(els, 'walk', 0, 2)[0], 1)).toBe(true);
  });
  it('stops vehicles at bollards and locked gates, and flags other gates and fords', () => {
    const els = fork(track, track);
    for (const t of [{ barrier: 'bollard' }, { barrier: 'gate', locked: 'yes' }] as Tags[]) expect(passes(go([...els, node(1, t)], '4x4', 0, 2)[0], 1)).toBe(false);
    const r = go([els[0], node(1, { barrier: 'gate', ford: 'yes' })], '4x4', 0, 2)[0];
    expect(r.warnings.map((w) => w.kind)).toEqual(expect.arrayContaining(['gate', 'ford']));
  });
  it('starts and ends part way along a trail, in both directions', () => {
    const r = new Router(buildNetwork([[way(1, [0, 1], path)]])), a = { at: [-123.098, 49.7] as [number, number] }, b = { at: [-123.094, 49.7] as [number, number] };
    const f = r.route([a, b], profileById('hike'), O)[0], k = r.route([b, a], profileById('hike'), O)[0];
    expect(f.distance).toBeCloseTo(k.distance, 1); expect(f.distance).toBeGreaterThan(280); expect(f.distance).toBeLessThan(295);
    expect(f.coords[0][0]).toBeCloseTo(-123.098); expect(k.coords[0][0]).toBeCloseTo(-123.094);
  });
  it('ignores a closer trail that goes nowhere', () => {
    const stub: OsmElement = { type: 'way', id: 9, nodes: [900, 901], tags: path, geometry: [{ lon: -123.1, lat: 49.7021 }, { lon: -123.099, lat: 49.7021 }] };
    const r = new Router(buildNetwork([[way(1, [0, 1, 2], path), stub]])).route([{ at: [-123.1, 49.702] }, { at: at(2) }], profileById('hike'), O)[0];
    expect(passes(r, 1)).toBe(true); expect(r.offNetwork).toBeGreaterThan(200);
  });
  it('gives clear errors instead of bad routes', () => {
    const els = [way(1, [0, 1], path), way(2, [50, 51], path)];
    expect(() => go(els, 'hike', 0, 50)).toThrow(RouteError);
    expect(() => go(els, '4x4', 0, 1)).toThrow(/more than 3 km/);
  });
  it('loops come home a different way when one exists', () => {
    const r = go(fork(path, path), 'hike', 0, 2, O, { loop: true })[0];
    expect(passes(r, 1) && passes(r, 11)).toBe(true);
    expect(r.coords[0].slice(0, 2)).toEqual(r.coords.at(-1)!.slice(0, 2));
  });
  it('offers distinct alternatives', () => {
    const rs = go([way(1, [0, 10, 20], path), way(2, [0, 11, 20], path)], 'hike', 0, 20, O, { alternatives: 2 });
    expect(rs.length).toBe(2); expect(passes(rs[0], 10)).toBe(true); expect(passes(rs[1], 11)).toBe(true);
  });
  it('mixes straight-line segments with routed ones', () => {
    const r = new Router(buildNetwork([[way(1, [0, 1, 2], path)]])).route([{ at: at(0) }, { at: at(2) }, { at: at(22), straight: true }], profileById('hike'), O)[0];
    expect(r.offNetwork / 2224).toBeCloseTo(1, 2); expect(r.distance).toBeGreaterThan(r.offNetwork + 1400);
  });
  it('goes round a big climb when that is quicker on foot', () => {
    const n = buildNetwork([fork(path, path)]);
    n.ele.fill(100); n.ele[n.ids.indexOf(1)] = 700;
    expect(passes(new Router(n).route([{ at: at(0) }, { at: at(2) }], profileById('hike'), O)[0], 11)).toBe(true);
  });
  it('matches brute-force shortest paths on random networks', () => {
    let seed = 7, compared = 0; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 40; k++) {
      const els: OsmElement[] = []; let id = 1; const hs = ['path', 'track', 'tertiary', 'secondary'], pick = () => ({ highway: hs[Math.floor(rnd() * 4)] });
      for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) {
        const n = r * 10 + c;
        if (c < 4 && rnd() < .8) els.push(way(id++, [n, n + 1], pick()));
        if (r < 4 && rnd() < .8) els.push(way(id++, [n, n + 10], pick()));
      }
      const net = buildNetwork([els]); for (let i = 0; i < net.ele.length; i++) net.ele[i] = rnd() * 300;
      const ia = net.ids.indexOf(0), ib = net.ids.indexOf(44); if (ia < 0 || ib < 0) continue;
      const p = profileById('hike'), R = new Router(net) as any, c = R.costs(p, O), d = new Float64Array(net.ids.length).fill(Infinity); d[ia] = 0;
      for (let i = 0; i < d.length; i++) for (let s = 0; s < R.segA.length; s++) {
        const a = R.segA[s], b = R.segB[s], m = c.pen[R.segWay[s]];
        d[b] = Math.min(d[b], d[a] + R.segTime(s, 0, 1, p, c) * m); d[a] = Math.min(d[a], d[b] + R.segTime(s, 1, 1, p, c) * m);
      }
      if (d[ib] === Infinity) { expect(c.comp[ia]).not.toBe(c.comp[ib]); continue; }
      const snap = (n: number, i: number) => R.snaps(at(n), c).get(c.comp[i]);
      expect(R.search(snap(0, ia), snap(44, ib), p, c, null).cost).toBeCloseTo(d[ib], 2); compared++;
    }
    expect(compared).toBeGreaterThan(20);
  });
});

describe('network data', () => {
  it('drops duplicates from overlapping chunks and stitches neighbouring areas', () => {
    const a = way(1, [0, 1], path), b = way(2, [1, 2], path);
    expect(buildNetwork([[a, b], [b]]).ways.length).toBe(2);
    const m = mergeNetworks([buildNetwork([[a]]), buildNetwork([[b]])]);
    expect(m.ids.length).toBe(3);
    expect(passes(new Router(m).route([{ at: at(0) }, { at: at(2) }], profileById('hike'), O)[0], 1)).toBe(true);
  });
  it('grades tunnels evenly', () => {
    const n = buildNetwork([[way(1, [0, 1, 2], { highway: 'primary', tunnel: 'yes' })]]);
    n.ele.set([100, 900, 200]); levelStructures(n);
    expect(n.ele[1]).toBeCloseTo(150, 0);
  });
});

describe('helpers', () => {
  it('counts match listings and splits cover the box', () => {
    const b: BBox = [-123.3, 49.6, -122.8, 50];
    expect(listTiles(b, 0, 12).length).toBe(countTiles(b, 0, 12));
    const s = splitBBox(b, .25);
    expect(s.length).toBe(4); expect(s[0][0]).toBe(b[0]); expect(s.at(-1)![3]).toBeCloseTo(b[3]);
  });
  it('parses coordinates', () => {
    expect(parseCoords('49.7, -123.1')).toEqual([-123.1, 49.7]);
    expect(parseCoords('49.7N 123.1W')).toEqual([-123.1, 49.7]);
    const d = parseCoords(`49°42'00"N 123°06'00"W`)!;
    expect(d[0]).toBeCloseTo(-123.1); expect(d[1]).toBeCloseTo(49.7);
    expect(parseCoords('Garibaldi Lake')).toBeNull(); expect(parseCoords('Highway 99')).toBeNull();
  });
  it('ignores elevation noise', () => {
    expect(gainLoss([100, 102, 99, 101, 100])).toEqual({ gain: 0, loss: 0 });
    expect(gainLoss([100, 150, 120]).gain).toBe(50);
  });
  it('escapes names in GPX', () => {
    expect(toGpx([{ id: 'a', kind: 'waypoint', name: 'A & <B>', created: 0, visible: true, coords: [[-123, 49]] }])).toContain('A &amp; &lt;B&gt;');
  });
});

describe('zones and rules', () => {
  const load = (id: string) => JSON.parse(readFileSync(`public/data/${id}.json`, 'utf8')), un = (c: any): any => (typeof c === 'string' ? decodeLine(c) : c.map(un));
  const at = (id: string, p: number[]) => load(id).features.filter((f: any) => inPolygon({ type: f.t, coordinates: un(f.c) } as any, p)).map((f: any) => f.p);
  it('packs lines without losing 5-decimal precision', () => {
    const c = [[-123.12345, 49.5], [-123.1, 49.50001], [-114, 60]]; expect(decodeLine(encodeLine(c))).toEqual(c);
  });
  it('respects holes', () => {
    const sq = (a: number, b: number) => [[a, a], [b, a], [b, b], [a, b], [a, a]], g = { type: 'Polygon' as const, coordinates: [sq(0, 10), sq(4, 6)] };
    expect(inPolygon(g, [2, 2])).toBe(true); expect(inPolygon(g, [5, 5])).toBe(false); expect(inPolygon(g, [11, 5])).toBe(false);
  });
  it('ships a data file for every built-in layer, and no strays', () => {
    expect(readdirSync('public/data').filter((f) => !/^(places|salt|fresh|fish_ab|seasons_\w+)\.json$/.test(f)).sort()).toEqual(OVERLAYS.filter((o) => o.file).map((o) => `${o.id}.json`).sort());
    for (const o of OVERLAYS.filter((x) => x.file)) { const i = o.info(load(o.id).features[0].p); expect(i.title).not.toMatch(/undefined|NaN/); expect(i.rows.join()).not.toMatch(/undefined|NaN/); }
  });
  it('has rockfish areas with a name, an official page and an inside', () => {
    const list = load('rca').features as any[]; expect(list.length).toBeGreaterThan(150);
    for (const f of list) { expect(f.p.NameEN).toBe(f.p.NameEN.trim()); expect(f.p.UrlEN).toMatch(/^https:\/\/www\.pac\.dfo-mpo\.gc\.ca\//); }
    const mid = list.map((f) => { const g = { type: f.t, coordinates: un(f.c) }, b = geomBBox(g as any); return { f, g, at: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] }; }).filter((x) => inPolygon(x.g as any, x.at)); expect(mid.length).toBeGreaterThan(80);
    expect(at('rca', mid[0].at).map((p: any) => p.NameEN)).toContain(mid[0].f.p.NameEN); if (process.env.SHOW_RCA) writeFileSync(process.env.SHOW_RCA, JSON.stringify([mid[0].at.map((v) => +v.toFixed(4)), mid[0].f.p.NameEN]));
  });
  it('places known spots in the right unit', () => {
    expect(at('bc_wmu', [-120.33, 50.67]).map((p: any) => p.REGION_RESPONSIBLE_ID)).toEqual(['3']); // Kamloops
    expect(at('bc_wmu', [-120.85, 56.25]).map((p: any) => p.REGION_RESPONSIBLE_ID)).toEqual(['7B']); // Fort St. John
    expect(at('bc_wmu', [-114.07, 51.05])).toEqual([]); expect(at('ab_wmu', [-114.07, 51.05]).length).toBe(1); // Calgary
    expect([[-114.07, 51.05], [-115.1, 50.75]].map((x) => at('ab_area', x).map((p: any) => p.GWA_NAME))).toEqual([['White Area'], ['Green Area']]); // Calgary, Kananaskis
    expect(at('pfma', [-123.2, 49.33]).map((p: any) => p.MGNT_AREA)).toEqual([28]); // off West Vancouver
  });
  it('links each topic to its region rulebook', () => {
    const z: Where = { bc: true, ab: true, region: '7B', mu: '7-32', fmz: 'ES1', wmu: '212', tidal: 121 };
    for (const t of TOPICS) { for (const l of t.layers) expect(OVERLAYS.some((o) => o.id === l), l).toBe(true); for (const d of t.docs(z)) { expect(d.url).toMatch(/^https:\/\//); expect(d.url + d.title + d.about).not.toMatch(/undefined,|undefined-|NaN/); } }
    expect(TOPICS[0].docs(z)[0].url).toMatch(/region-7b-peace\.pdf$/); expect(TOPICS[1].docs({ ...z, region: '1' })[0].url).toMatch(/region_1_vancouver_island\.pdf$/);
    expect(TOPICS[2].docs(z)[0].url).toMatch(/a-s21-eng/);
  });
  it('matches closures to activities', () => {
    const t = (PROHIBITION_TYPE: string, p: string) => closes('bc_mvp', { PROHIBITION_TYPE }, p);
    expect(t('Motor Vehicle Closed Areas', '4x4')).toBe(true); expect(t('Motor Vehicle Closed Areas', 'hike')).toBe(false);
    expect(t('Motor Vehicle Hunting Closed Areas', '4x4')).toBe(false); expect(t('Snowmobile Closed Areas', '4x4')).toBe(false); expect(t('Snowmobile Closed Areas', 'snowmobile')).toBe(true);
    expect(t('ATV, Electric Bicycle and Snowmobile Closed Areas', 'atv')).toBe(true); expect(t('ATV, Electric Bicycle and Snowmobile Closed Areas', 'car')).toBe(false);
    expect(closes('bc_area', {}, 'hike')).toBe(true); expect(closes('bc_parks', { ACCESS_STATUS: 'Full closure' }, 'hike')).toBe(true); expect(closes('ab_fire', { alert_type: 'Fire Advisory' }, 'hike')).toBe(false);
  });
});

describe('land ownership', () => {
  const g: GeoJSON.Geometry = { type: 'Polygon', coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]], [[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]]] };
  const list = [{ p: { o: 'private' }, g, b: [0, 0, 4, 4] as [number, number, number, number] }];
  it('finds the owner at a spot, but not inside a hole or outside', () => {
    expect(shapesAt(list, [3, 3])).toHaveLength(1); expect(shapesAt(list, [1.5, 1.5])).toHaveLength(0); expect(shapesAt(list, [5, 5])).toHaveLength(0);
  });
  it('reads the bundled Pemberton tile as private farmland', async () => {
    const at = [-122.83, 50.335], [x, y] = landTileAt(at), d = gunzipSync(readFileSync(`public/land/${x >> 4}-${y >> 4}.bin`)), n = d.readUInt32LE(0), [off, len] = JSON.parse(d.subarray(4, 4 + n).toString())[`12/${x}/${y}`];
    const shapes = await decodeLand(new Uint8Array(d.subarray(4 + n + off, 4 + n + off + len)).buffer, x, y); expect(shapesAt(shapes, at).map((s) => s.p.o)).toContain('private');
  });
});
describe('recreation and camp symbols', () => { it('keeps RV parks apart from campsites', () => { expect(poiKind({ tourism: 'caravan_site' })).toBe('rv'); expect(poiKind({ tourism: 'camp_site' })).toBe('camp'); expect(poiKind({ tourism: 'picnic_site' })).toBeNull(); }); });

describe('places that ship with the app', () => {
  it('tells outhouses, ranger stations and food caches apart, and drops bus shelters', () => {
    expect(poiKind({ amenity: 'toilets' })).toBe('toilet'); expect(poiKind({ amenity: 'shelter', name: 'Ranger Yurt' })).toBe('ranger'); expect(poiKind({ amenity: 'bear_box' })).toBe('cache');
    expect(poiKind({ amenity: 'bear_box', tourism: 'camp_site' })).toBe('camp'); expect(poiKind({ amenity: 'shelter', shelter_type: 'public_transport' })).toBeNull(); expect(poiKind({ building: 'cabin', name: 'Smith' })).toBeNull();
  });
  it('keeps a lone tent pad but not pads inside a campground', () => {
    const n = (id: number, lon: number, tourism: string) => ({ type: 'node', id, lon, lat: 50, tags: { tourism } });
    expect(compactPlaces([n(1, -120, 'camp_pitch'), n(2, -120.001, 'camp_site'), n(3, -121, 'camp_pitch')]).p.map((p) => p[0])).toEqual([-12000100, -12100000]);
  });
  it('covers the North Coast Trail', () => {
    const j = JSON.parse(readFileSync('public/data/places.json', 'utf8')), near = (kind: string, b: number[]) => j.p.filter((p: number[]) => j.kinds[p[2]] === kind && p[0] / 1e5 > b[0] && p[1] / 1e5 > b[1] && p[0] / 1e5 < b[2] && p[1] / 1e5 < b[3]).length, box = [-128.45, 50.66, -127.8, 50.9];
    expect(near('camp', box)).toBeGreaterThan(9); expect(near('toilet', box)).toBeGreaterThan(8); expect(near('water', box)).toBeGreaterThan(6); expect(near('ranger', box)).toBeGreaterThan(1);
  });
  it('lets a newer saved copy replace the built-in one', () => {
    const all = [placeFeature([-120, 50], 'camp', 'Old')]; expect(mergePlaces([placeFeature([-120, 50], 'camp', 'New')], all).map((f) => f.properties!.name)).toEqual(['New']);
  });
});
describe('BC hunting closures', () => {
  const load = (id: string) => JSON.parse(readFileSync(`public/data/${id}.json`, 'utf8')).features as any[];
  const at = (p: number[]) => load('bc_noshoot').filter((f) => inPolygon({ type: 'MultiPolygon', coordinates: f.c.map((r: string[]) => r.map(decodeLine)) }, p)).map((f) => f.p.kind);
  it('finds the official closures at known spots', () => {
    expect(at([-119.25, 50.2])).toContain('both'); // Kalamalka Lake Park
    expect(at([-132.185, 59.683])).toContain('both'); // Shaman Island
    expect(at([-127.24, 54.752])).toContain('shoot'); // Hudson Bay Mountain
    expect(at([-122.5, 51.2])).toEqual([]); // open country
  });
  it('warns near a closure that has no mapped edge', () => {
    const pins = load('bc_noshoot_pins').map((f): GeoJSON.Feature => ({ type: 'Feature', properties: f.p, geometry: { type: 'Point', coordinates: f.c } })), elk = pins.find((f) => f.properties!.name === 'Jewel Lake')!;
    expect(nearPins(pins, (elk.geometry as GeoJSON.Point).coordinates as [number, number])[0].name).toBe('Jewel Lake'); expect(nearPins(pins, [-140, 60])).toEqual([]);
  });
});

describe('waypoint categories', () => {
  const wp = (id: string, tags?: string[], x = {}) => ({ id, kind: 'waypoint' as const, name: id, created: 0, visible: true, coords: [[-123, 49]], tags, ...x }), list = [wp('a', ['hunt', 'fish']), wp('b', ['hike']), wp('c')];
  const ids = (f: string[]) => list.filter((s) => matches(s, liveFilter(list, f))).map((s) => s.id);
  it('filters by any chosen activity', () => { expect(ids([])).toEqual(['a', 'b', 'c']); expect(ids(['fish'])).toEqual(['a']); expect(ids(['hunt', 'hike'])).toEqual(['a', 'b']); expect(ids([UNTAGGED])).toEqual(['c']); });
  it('ignores a filter that no longer matches anything', () => expect(ids(['ski'])).toEqual(['a', 'b', 'c']));
  it('never hides routes and tracks', () => expect(matches({ ...wp('r'), kind: 'route' }, ['hunt'])).toBe(true));
  it('counts a waypoint under each of its activities', () => expect(tagCounts(list).map((x) => [x[0], x[2]])).toEqual([['hike', 1], ['hunt', 1], ['fish', 1], [UNTAGGED, 1]]));
  it('drops unknown activities', () => { expect(cleanTags(['hunt', 'toString', 'hunt'])).toEqual(['hunt']); expect(cleanTags([])).toBeUndefined(); });
  it('writes categories to GPX, with a symbol other apps know', () => {
    const x = toGpx([wp('a', ['hunt', 'fish'], { type: 'water', note: 'n' })]); expect(x).toContain('<desc>n</desc><sym>Drinking Water</sym><type>Water</type><extensions><sb:waypoint type="water" activities="hunt fish"/></extensions></wpt>'); expect(typeFromSym('campground')).toBe('camp');
    expect(toGpx([wp('c')])).not.toContain('<extensions>');
  });
});

describe('sharing', () => {
  const s = { id: 'a', kind: 'waypoint' as const, name: 'Truck / "north"', created: 0, visible: true, coords: [[-123.1, 49.5]] };
  afterEach(() => vi.unstubAllGlobals());
  it('writes a waypoint as a message with a map link', () => expect(waypointText(s)).toBe('Truck / "north"\n49.50000, -123.10000\nhttps://www.google.com/maps/search/?api=1&query=49.50000%2C-123.10000'));
  it('gives the file a safe name', () => { expect(gpxFile([s], s.name).name).toBe('Truck  north.gpx'); expect(gpxFile([s], '///').name).toBe('export.gpx'); });
  it('tells a cancelled share from one the browser refused', async () => {
    for (const [name, want] of [['AbortError', 'cancelled'], ['NotAllowedError', 'failed']]) { vi.stubGlobal('navigator', { share: () => Promise.reject(new DOMException('x', name)) }); expect(await send({ text: 'x' })).toBe(want); }
    vi.stubGlobal('navigator', { share: () => Promise.resolve() }); expect(await send({ text: 'x' })).toBe('sent');
  });
});

describe('route points outside downloaded areas', () => {
  const area: BBox = [-123.3, 49.8, -122.8, 50.1], inside: [number, number] = [-123, 50], cape: [number, number] = [-128.41, 50.77];
  it('names the points that are not covered', () => {
    expect(outsideText([inside, inside], [area])).toBe(''); expect(outsideText([cape, cape], [area])).toMatch(/^These points are outside/); expect(outsideText([inside, cape], [area])).toMatch(/^Point 2 is outside/);
    expect(outsideText([cape, inside, cape], [area])).toMatch(/^Points 1 and 3 are outside/); expect(outsideText([cape, cape], [])).toMatch(/^These points/);
  });
});
