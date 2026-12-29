import { bearing, dist, gainLoss, haversine, project, type LngLat } from '../geo';
import { AGENCY, seasonText, type Agency } from '../official';
import { BLOCKS_MOTOR, FORD, GATE, LOCKED, type Network, type Tags } from './network';
import { isUnpaved, paddleMode, sacLevel, trackGrade, travelTime, type Options, type Profile } from './profiles';

export interface RoutePoint { at: LngLat; /** go straight from the previous point instead of following the network */ straight?: boolean; /** sleep here */ night?: boolean; name?: string; /** suggested by the app, so it may be replaced */ auto?: boolean }
export interface Warning { kind: string; text: string; at: LngLat }
export interface Cue { text: string; at: LngLat; dist: number }
/** A stretch where the boat is out of the water. */
export interface Carry { /** positions in coords */ from: number; to: number; distance: number; name: string; at: LngLat; /** `yes` is mapped as a portage, `maybe` is only a trail between two waters, `rough` has no trail at all */ kind: 'yes' | 'maybe' | 'rough'; hazards: string[] }
export interface RouteResult {
  coords: number[][]; distance: number; time: number; gain: number; loss: number; offNetwork: number;
  surfaces: { name: string; distance: number }[]; warnings: Warning[]; cues: Cue[];
  /** where each route point falls in coords */ stops: number[]; /** seconds since the start, one per coord */ clock: number[]; /** paddling only */ carries?: Carry[];
}
export class RouteError extends Error {}
/** A trail nobody has confirmed has to be this much better than a mapped one. */
const UNSURE = 1.3, OLD = 1.6;
const MAX_SNAP = 3000, CELL = .004;

interface Costs { speedF: Float32Array; speedB: Float32Array; pen: Float32Array; comp: Int32Array; opts: Options }
interface Snap { seg: number; t: number; pt: LngLat; d: number }
/** A segment travelled in direction dir (0 = a to b), covering positions from..to along it. */
interface Step { seg: number; dir: 0 | 1; from: number; to: number }

export class Router {
  private segA: Int32Array; private segB: Int32Array; private segWay: Int32Array; private segLen: Float64Array;
  private adjStart: Int32Array; private adj: Int32Array; private grid = new Map<number, number[]>();
  private cache = new Map<string, Costs>();

  constructor(readonly net: Network) {
    let m = 0; for (const w of net.ways) m += w.nodes.length - 1;
    this.segA = new Int32Array(m); this.segB = new Int32Array(m); this.segWay = new Int32Array(m); this.segLen = new Float64Array(m);
    const N = net.lon.length, deg = new Int32Array(N), { lon, lat } = net;
    let s = 0;
    net.ways.forEach((w, wi) => {
      for (let i = 1; i < w.nodes.length; i++, s++) {
        const a = w.nodes[i - 1], b = w.nodes[i];
        this.segA[s] = a; this.segB[s] = b; this.segWay[s] = wi; this.segLen[s] = haversine(lon[a], lat[a], lon[b], lat[b]);
        deg[a]++; deg[b]++;
        // walk the segment at sub-cell spacing; cheaper than its bounding box for long ferry legs
        const steps = Math.ceil(Math.max(Math.abs(lon[b] - lon[a]), Math.abs(lat[b] - lat[a])) / (CELL / 2)) || 1;
        let last = -1;
        for (let k = 0; k <= steps; k++) {
          const key = this.cell(Math.floor((lon[a] + ((lon[b] - lon[a]) * k) / steps) / CELL), Math.floor((lat[a] + ((lat[b] - lat[a]) * k) / steps) / CELL));
          if (key === last) continue;
          last = key;
          const c = this.grid.get(key); if (c) c.push(s); else this.grid.set(key, [s]);
        }
      }
    });
    this.adjStart = new Int32Array(N + 1);
    for (let i = 0; i < N; i++) this.adjStart[i + 1] = this.adjStart[i] + deg[i];
    const at = this.adjStart.slice(); this.adj = new Int32Array(2 * m);
    for (let i = 0; i < m; i++) { this.adj[at[this.segA[i]]++] = i * 2; this.adj[at[this.segB[i]]++] = i * 2 + 1; }
  }
  private cell(x: number, y: number) { return (x + 100000) * 200000 + (y + 100000); }

