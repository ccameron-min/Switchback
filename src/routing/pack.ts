import type { Network, Tags, Way } from './network';

/** Reads the files made by scripts/network.py. */
export interface PackHead { ways: number; nodes: number; tags: Tags[]; /** name, then where it is and what it is */ names: [string, number, number, number][] }
const SCALE = 1e5;
const gunzip = (b: ArrayBuffer) => new Response(b).body!.pipeThrough(new DecompressionStream('gzip'));
const headOf = (d: Uint8Array, n: number): PackHead => JSON.parse(new TextDecoder().decode(d.subarray(4, 4 + n)));

/** Only the names, without unpacking the rest of the file. */
export async function packNames(b: ArrayBuffer): Promise<PackHead> {
  const r = gunzip(b).getReader(); let d = new Uint8Array(0);
  for (;;) {
    const { value, done } = await r.read(); if (value) { const j = new Uint8Array(d.length + value.length); j.set(d); j.set(value, d.length); d = j; }
    if (d.length >= 4) { const n = new DataView(d.buffer).getUint32(0, true); if (d.length >= 4 + n) { r.cancel().catch(() => {}); return headOf(d, n); } }
    if (done) throw new Error('Trail data is cut short.');
  }
}

/** `no` has to differ between files: it numbers the points that nothing else joins, so they can't clash. */
export async function unpack(b: ArrayBuffer, no: number): Promise<Network> {
  const d = new Uint8Array(await new Response(gunzip(b)).arrayBuffer()), hn = new DataView(d.buffer).getUint32(0, true), head = headOf(d, hn); let at = 4 + hn;
  // node ids are past 32 bits, so this multiplies instead of shifting
  const u = () => { let v = 0, m = 1; for (;;) { const c = d[at++]; v += (c & 127) * m; if (c < 128) return v; m *= 128; } }, s = () => { const v = u(); return v % 2 ? -(v + 1) / 2 : v / 2; };
  const N = head.nodes, ids = new Float64Array(N), lon = new Float64Array(N), lat = new Float64Array(N), flags = new Uint8Array(N), ways: Way[] = [], shared = new Map<number, Tags>();
  let n = 0, x = 0, y = 0, id = 0, way = 0;
  for (let i = 0; i < head.ways; i++) {
    way += u(); const t = u(), name = u(), nodes = new Int32Array(u()), k = t * 1e6 + name;
    let tags = shared.get(k); if (!tags) shared.set(k, tags = name ? { name: head.names[name - 1][0], ...head.tags[t] } : head.tags[t]);
    for (let j = 0; j < nodes.length; j++) {
      const back = u(); if (back) { nodes[j] = n - back; continue; }
      x += s(); y += s(); lon[n] = x / SCALE; lat[n] = y / SCALE; const f = u(); flags[n] = f >> 1;
      if (f & 1) { id += s(); ids[n] = id; } else ids[n] = -(no * 4194304 + n + 1);
      nodes[j] = n++;
    }
    ways.push({ id: way, tags, nodes });
  }
  if (n !== N || at !== d.length) throw new Error('Trail data is damaged.');
  return { ways, ids, lon, lat, ele: new Float32Array(N).fill(NaN), flags };
}
