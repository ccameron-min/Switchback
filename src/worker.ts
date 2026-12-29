import { db } from './db';
import { setBase } from './base';
import { bboxContains, dist, gainLoss, lat2y, lon2x, type BBox, type LngLat } from './geo';
import { addOfficial, trailsIn } from './official';
import { MAIN, NET_Z, netIndex, officialTrails, squaresFor, squaresIn, WATER_Z, waterFile, waterIndex } from './netfiles';
import { DEM_MIN } from './majors';
import { packNames, unpack } from './routing/pack';
import { buildNetwork, levelStructures, mergeNetworks, type Network, type OsmElement } from './routing/network';
import { profileById, type Options } from './routing/profiles';
import { carryClimb, RouteError, Router, typeLabel, type RoutePoint, type RouteResult } from './routing/router';
import { findTrail, type TrailClass, type TrailHit } from './trail';
import { placeFeature, poiExtra, poiKind } from './places.ts';
import { decodeDem, loadTile, tileKey } from './tiles';

const Z = 12, dem = new Map<string, Promise<Dem | null>>();
interface Dem { z: number; h: Float32Array }
const coarse = new Map<string, Promise<Float32Array>>(); // one coarse tile covers many squares, so decode it once
function savedDem(z: number, x: number, y: number, b: ArrayBuffer) {
  if (z === Z) return decodeDem(b); const k = `${z}/${x}/${y}`; let t = coarse.get(k);
  if (!t) { if (coarse.size > 60) coarse.delete(coarse.keys().next().value!); coarse.set(k, t = decodeDem(b)); } return t;
}
/** Terrain for a zoom 12 square: the saved copy, a coarser saved one (whole regions keep those), or the live one. */
function demTile(x: number, y: number, online: boolean) {
  const k = `${x}/${y}`; let t = dem.get(k);
  if (!t) {
    t = (async (): Promise<Dem | null> => {
      const d = await db();
      for (let z = Z; z >= (online ? Z : DEM_MIN); z--) { const b = await d.get('tiles', tileKey('dem', z, x >> (Z - z), y >> (Z - z))); if (b) return { z, h: await savedDem(z, x >> (Z - z), y >> (Z - z), b) }; }
      if (!online) return null;
      try { return { z: Z, h: await decodeDem(await loadTile('dem', Z, x, y, AbortSignal.timeout(15000))) }; } catch { dem.delete(k); return demTile(x, y, false); }
    })().catch(() => null).then((v) => { if (!v) dem.delete(k); return v; });
    if (dem.size > 400) dem.delete(dem.keys().next().value!);
    dem.set(k, t);
  }
  return t;
}
function heightIn({ z, h: t }: Dem, lon: number, lat: number) {
  const X = lon2x(lon, z), Y = lat2y(lat, z), c = (v: number) => Math.max(0, Math.min(255, v)), px = c((X % 1) * 256 - .5), py = c((Y % 1) * 256 - .5);
  const x0 = Math.floor(px), y0 = Math.floor(py), x1 = Math.min(255, x0 + 1), y1 = Math.min(255, y0 + 1), fx = px - x0, fy = py - y0;
  return (t[y0 * 256 + x0] * (1 - fx) + t[y0 * 256 + x1] * fx) * (1 - fy) + (t[y1 * 256 + x0] * (1 - fx) + t[y1 * 256 + x1] * fx) * fy;
}
async function elevation(lon: number, lat: number, online = false): Promise<number> {
  const t = await demTile(Math.floor(lon2x(lon, Z)), Math.floor(lat2y(lat, Z)), online); return t ? heightIn(t, lon, lat) : NaN;
}

