import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ICONS } from '../src/map';
import { compactPaddle, middle, PADDLE, paddleInfo, PADDLE_KINDS, paddleKind, paddleProps } from '../src/paddle';
import { DOWNLOADABLE, OVERLAYS } from '../src/sources';

const way = (id: number, line: number[][], tags: Record<string, string>) => ({ type: 'way', id, tags, geometry: line.map(([lon, lat]) => ({ lon, lat })), bounds: { minlon: Math.min(...line.map((p) => p[0])), maxlon: Math.max(...line.map((p) => p[0])), minlat: Math.min(...line.map((p) => p[1])), maxlat: Math.max(...line.map((p) => p[1])) } });
const node = (id: number, lon: number, lat: number, tags: Record<string, string>) => ({ type: 'node', id, lon, lat, tags });
describe('rapids, falls, dams and launches', () => {
  it('are sorted by tag, leaving out beaver dams', () => {
    expect([{ waterway: 'rapids' }, { waterway: 'waterfall' }, { natural: 'waterfall' }, { waterway: 'dam' }, { waterway: 'weir' }, { leisure: 'slipway' }, { leisure: 'slipway', access: 'private' }, { whitewater: 'egress' }, { waterway: 'river' }, { waterway: 'dam', natural: 'beaver_dam' }, { waterway: 'dam', name: "World's Largest Beaver Dam" }].map((t) => paddleKind(t as any))).toEqual(['rapids', 'falls', 'falls', 'dam', 'weir', 'launch', 'private', 'launch', null, null, null]);
  });
  it('keep only details that make sense', () => {
    expect(paddleProps({ waterway: 'rapids', rapids: '2;3+' }).g).toBe('2;3+'); expect(paddleProps({ waterway: 'rapids', rapids: 'yes' })).toEqual({ k: 'rapids' }); expect(paddleProps({ waterway: 'waterfall', height: '20 m' }).h).toBe('20'); expect(paddleProps({ waterway: 'waterfall', height: 'tall' }).h).toBeUndefined(); expect(paddleProps({ leisure: 'slipway', website: 'javascript:alert(1)' }).url).toBeUndefined();
  });
  it('join rapids drawn end to end, whichever way each was drawn', () => {
    const a = [-123, 50], b = [-123, 50.001], c = [-123, 50.002], d = [-123, 50.003], t = { waterway: 'rapids' };
    const { features: f } = compactPaddle([way(1, [a, b], t), way(2, [c, b], t), way(3, [c, d], t), way(1, [a, b], t)]); expect(f).toHaveLength(1); expect(f[0].c).toEqual([-123, 50.0015]); expect(f[0].p.l).toBe(330);
    expect(compactPaddle([way(1, [a, b], t), way(2, [b, c], t), way(3, [b, [-122.99, 50.002]], t)]).features).toHaveLength(3); // a split channel stays apart
    expect(compactPaddle([way(1, [a, b], { ...t, name: 'One' }), way(2, [b, c], { ...t, name: 'Two' })]).features).toHaveLength(2);
  });
  it('cope with rapids that form a ring', () => { const p = [[-123, 50], [-123, 50.001], [-122.999, 50.001]], t = { waterway: 'rapids' }; expect(compactPaddle([way(1, [p[0], p[1]], t), way(2, [p[1], p[2]], t), way(3, [p[2], p[0]], t)]).features).toHaveLength(1); });
  it('show the same thing once, but never hide a different name or kind', () => {
    const at = (tags: any, i: number) => node(i, -123 + i * .0001, 50, tags); const n = (...t: any[]) => compactPaddle(t.map(at)).features.map((f) => f.p.name ?? f.p.k);
    expect(n({ waterway: 'dam' }, { waterway: 'dam', name: 'Big Dam' })).toEqual(['Big Dam']); expect(n({ waterway: 'waterfall', name: 'Upper' }, { waterway: 'waterfall', name: 'Lower' })).toHaveLength(2); expect(n({ waterway: 'dam' }, { leisure: 'slipway' })).toHaveLength(2);
  });
  it('find the middle of a line', () => { expect(middle([[0, 0], [0, 1], [0, 4]])[1]).toBeCloseTo(2, 3); });
  it('explain each one plainly', () => {
    expect(paddleInfo({ k: 'rapids', l: 420, g: '2;3+' })).toMatchObject({ title: 'Rapids', rows: ['About 420 m long. The pin is at the middle, so the rapids start before it.', 'Grade on the map: 2 or 3+'] }); expect(paddleInfo({ k: 'dam', name: 'Daisy Lake Dam' }).rows).toEqual(['Get out well upstream and carry around. The water below can trap a boat or a swimmer.']);
    expect(paddleInfo({ k: 'private', name: 'Yacht Club', a: 'private', tr: 0, fee: '$30' }).rows).toEqual(['Private boat launch', 'Private. Ask before using it.', 'Hand launch only, no trailers', 'Fee: $30']); expect(paddleInfo({ k: 'launch', w: 'out' }).title).toBe('Take-out');
  });
  it('ship inside the app, all in range and readable', () => {
    const f = JSON.parse(readFileSync('public/data/paddle.json', 'utf8')).features as any[]; expect(PADDLE.file).toBe(true); expect(OVERLAYS).toContain(PADDLE); expect(DOWNLOADABLE).not.toContain(PADDLE); expect(f.length).toBeGreaterThan(12000);
    for (const k of Object.values(PADDLE_KINDS)) expect(ICONS[k.icon]).toBeTruthy();
    for (const x of f) { if (!PADDLE_KINDS[x.p.k] || x.c[0] < -139.1 || x.c[0] > -109.9 || x.c[1] < 48.2 || x.c[1] > 60.1) throw new Error(JSON.stringify(x)); const i = paddleInfo(x.p), s = [i.title, ...i.rows, i.note].join(); if (/undefined|NaN|null/.test(s)) throw new Error(s); }
  });
});
