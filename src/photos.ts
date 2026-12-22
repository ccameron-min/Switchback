import { db, kvGet, kvSet, uid, type Saved } from './db';

/** Photos on waypoints. They stay on this device: `b` is the picture, `s` a small copy for lists. Shrinking also drops the place and camera details phones hide in a photo. */
export interface Photo { b: ArrayBuffer; s: ArrayBuffer }
export const MAX_PHOTOS = 12;
const BIG = 1600, SMALL = 320, KEY = 'photo/';
export const fitSize = (w: number, h: number, max: number): [number, number] => { const k = Math.min(1, max / Math.max(w, h)); return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))]; };

async function draw(img: ImageBitmap, max: number, quality: number): Promise<ArrayBuffer> {
  const [w, h] = fitSize(img.width, img.height, max), c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
  const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', quality)); if (!b) throw new Error('That photo could not be read.'); return b.arrayBuffer();
}
export async function readPhoto(f: Blob): Promise<Photo> {
  let img: ImageBitmap; try { img = await createImageBitmap(f); } catch { throw new Error('That file is not a photo this device can read.'); }
  try { return { b: await draw(img, BIG, .8), s: await draw(img, SMALL, .7) }; } finally { img.close(); }
}
export const getPhoto = (id: string) => kvGet<Photo | null>(KEY + id, null);
export async function keepPhoto(p: Photo, id = uid()): Promise<string> {
  try { await kvSet(KEY + id, p); } catch (e) { throw new Error((e as Error).name === 'QuotaExceededError' ? 'This device is out of storage for photos.' : 'The photo could not be saved.'); } return id;
}
/** Removes photos that no saved item uses any more. */
export async function dropUnused(): Promise<void> {
  const d = await db(), tx = d.transaction(['saved', 'kv'], 'readwrite'), used = new Set((await tx.objectStore('saved').getAll()).flatMap((s: Saved) => s.photos ?? []));
  for (const k of await tx.objectStore('kv').getAllKeys(IDBKeyRange.bound(KEY, `${KEY}\uffff`))) if (!used.has(k.slice(KEY.length))) tx.objectStore('kv').delete(k); await tx.done;
}
/** Shows a stored photo, and lets go of the memory once it has been drawn. */
export function photoImg(src: string | Photo, big: boolean, alt: string): HTMLImageElement {
  const i = document.createElement('img'); i.alt = alt; i.decoding = 'async';
  const put = (p: Photo | null) => { if (!p) return i.remove(); const u = URL.createObjectURL(new Blob([big ? p.b : p.s], { type: 'image/jpeg' })); i.onload = i.onerror = () => URL.revokeObjectURL(u); i.src = u; };
  if (typeof src === 'string') getPhoto(src).then(put, () => i.remove()); else put(src); return i;
}