const BUDGET = 900e3; // points a phone can hold and search comfortably
interface Loaded { key: string; router: Router | null; /** a route point sits where nothing is saved */ gap: boolean; graded: Set<string>; byTile?: Map<string, number[]> }
let loaded: Loaded | undefined;
/** Loads the squares of the network that a route needs: saved ones first, then from the web. */
async function getRouter(at: LngLat[]): Promise<Loaded> {
  const index = await netIndex().catch(() => null), pick = index && at.length ? squaresFor(index, at, BUDGET) : { squares: [], main: false };
  const key = JSON.stringify(pick); if (loaded?.key === key) return loaded;
  const d = await db(), nets: Network[] = [], have = new Set<string>(); let lost = !index;
  const get = (z: number, x: number, y: number) => loadTile('net', z, x, y, AbortSignal.timeout(45000)).then((b) => unpack(b, z ? x * 512 + y : 0));
  for (let i = 0; i < pick.squares.length; i += 4) await Promise.all(pick.squares.slice(i, i + 4).map(async ({ x, y }) => { try { nets.push(await get(NET_Z, x, y)); have.add(`${x}-${y}`); } catch (e) { if ((e as Error).message.startsWith('Trail data')) throw e; lost = true; } }));
  if (pick.main || (lost && nets.length)) await get(...MAIN).then((n) => nets.push(n)).catch(() => { lost = true; });
  // areas saved before the network was hosted, and areas outside BC and Alberta, carry their own
  const b = [Math.min(...at.map((p) => p[0])), Math.min(...at.map((p) => p[1])), Math.max(...at.map((p) => p[0])), Math.max(...at.map((p) => p[1]))];
  const bare = at.filter((p) => !have.has(`${Math.floor(lon2x(p[0], NET_Z))}-${Math.floor(lat2y(p[1], NET_Z))}`)); let gap = false;
  if (lost || bare.length) {
    const own = (await d.getAll('regions')).filter((r) => r.bbox[0] < b[2] + .1 && r.bbox[2] > b[0] - .1 && r.bbox[1] < b[3] + .1 && r.bbox[3] > b[1] - .1), used: typeof own = [];
    for (const r of own) { const n = await d.get('networks', r.id); if (n?.ways.length) { nets.push(n); used.push(r); } }
    gap = bare.some((p) => !used.some((r) => bboxContains(r.bbox, [...p, ...p])));
  }
  // a missing list only means fewer trails, so a route still goes ahead without it
  const listed = have.size ? await officialTrails().then((l) => trailsIn(l, pick.squares.filter((q) => have.has(`${q.x}-${q.y}`)), NET_Z), () => { lost = true; return []; }) : [];
  const next: Loaded = { key, router: nets.length ? new Router(addOfficial(mergeNetworks(nets), listed)) : null, gap, graded: new Set() };
  loaded = lost ? undefined : next; return next; // try again next time if something was missing
}
/** Rivers, lakes and portages around a route. They come with the app, so nothing has to be saved first. */
let wet: Loaded | undefined;
async function getWater(at: LngLat[]): Promise<Loaded> {
  const { squares } = squaresFor(await waterIndex(), at, BUDGET, WATER_Z), key = JSON.stringify(squares); if (wet?.key === key) return wet;
  const nets = await Promise.all(squares.map(async ({ x, y }) => unpack(await waterFile(x, y), x * 512 + y)));
  return (wet = { key, router: nets.length ? new Router(mergeNetworks(nets)) : null, gap: false, graded: new Set() });
}
/** Reads heights for every point of the network in the squares a route passes through. Says whether there was anything new. */
async function grade(l: Loaded, routes: RouteResult[], online: boolean): Promise<boolean> {
  const n = l.router!.net, keyAt = (lon: number, lat: number) => `${Math.floor(lon2x(lon, Z))}/${Math.floor(lat2y(lat, Z))}`;
  if (!l.byTile) { l.byTile = new Map(); for (let i = 0; i < n.lon.length; i++) { const k = keyAt(n.lon[i], n.lat[i]), a = l.byTile.get(k); if (a) a.push(i); else l.byTile.set(k, [i]); } }
  const need = new Set<string>(); for (const r of routes) for (const c of r.coords) { const k = keyAt(c[0], c[1]); if (!l.graded.has(k)) need.add(k); }
  if (!need.size || need.size > 160) return false;
  const todo = [...need]; let any = false;
  await Promise.all(Array.from({ length: 8 }, async () => { for (let k; (k = todo.pop());) { const [x, y] = k.split('/').map(Number), t = await demTile(x, y, online); if (t) { any = true; l.graded.add(k); for (const i of l.byTile!.get(k) ?? []) n.ele[i] = heightIn(t, n.lon[i], n.lat[i]); } } }));
  if (any) levelStructures(n); return any;
}