  private costs(p: Profile, o: Options): Costs {
    const key = p.id + JSON.stringify(o), hit = this.cache.get(key); if (hit) return hit;
    const W = this.net.ways.length, speedF = new Float32Array(W), speedB = new Float32Array(W), pen = new Float32Array(W);
    this.net.ways.forEach(({ tags: t }, i) => {
      const r = p.ride(t, o); if (!r) return;
      pen[i] = Math.max(1, r.pen) * (t.mapped && t.official ? OLD : t.official ? UNSURE : 1); speedF[i] = r.speed; speedB[i] = r.back ?? r.speed;
      if (p.kind !== 'motor' && p.kind !== 'bike') return;
      const ow = (p.kind === 'bike' && t['oneway:bicycle']) || t.oneway;
      if (ow === '-1') speedF[i] = 0;
      else if (/^(yes|1|true)$/.test(ow ?? '') || (!ow && (t.junction === 'roundabout' || t.highway === 'motorway'))) speedB[i] = 0;
    });
    // connected components, so points snap to a trail that can actually reach the others
    const parent = new Int32Array(this.net.lon.length).map((_, i) => i);
    const find = (a: number) => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
    for (let i = 0; i < this.segA.length; i++)
      if (pen[this.segWay[i]] && !this.blocked(p, this.segA[i]) && !this.blocked(p, this.segB[i])) parent[find(this.segA[i])] = find(this.segB[i]);
    const comp = parent.map((_, i) => find(i)), c = { speedF, speedB, pen, comp, opts: o };
    if (this.cache.size > 12) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, c); return c;
  }
  private blocked(p: Profile, n: number) { return p.kind === 'motor' && (this.net.flags[n] & (BLOCKS_MOTOR | LOCKED)) !== 0; }

  /** Nearest usable point on each connected network within reach. */
  private snaps(at: LngLat, c: Costs, strict = false): Map<number, Snap> {
    const best = new Map<number, Snap>(), { lon, lat } = this.net, cx = Math.floor(at[0] / CELL), cy = Math.floor(at[1] / CELL);
    const cellM = CELL * 111320 * Math.cos((at[1] * Math.PI) / 180), seen = new Set<number>();
    let nearest = Infinity;
    for (let r = 0; (r - 1) * cellM < Math.min(MAX_SNAP, nearest * 2 + 400); r++)
      for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y++) {
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r) continue;
        for (const s of this.grid.get(this.cell(x, y)) ?? []) {
          if (seen.has(s) || !c.pen[this.segWay[s]]) continue;
          seen.add(s);
          const a = this.segA[s], b = this.segB[s], q = project(at, [lon[a], lat[a]], [lon[b], lat[b]]);
          if (q.d > MAX_SNAP) continue;
          if (q.d < nearest) nearest = q.d;
          const old = best.get(c.comp[a]);
          if (!old || q.d < old.d) best.set(c.comp[a], { seg: s, t: q.t, pt: q.pt, d: q.d });
        }
      }
    // a boat can't cut across land to reach other water, so only what is right beside the point counts
    if (strict) for (const [k, v] of best) if (v.d > nearest + 100) best.delete(k);
    return best;
  }

  private segTime(s: number, dir: number, frac: number, p: Profile, c: Costs) {
    const v = (dir ? c.speedB : c.speedF)[this.segWay[s]]; if (!v) return Infinity;
    const up = this.net.ele[this.segB[s]] - this.net.ele[this.segA[s]];
    const g = Number.isFinite(up) ? up / Math.max(this.segLen[s], 8) : 0;
    if (p.kind === 'paddle') { const t = this.net.ways[this.segWay[s]].tags; return t.portage ? travelTime('foot', v, p.vmax, this.segLen[s] * frac, dir ? -g : g) : (this.segLen[s] * frac) / (v / 3.6); }
    return travelTime(p.kind, v, p.vmax, this.segLen[s] * frac, dir ? -g : g);
  }

  private search(from: Snap, to: Snap, p: Profile, c: Costs, used: Map<number, number> | null): { steps: Step[]; cost: number } | null {
    const { net } = this, N = net.lon.length, g = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), done = new Uint8Array(N);
    const mult = (s: number) => c.pen[this.segWay[s]] * (used?.get(s) ?? 1), motor = p.kind === 'motor';
    const cost = (s: number, dir: number, frac: number) => { const t = this.segTime(s, dir, frac, p, c); return t === Infinity ? t : t * mult(s); };
    const heap = new Heap(), vm = p.vmax / 3.6, h = (n: number) => (haversine(net.lon[n], net.lat[n], to.pt[0], to.pt[1]) / vm) * .999;
    const wait = (n: number) => (motor && net.flags[n] & GATE ? 60 : 0) + (net.flags[n] & FORD ? 60 : 0);
    const push = (n: number, v: number, via: number) => { if (v < g[n]) { g[n] = v; prev[n] = via; heap.push(n, v + h(n)); } };
    const fs = from.seg, ts = to.seg;
    let best = Infinity, end = -2;
    if (fs === ts) { best = cost(fs, to.t >= from.t ? 0 : 1, Math.abs(to.t - from.t)); if (best < Infinity) end = -1; }
    push(this.segB[fs], cost(fs, 0, 1 - from.t), -3);
    push(this.segA[fs], cost(fs, 1, from.t), -4);
    while (heap.size) {
      const n = heap.pop(); if (done[n]) continue;
      done[n] = 1;
      if (g[n] + h(n) >= best) break;
      if (this.blocked(p, n)) continue;
      const base = g[n] + wait(n);
      if (n === this.segA[ts]) { const t = base + cost(ts, 0, to.t); if (t < best) { best = t; end = n * 2; } }
      if (n === this.segB[ts]) { const t = base + cost(ts, 1, 1 - to.t); if (t < best) { best = t; end = n * 2 + 1; } }
      for (let i = this.adjStart[n]; i < this.adjStart[n + 1]; i++) {
        const e = this.adj[i], s = e >> 1; if (!c.pen[this.segWay[s]]) continue;
        const m = e & 1 ? this.segA[s] : this.segB[s]; if (!done[m]) push(m, base + cost(s, e & 1, 1), e);
      }
    }
    if (best === Infinity) return null;
    if (end === -1) return { cost: best, steps: [{ seg: fs, dir: to.t >= from.t ? 0 : 1, from: from.t, to: to.t }] };
    const ed = (end & 1) as 0 | 1, steps: Step[] = [{ seg: ts, dir: ed, from: ed, to: to.t }];
    let n = end >> 1;
    while (prev[n] >= 0) {
      const s = prev[n] >> 1, dir = (prev[n] & 1) as 0 | 1;
      steps.push({ seg: s, dir, from: dir, to: 1 - dir }); n = dir ? this.segB[s] : this.segA[s];
    }
    steps.push(prev[n] === -3 ? { seg: fs, dir: 0, from: from.t, to: 1 } : { seg: fs, dir: 1, from: from.t, to: 0 });
    return { steps: steps.reverse(), cost: best };
  }

  /** The best route first, then genuinely different alternatives for simple A-to-B trips. */
  route(points: RoutePoint[], p: Profile, o: Options, opts: { loop?: boolean; alternatives?: number } = {}): RouteResult[] {
    if (points.length < 2) throw new RouteError('Add at least two points.');
    const c = this.costs(p, o), pts: RoutePoint[] = opts.loop ? [...points, { at: points[0].at }] : points;
    const snaps = this.pickSnaps(pts, p, c), used = new Map<number, number>();
    const run = (mult: Map<number, number> | null) => {
      const legs: (Step[] | null)[] = [];
      for (let i = 1; i < pts.length; i++) {
        if (pts[i].straight) { legs.push(null); continue; }
        const home = opts.loop && i === pts.length - 1, r = this.search(snaps[i - 1]!, snaps[i]!, p, c, home ? used : mult);
        if (!r) throw new RouteError(`No ${p.name.toLowerCase()} route from point ${i} to ${home ? 'the start' : i + 1}. ${p.kind === 'paddle' ? PADDLE_HINT : 'A one-way road, closure or the difficulty limit may be in the way.'}`);
        if (opts.loop) for (const s of r.steps) used.set(s.seg, 5); // steer the way home off the way out
        legs.push(r.steps);
      }
      return legs;
    };
    const first = run(null), results = [this.describe(pts, snaps, first, p, c)];
    const want = opts.alternatives ?? 0;
    if (!opts.loop && pts.length === 2 && !pts[1].straight && want) {
      const mult = new Map<number, number>(), kept = [new Set(first[0]!.map((s) => s.seg))];
      const len = (x: Iterable<number>) => { let d = 0; for (const s of x) d += this.segLen[s]; return d; };
      let last = first[0]!;
      for (let k = 0; k < 5 && results.length <= want; k++) {
        for (const s of last) mult.set(s.seg, (mult.get(s.seg) ?? 1) * 1.7);
        const legs = run(mult); last = legs[0]!;
        const segs = new Set(last.map((s) => s.seg)), total = len(segs) || 1;
        const overlap = Math.max(...kept.map((a) => len([...segs].filter((s) => a.has(s))) / total));
        if (overlap >= .7) continue;
        const d = this.describe(pts, snaps, legs, p, c);
        if (d.time < results[0].time * 1.8) { kept.push(segs); results.push(d); }
      }
    }
    return results;
  }

  private pickSnaps(pts: RoutePoint[], p: Profile, c: Costs): (Snap | null)[] {
    const out: (Snap | null)[] = pts.map(() => null), act = p.name.toLowerCase();
    // each run of network-following legs has to live on a single connected network
    for (let i = 0; i < pts.length - 1;) {
      if (pts[i + 1].straight) { i++; continue; }
      let j = i + 1; while (j + 1 < pts.length && !pts[j + 1].straight) j++;
      const cands = pts.slice(i, j + 1).map((q) => this.snaps(q.at, c, p.kind === 'paddle'));
      cands.forEach((m, k) => { if (!m.size) throw new RouteError(`Point ${i + k + 1} is more than ${MAX_SNAP / 1000} km from anything open to ${act}.`); });
      let best = Infinity, comp = -1;
      for (const id of cands[0].keys()) {
        let sum = 0; for (const m of cands) sum += m.get(id)?.d ?? Infinity;
        if (sum < best) { best = sum; comp = id; }
      }
      if (comp < 0) throw new RouteError(p.kind === 'paddle' ? `No mapped water or portage joins these points. ${PADDLE_HINT}` : `These points aren't connected for ${act} at this setting. Try another activity, a higher difficulty, or a straight-line segment.`);
      cands.forEach((m, k) => { out[i + k] = m.get(comp)!; });
      i = j;
    }
    return out;
  }

  private describe(pts: RoutePoint[], snaps: (Snap | null)[], legs: (Step[] | null)[], p: Profile, c: Costs): RouteResult {
    const { net } = this, coords: number[][] = [], surf = new Map<string, number>(), warnings: Warning[] = [], cues: Cue[] = [], stops = [0], clock: number[] = [];
    let distance = 0, time = 0, offNetwork = 0, lastName: string | null = null, lastBearing = NaN;
    const warned = new Set<string>(), water = p.kind === 'paddle', carries: Carry[] = [], against = new Map<string, { d: number; at: LngLat }>(), open = new Map<string, LngLat>(); let carry: (Carry & { cue: Cue; sure: number; unsure: number }) | null = null; let onRiver = false; // side channels often have no name
    const official = { d: 0, names: new Set<string>(), who: new Set<string>(), reserve: false, year: Infinity, at: null as LngLat | null };
    const land = () => { if (!carry) return; const { cue, sure, unsure, ...x } = carry; carry = null; if (x.kind !== 'rough' && unsure > sure / 2) x.kind = 'maybe'; x.to = coords.length - 1; cue.text = `${x.kind === 'rough' ? 'Get out and find a way around' : 'Take out and carry'} ${metres(x.distance)}${x.kind === 'rough' ? hazardText(x.hazards) : x.name ? ` on ${x.name}` : ''}`; if (x.distance >= 5) carries.push(x); };
    const warn = (kind: string, text: string, at: LngLat, key = kind + text) => { if (!warned.has(key)) { warned.add(key); warnings.push({ kind, text, at }); } };
    const add = (q: number[]) => { const l = coords[coords.length - 1]; if (!l || l[0] !== q[0] || l[1] !== q[1]) { coords.push(q); clock.push(time); } };
    const tally = (k: string, d: number) => surf.set(k, (surf.get(k) ?? 0) + d);
    const straight = (a: LngLat, b: LngLat) => {
      const d = dist(a, b); if (d < 1) return; if (water && d > 200) warn('line', `Straight line of ${metres(d)}, not checked for land, falls or rapids.`, a, `line${a}`);
      add(a); time += d / ((p.kind === 'motor' || p.kind === 'bike' ? 5 : water ? 4 : 2.2) / 3.6);
      add(b); distance += d; offNetwork += d; tally(water ? 'Straight line' : 'Off-trail', d);
    };
    legs.forEach((steps, i) => {
      const from = snaps[i], to = snaps[i + 1];
      if (!steps) { land(); cues.push({ text: water ? 'Straight line, not checked for land or hazards' : 'Straight line, no mapped trail', at: pts[i].at, dist: distance }); straight(pts[i].at, pts[i + 1].at); lastName = null; lastBearing = NaN; stops.push(Math.max(0, coords.length - 1)); return; }
      if (from!.d > 25 && (i === 0 || pts[i].straight)) straight(pts[i].at, from!.pt);
      for (const s of steps) {
        const a = this.segA[s.seg], b = this.segB[s.seg], w = net.ways[this.segWay[s.seg]], t = w.tags;
        const frac = Math.abs(s.to - s.from), len = this.segLen[s.seg] * frac; if (len < .01) continue;
        const at = (f: number) => [net.lon[a] + (net.lon[b] - net.lon[a]) * f, net.lat[a] + (net.lat[b] - net.lat[a]) * f, net.ele[a] + (net.ele[b] - net.ele[a]) * f];
        const p0 = at(s.from), p1 = at(s.to), here: LngLat = [p0[0], p0[1]], node = s.dir ? b : a;
        const name = wayName(t), br = bearing(p0, p1), turn = Number.isNaN(lastBearing) ? 0 : ((br - lastBearing + 540) % 360) - 180;
        if (water) {
          const mode = paddleMode(t, c.opts, s.dir === 1), kind = mode === 'rough' ? 'rough' : t.portage === 'yes' ? 'yes' : 'maybe', hz = t.hz ? `${t.hzname ?? HAZARD[t.hz]}` : '';
          if (mode === 'paddle') { if (carry) { land(); lastName = null; onRiver = false; } }
          else {
            // a landing or a hazard at either end belongs to the carry beside it
            if (!carry) { const cue: Cue = { text: '', at: here, dist: distance }; cues.push(cue); carry = { from: Math.max(0, coords.length - 1), to: 0, distance: 0, name: '', at: here, kind: 'yes', hazards: [], cue, sure: 0, unsure: 0 }; }
            carry.distance += len; carry.name ||= t.portage ? t.name ?? '' : ''; if (kind === 'rough') carry.kind = kind; else if (t.portage === 'yes') carry.sure += len; else if (t.portage === 'maybe') carry.unsure += len; if (hz && !carry.hazards.includes(hz)) carry.hazards.push(hz);
          }
          if (mode === 'paddle') {
            const on = t.name ?? (t.water === 'lake' ? 'unnamed lake' : onRiver ? lastName! : 'unnamed river'), run = t.hz === 'rapids';
            onRiver = t.water === 'river'; if (on !== lastName) cues.push({ text: `${lastName === null ? 'Paddle' : 'Continue onto'} ${on}`, at: here, dist: distance }); lastName = on;
            if (run) warn('rapids', `Rapids to run: ${t.hzname ?? `on ${on}`}, ${t.grade ? `grade ${t.grade.replace(/\s*;\s*/g, ' or ')}` : 'no grade mapped'}. Scout from shore first.`, here, 'rapids' + w.id);
            if (+(t.open ?? 0) >= 600 && !open.has(on)) open.set(on, here);
            if (t.intermittent === 'yes') warn('season', `${on}: can be dry for part of the year`, here);
            if (t.water === 'river' && s.dir === 1) { const u = against.get(on); if (u) u.d += len; else against.set(on, { d: len, at: here }); }
          }
        } else if (name !== lastName) cues.push({ text: lastName === null ? `Start on ${name}` : `${turnWord(turn)} onto ${name}`, at: here, dist: distance });
        else if (Math.abs(turn) > 50 && this.adjStart[node + 1] - this.adjStart[node] > 2) cues.push({ text: `${turnWord(turn)} to stay on ${name}`, at: here, dist: distance });
        if (!water) lastName = name; lastBearing = br;
        if (s.from === s.dir) {
          if (net.flags[node] & FORD) warn('ford', 'Water crossing (ford)', here, 'ford' + node);
          if (p.kind === 'motor' && net.flags[node] & GATE) warn('gate', 'Gate, may be locked', here, 'gate' + node);
        }
        if (t.official) { official.d += len; official.at ??= here; official.who.add(AGENCY[t.official as Agency]); if (t.name) official.names.add(t.name); official.reserve ||= !!t.reserve; if (t.mapped) official.year = Math.min(official.year, +t.mapped); if (t.limits) warn('season', `${name}: restricted in ${seasonText(t.limits)}. Check with Parks Canada first.`, here); }
        if (/^(permit|customers|destination)$/.test(t.access ?? '')) warn('access', `${name}: access is "${t.access}"`, here);
        if ((t.ford ?? 'no') !== 'no') warn('ford', 'Water crossing (ford)', here, 'fordway' + w.id);
        if (t.tidal === 'yes' || t.flood_prone === 'tidal') warn('tide', `${name}: covered at high tide`, here);
        if (t.route === 'ferry') warn('ferry', `Ferry: ${t.name ?? 'check the schedule'}`, here);
        if ((t.seasonal ?? 'no') !== 'no') warn('season', `${name}: seasonal`, here);
        if (t.toll === 'yes' && p.kind === 'motor') warn('toll', `${name}: toll`, here);
        if (p.kind === 'foot' && sacLevel(t) >= 4) warn('terrain', `${name}: alpine terrain, expect exposure`, here);
        if (p.kind === 'motor') {
          if ((t['4wd_only'] ?? 'no') !== 'no') warn('terrain', `${name}: 4WD only`, here);
          else if (trackGrade(t) === 5) warn('terrain', `${name}: rough, unimproved track`, here);
          if (t.highway === 'track' && !t.motor_vehicle && !t.motorcar && !t.access) warn('access', 'Some tracks here have no mapped vehicle rules. Check signs and closures.', here);
        }
        add(p0); time += this.segTime(s.seg, s.dir, frac, p, c); add(p1); distance += len; tally(water ? { paddle: t.water === 'lake' ? 'Lake' : 'River', carry: 'Portage', rough: 'Rough carry' }[paddleMode(t, c.opts, s.dir === 1)] : surfaceLabel(t), len);
      }
      if (i === legs.length - 1 || !legs[i + 1]) land();
      if (to!.d > 25 && (i === legs.length - 1 || pts[i + 2].straight)) straight(to!.pt, pts[i + 1].at);
      stops.push(Math.max(0, coords.length - 1));
    });
    if (official.d >= 50) { const l = [...official.names]; warnings.unshift({ kind: 'official', at: official.at!, text: `${metres(official.d)} on official trails not confirmed on the ground${l.length ? `: ${l.slice(0, 3).join(', ')}${l.length > 3 ? ` and ${l.length - 3} more` : ''}` : ''}. Listed by ${[...official.who].join(' and ')}.${official.reserve ? ' Some of it is only land reserved for a trail.' : ''}${official.year < Infinity ? ` Some of it comes from map data as old as ${official.year} and may be gone.` : ''}` }); }
    cues.push({ text: 'Arrive', at: pts[pts.length - 1].at, dist: distance });
    const { gain, loss } = water ? carryClimb(coords, carries) : gainLoss(coords.map((q) => q[2] ?? NaN));
    if (water) {
      for (const [on, u] of against) if (u.d > 200) warn('current', `Upstream on ${on} for ${metres(u.d)}. The current may be too strong to paddle against.`, u.at);
      if (open.size) warn('open', `Open water, over 300 m from shore: ${[...open.keys()].join(', ')}. Wind and waves can build fast.`, [...open.values()][0]);
      for (const x of carries) if (x.kind === 'rough') warn('carry', `No trail is mapped ${x.hazards.length ? `around ${x.hazards.join(', ')}` : 'here'}, ${metres(x.distance)}. There may be no safe way past.`, x.at, 'carry' + x.from); else if (x.kind === 'maybe') warn('carry', `Possible portage, not confirmed: ${metres(x.distance)}${x.name ? ` on ${x.name}` : ''}`, x.at, 'carry' + x.from);
      const w = ['carry', 'rapids', 'open', 'current']; warnings.sort((a, b) => +b.text.startsWith('No trail') - +a.text.startsWith('No trail') || w.indexOf(b.kind) - w.indexOf(a.kind) || 0);
    }
    return { ...(water && { carries }), coords, distance, time, gain, loss, offNetwork, warnings, cues, stops, clock, surfaces: [...surf].map(([name, d]) => ({ name, distance: d })).sort((x, y) => y.distance - x.distance) };
  }

  /** Named roads and trails, for offline search. */
}

