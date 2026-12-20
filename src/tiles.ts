import { fetchLand, isLand, type LandSource } from './land';
import { netUrl } from './netfiles';
import { db, kvGet, kvSet } from './db';

export type TileSource = 'base' | 'dem' | 'topo' | 'sat' | 'net' | LandSource;
const HALF = 20037508.342789244;
let template: Promise<string> | undefined;
/** OpenFreeMap tile paths carry a build date, so ask for the current one and remember it. */
function baseTemplate() {
  return (template ??= (async () => {
    try {
      const j = await (await fetch('https://tiles.openfreemap.org/planet')).json();
      await kvSet('baseTemplate', j.tiles[0]); return j.tiles[0] as string;
    } catch (e) {
      template = undefined;
      const old = await kvGet('baseTemplate', ''); if (old) return old; throw e;
    }
  })());
}
export async function tileUrl(s: TileSource, z: number, x: number, y: number): Promise<string> {
  if (s === 'base') return (await baseTemplate()).replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`);
  if (s === 'net') return netUrl(z, x, y);
  if (s === 'dem') return `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
  if (s === 'sat') return `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/${z}/${y}/${x}.jpg`;
  const w = (2 * HALF) / 2 ** z, l = -HALF + x * w, t = HALF - y * w;
  return `https://maps.geogratis.gc.ca/wms/toporama_en?service=WMS&version=1.3.0&request=GetMap&layers=WMS-Toporama&styles=&crs=EPSG:3857&bbox=${l},${t - w},${l + w},${t}&width=512&height=512&format=image/png`;
}
export const tileKey = (s: TileSource, z: number, x: number, y: number) => `${s}/${z}/${x}/${y}`;

let writes = 0;
async function trimBrowse() {
  const tx = (await db()).transaction('browse', 'readwrite'), n = await tx.store.count();
  let cur = n > 4000 ? await tx.store.index('t').openCursor() : null;
  for (let i = n - 3500; cur && i > 0; i--) { await cur.delete(); cur = await cur.continue(); }
  await tx.done;
}
/** Downloaded areas first, then recently viewed tiles, and the network only as a last resort. */
export async function loadTile(s: TileSource, z: number, x: number, y: number, signal?: AbortSignal): Promise<ArrayBuffer> {
  const d = await db(), k = tileKey(s, z, x, y);
  const hit = (await d.get('tiles', k)) ?? (await d.get('browse', k))?.b; if (hit) return hit;
  let b: ArrayBuffer;
  if (isLand(s)) b = await fetchLand(z, x, y);
  else { const r = await fetch(await tileUrl(s, z, x, y), { signal }); if (!r.ok) throw new Error(`${k}: ${r.status}`); b = await r.arrayBuffer(); }
  d.put('browse', { b, t: Date.now() }, k).catch(() => {});
  if (++writes % 400 === 0) trimBrowse().catch(() => {});
  return b;
}

/** Terrarium PNG to metres. Colour management must stay off or the encoded values shift. */
export async function decodeDem(b: ArrayBuffer): Promise<Float32Array> {
  const bmp = await createImageBitmap(new Blob([b]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(256, 256), g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(bmp, 0, 0);
  const p = g.getImageData(0, 0, 256, 256).data, out = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) out[i] = p[i * 4] * 256 + p[i * 4 + 1] + p[i * 4 + 2] / 256 - 32768;
  return out;
}