/** Straight-line legs have no elevations yet: add points along them and read the terrain. */
async function fillElevation(r: RouteResult, online: boolean) {
  const out: number[][] = [], clock: number[] = [], moved: number[] = []; // moved: where each original position ended up
  r.coords.forEach((c, at) => {
    const l = out[out.length - 1];
    if (l && (c.length < 3 || l.length < 3)) for (let d = dist(l, c), n = Math.floor(d / 50), i = 1; i <= n; i++) { const f = i / (n + 1); out.push([l[0] + (c[0] - l[0]) * f, l[1] + (c[1] - l[1]) * f]); clock.push(r.clock[at - 1] + (r.clock[at] - r.clock[at - 1]) * f); }
    out.push(c); clock.push(r.clock[at]); moved.push(out.length - 1);
  });
  // read the terrain in parallel first; the loop below then finds it ready
  const need = new Map<string, [number, number]>(); for (const c of out) if (!Number.isFinite(c[2])) { const x = Math.floor(lon2x(c[0], Z)), y = Math.floor(lat2y(c[1], Z)); need.set(`${x}/${y}`, [x, y]); }
  const todo = [...need.values()].slice(0, 350); await Promise.all(Array.from({ length: 8 }, async () => { for (let q; (q = todo.pop());) await demTile(...q, online); }));
  for (const c of out) if (!Number.isFinite(c[2])) { const e = await elevation(c[0], c[1], online); if (Number.isFinite(e)) c[2] = e; else c.length = 2; }
  const bare = out.filter((c) => c.length < 3).length;
  if (bare > out.length * .05) r.warnings.push({ kind: 'climb', text: bare === out.length ? 'No terrain is saved here, so climb is missing and times are for flat ground.' : 'Terrain is missing for part of this route, so climb and time are too low.', at: out[0].slice(0, 2) as LngLat });
  const carries = r.carries?.map((x) => ({ ...x, from: moved[x.from] ?? 0, to: moved[x.to] ?? 0 })), base = { ...r, coords: out, clock, stops: r.stops.map((i) => moved[i] ?? 0) };
  if (carries) return { ...base, carries, ...carryClimb(out, carries) };
  return { ...base, ...gainLoss(out.map((c) => c[2] ?? NaN)) };
}

