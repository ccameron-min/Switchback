import { haversine } from '../geo';

export type Tags = Record<string, string>;
export interface Way { id: number; tags: Tags; nodes: Int32Array }
/** Routable OpenStreetMap ways for one area. Way nodes index into the parallel node arrays. */
export interface Network { ways: Way[]; ids: Float64Array; lon: Float64Array; lat: Float64Array; ele: Float32Array; flags: Uint8Array }
export const GATE = 1, BLOCKS_MOTOR = 2, FORD = 4, LOCKED = 8;

const KEEP = new Set(['highway', 'name', 'ref', 'surface', 'tracktype', 'smoothness', '4wd_only', 'access', 'foot', 'bicycle', 'horse',
  'vehicle', 'motor_vehicle', 'motorcar', 'motorcycle', 'atv', 'ohv', 'snowmobile', 'ski', 'wheelchair', 'oneway', 'oneway:bicycle', 'junction',
  'maxspeed', 'sac_scale', 'trail_visibility', 'mtb:scale', 'route', 'piste:type', 'bridge', 'tunnel', 'ford', 'seasonal', 'toll', 'service', 'tidal', 'flood_prone']);

export interface OsmElement {
  type: string; id: number; tags?: Tags; nodes?: number[]; geometry?: { lat: number; lon: number }[];
  lat?: number; lon?: number; center?: { lat: number; lon: number };
}

export function nodeFlags(t: Tags): number {
  let f = 0;
  if ((t.ford && t.ford !== 'no') || t.highway === 'ford') f |= FORD;
  const b = t.barrier;
  if (b && /gate|chain/.test(b)) { f |= GATE; if (t.locked === 'yes') f |= LOCKED; }
  else if (b && /bollard|block|barrier|log|debris|stile/.test(b)) f |= BLOCKS_MOTOR;
  return f;
}

/** Parse Overpass `out body geom` elements, dropping duplicates where download chunks overlap. */
export function buildNetwork(chunks: OsmElement[][]): Network {
  const index = new Map<number, number>(), lon: number[] = [], lat: number[] = [], seen = new Set<number>(), ways: Way[] = [];
  const flagged = new Map<number, number>();
  for (const els of chunks) for (const e of els) {
    if (e.type === 'node') { const f = e.tags ? nodeFlags(e.tags) : 0; if (f) flagged.set(e.id, f); continue; }
    if (e.type !== 'way' || !e.nodes || !e.geometry || !e.tags || seen.has(e.id)) continue;
    if (!e.tags.highway && e.tags.route !== 'ferry' && !e.tags['piste:type']) continue;
    seen.add(e.id);
    const nodes = new Int32Array(e.nodes.length);
    e.nodes.forEach((id, i) => {
      let n = index.get(id);
      if (n === undefined) { n = lon.length; index.set(id, n); lon.push(e.geometry![i].lon); lat.push(e.geometry![i].lat); }
      nodes[i] = n;
    });
    const tags: Tags = {};
    for (const k in e.tags) if (KEEP.has(k)) tags[k] = e.tags[k];
    ways.push({ id: e.id, tags, nodes });
  }
  const flags = new Uint8Array(lon.length);
  for (const [id, f] of flagged) { const n = index.get(id); if (n !== undefined) flags[n] = f; }
  return {
    ways, ids: Float64Array.from(index.keys()), lon: Float64Array.from(lon), lat: Float64Array.from(lat),
    ele: new Float32Array(lon.length).fill(NaN), flags,
  };
}

/** Join downloaded areas into one network by OSM node id, so routes can cross area borders. */
export function mergeNetworks(nets: Network[]): Network {
  if (nets.length === 1) return nets[0];
  const index = new Map<number, number>(), ids: number[] = [], lon: number[] = [], lat: number[] = [], ele: number[] = [], flags: number[] = [];
  const seen = new Set<number>(), ways: Way[] = [];
  for (const n of nets) for (const w of n.ways) {
    if (seen.has(w.id)) continue;
    seen.add(w.id);
    ways.push({ id: w.id, tags: w.tags, nodes: w.nodes.map((i) => {
      const id = n.ids[i]; let k = index.get(id);
      if (k === undefined) { k = lon.length; index.set(id, k); ids.push(id); lon.push(n.lon[i]); lat.push(n.lat[i]); ele.push(n.ele[i]); flags.push(n.flags[i]); }
      else flags[k] |= n.flags[i];
      return k;
    }) });
  }
  return { ways, ids: Float64Array.from(ids), lon: Float64Array.from(lon), lat: Float64Array.from(lat), ele: Float32Array.from(ele), flags: Uint8Array.from(flags) };
}

/** Terrain models see the hill above a tunnel and the gorge under a bridge; grade those evenly end to end. */
export function levelStructures(n: Network) {
  for (const w of n.ways) {
    if ((w.tags.tunnel ?? 'no') === 'no' && (w.tags.bridge ?? 'no') === 'no') continue;
    const cum = [0];
    for (let i = 1; i < w.nodes.length; i++) { const a = w.nodes[i - 1], b = w.nodes[i]; cum.push(cum[i - 1] + haversine(n.lon[a], n.lat[a], n.lon[b], n.lat[b])); }
    const total = cum[cum.length - 1], e0 = n.ele[w.nodes[0]], e1 = n.ele[w.nodes[w.nodes.length - 1]];
    if (total && Number.isFinite(e0 + e1)) for (let i = 1; i < w.nodes.length - 1; i++) n.ele[w.nodes[i]] = e0 + ((e1 - e0) * cum[i]) / total;
  }
}