const PADDLE_HINT = 'Try a higher setting, or add a straight line where you know a way through.';
const HAZARD: Record<string, string> = { rapids: 'rapids', falls: 'a waterfall', dam: 'a dam', weir: 'a weir', tunnel: 'a tunnel or culvert' };
const hazardText = (l: string[]) => (l.length ? `, past ${l.join(', ')}` : '');
const metres = (d: number) => (d < 1000 ? `${Math.max(10, Math.round(d / 10) * 10)} m` : `${(d / 1000).toFixed(1)} km`);
/** Climb on the carries only. Heights along water are mostly noise in the terrain data. */
export function carryClimb(coords: number[][], carries: Carry[]) { let gain = 0, loss = 0; for (const x of carries) { const g = gainLoss(coords.slice(x.from, x.to + 1).map((q) => q[2] ?? NaN)); gain += g.gain; loss += g.loss; } return { gain, loss }; }

const turnWord = (t: number) => { const a = Math.abs(t); return a < 25 ? 'Continue' : a > 150 ? 'Turn back' : `${a < 55 ? 'Bear' : a > 120 ? 'Sharp' : 'Turn'} ${t > 0 ? 'right' : 'left'}`; };
export function typeLabel(t: Tags) {
  const h = t.highway ?? '';
  if (t.route === 'ferry') return 'ferry';
  if (!h) return t['piste:type'] === 'nordic' ? 'ski trail' : t.official ? (t['piste:type'] ? 'winter trail' : 'snowmobile trail') : 'ski tour';
  return h === 'track' ? 'track' : /^(path|bridleway)$/.test(h) ? 'trail' : /^(footway|pedestrian)$/.test(h) ? 'walkway' : h === 'steps' ? 'steps' : h === 'cycleway' ? 'bike path' : 'road';
}
const wayName = (t: Tags) => t.name ?? t.ref ?? `unnamed ${typeLabel(t)}`;
function surfaceLabel(t: Tags) {
  if (t.route === 'ferry') return 'Ferry';
  if (!t.highway) return t.official && t['piste:type'] !== 'nordic' ? 'Winter trail' : 'Ski trail';
  if (/^(path|footway|bridleway|steps|cycleway|pedestrian)$/.test(t.highway)) return /^(paved|asphalt|concrete|paving)/.test(t.surface ?? '') ? 'Paved path' : 'Trail';
  return t.highway === 'track' ? 'Track' : isUnpaved(t) ? 'Gravel road' : 'Paved road';
}

class Heap {
  private n: number[] = []; private k: number[] = [];
  get size() { return this.n.length; }
  push(node: number, key: number) {
    const { n, k } = this; let i = n.length; n.push(node); k.push(key);
    while (i) { const p = (i - 1) >> 1; if (k[p] <= key) break; n[i] = n[p]; k[i] = k[p]; i = p; }
    n[i] = node; k[i] = key;
  }
  pop(): number {
    const { n, k } = this, top = n[0], node = n.pop()!, key = k.pop()!, len = n.length;
    if (len) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= len) break; if (c + 1 < len && k[c + 1] < k[c]) c++; if (k[c] >= key) break; n[i] = n[c]; k[i] = k[c]; i = c; }
      n[i] = node; k[i] = key;
    }
    return top;
  }
}