interface Named { name: string; kind: string; at: LngLat }
const NO_DATA = 'No trail data is saved here.', names = new Map<string, Named[]>();
/** The last square of the network that was tapped. */ let near: { k: string; n: Promise<Network> } | undefined;
const api = {
  async build({ region, texts }: { region: string; texts: string[] }) {
    const chunks = texts.map((t) => JSON.parse(t).elements as OsmElement[]), net = buildNetwork(chunks), features: GeoJSON.Feature[] = [], seen = new Set<string>();
    dem.clear();
    for (let i = 0; i < net.lon.length; i++) net.ele[i] = await elevation(net.lon[i], net.lat[i]);
    levelStructures(net);
    for (const els of chunks) for (const e of els) {
      const kind = e.tags && poiKind(e.tags), at = e.center ?? e, k = e.type + e.id; if (!kind || at.lon === undefined || seen.has(k)) continue;
      seen.add(k); const t = e.tags!;
      features.push(placeFeature([at.lon, at.lat!], kind, t.name, poiExtra(t)));
    }
    const d = await db(), tx = d.transaction(['networks', 'overlays'], 'readwrite');
    tx.objectStore('networks').put(net, region); tx.objectStore('overlays').put({ type: 'FeatureCollection', features }, `${region}/poi`);
    await tx.done; loaded = undefined;
    return { ways: net.ways.length, nodes: net.lon.length };
  },
  async route(m: { points: RoutePoint[]; profile: string; opts: Options; loop: boolean }) {
    const p = profileById(m.profile), net = m.points.slice(1).some((q) => !q.straight), online = navigator.onLine;
    const l = net ? await (p.kind === 'paddle' ? getWater : getRouter)(m.points.map((q) => q.at)) : null; if (net && !l!.router) throw new RouteError(p.kind === 'paddle' ? 'Paddling routes only cover BC and Alberta.' : NO_DATA);
    const r = l?.router ?? new Router(buildNetwork([])), go = () => r.route(m.points, p, m.opts, { loop: m.loop, alternatives: 2 });
    let out: RouteResult[];
    try { out = go(); } catch (e) { throw l?.gap && e instanceof RouteError ? new RouteError(NO_DATA) : e; }
    // slope changes the best way, so route again once the heights along it are known. Driving times barely depend on it.
    if (l) for (let i = 0; i < (p.kind === 'motor' ? 1 : 3) && (await grade(l, out, online)); i++) out = go();
    const far = out[0].distance > 400e3; return Promise.all(out.map((x) => fillElevation(x, online && !far)));
  },
  /** Roads and trails inside a saved area. */
  async count({ bbox: [w, s, e, n] }: { bbox: BBox }) {
    let c = 0; const seen = new Set<number>(), d = await db();
    for (const q of squaresIn(await netIndex(), [w, s, e, n])) { const b = await d.get('tiles', tileKey('net', NET_Z, q.x, q.y)); if (!b) continue; const net = await unpack(b, 1); for (const y of net.ways) if (!seen.has(y.id) && y.nodes.some((i) => net.lon[i] >= w && net.lon[i] <= e && net.lat[i] >= s && net.lat[i] <= n)) { seen.add(y.id); c++; } }
    return c;
  },
  /** Names of roads and trails in everything that is saved. */
  async search({ q }: { q: string }) {
    const d = await db(), k = q.toLowerCase(), hits = new Map<string, { name: string; kind: string; at: LngLat }>();
    for (const t of await d.getAllKeys('tiles', IDBKeyRange.bound('net/9/', 'net/9/~'))) {
      let l: Named[] | undefined = names.get(t);
      if (!l) { const h = await packNames((await d.get('tiles', t))!); l = h.names.map(([name, x, y, g]) => ({ name, kind: typeLabel(h.tags[g]), at: [x / 1e5, y / 1e5] as LngLat })); names.set(t, l); }
      for (const n of l) if (n.name.toLowerCase().includes(k) && !hits.has(n.name)) hits.set(n.name, n);
    }
    for (const id of await d.getAllKeys('networks')) { const n = await d.get('networks', id); for (const w of n!.ways) { const name = w.tags.name; if (name?.toLowerCase().includes(k) && !hits.has(name)) { const i = w.nodes[w.nodes.length >> 1]; hits.set(name, { name, kind: typeLabel(w.tags), at: [n!.lon[i], n!.lat[i]] }); } } }
    for (const { tags, line } of await officialTrails().catch(() => [])) if (tags.name?.toLowerCase().includes(k) && !hits.has(tags.name)) hits.set(tags.name, { name: tags.name, kind: `${typeLabel(tags)}, official record`, at: line[line.length >> 1].slice(0, 2) as LngLat });
    const rank = (s: string) => (s.toLowerCase() === k ? 0 : s.toLowerCase().startsWith(k) ? 1 : 2); return [...hits.values()].sort((a, b) => rank(a.name) - rank(b.name) || a.name.length - b.name.length).slice(0, 12);
  },
  /** The road or trail under a tap, from saved data first. Null when there is none, or nothing could be read. */
  async trail({ at, reach, want }: { at: LngLat; reach: number; want?: TrailClass }): Promise<TrailHit | null> {
    const x = Math.floor(lon2x(at[0], NET_Z)), y = Math.floor(lat2y(at[1], NET_Z)), k = `${x}-${y}`; let hit: TrailHit | null = null;
    if ((await netIndex().catch(() => null))?.files[k]) {
      if (near?.k !== k) { const n = loadTile('net', NET_Z, x, y, AbortSignal.timeout(20000)).then((b) => unpack(b, x * 512 + y)); near = { k, n }; n.catch(() => { if (near?.n === n) near = undefined; }); }
      hit = await near.n.then((n) => findTrail(n, at, reach, want)).catch(() => null);
    }
    if (!hit) { const d = await db(); for (const r of await d.getAll('regions')) if (!hit && bboxContains(r.bbox, [...at, ...at])) { const n = await d.get('networks', r.id); if (n?.ways.length) hit = findTrail(n, at, reach, want); } }
    return hit;
  },
  async elevation({ at }: { at: LngLat }) { return elevation(at[0], at[1], true); },
  async reset() { loaded = near = wet = undefined; dem.clear(); coarse.clear(); names.clear(); },
};
self.onmessage = async (e: MessageEvent) => {
  if (e.data.base) { setBase(e.data.base); return; }
  const { id, type, msg } = e.data as { id: number; type: keyof typeof api; msg: any };
  try { postMessage({ id, ok: await api[type](msg) }); }
  catch (err) { if (!(err instanceof RouteError)) console.error(err); postMessage({ id, err: (err as Error).message }); }
};
export type Api = typeof api;
