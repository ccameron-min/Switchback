import type { BBox } from './geo';
import { rows, type Overlay } from './overlay';

/*
 * What people have seen and where, from iNaturalist. Only sightings that others have confirmed, that carry an open licence
 * (CC0 or CC BY) and whose place is public. iNaturalist moves the spot of threatened species and of sightings people hide, so those are
 * left out: a pin for them would be in the wrong place. Requests go out one at a time and at most about 50 a minute.
 */
export interface Sort { name: string; icon: string; color: string; taxa: number[]; not?: number[]; note?: string }
const BIG = [42158, 41636, 42241, 42007, 42048], TAME = [47144, 74113], FOWL = [573, 6912]; // deer family, bears, goats and sheep, cougar, wolf; dog, cattle; grouse, ducks and geese
export const SORTS: Record<string, Sort> = {
  game: { name: 'Big game', icon: 'paw', color: '#8a3b12', taxa: BIG, not: TAME, note: 'A sighting does not mean the season is open here. Check the Rules tab.' },
  fowl: { name: 'Grouse, ducks and geese', icon: 'bird', color: '#6b5a12', taxa: FOWL, note: 'A sighting does not mean the season is open here. Check the Rules tab.' },
  fish: { name: 'Fish', icon: 'fish', color: '#0e7490', taxa: [47178], note: 'A sighting does not mean the water is open to fishing. Check the Rules tab.' },
  fungi: { name: 'Mushrooms and other fungi', icon: 'mushroom', color: '#7e3f98', taxa: [47170], not: [54743], note: 'Never eat a mushroom because of a pin or a name here. Look-alikes can kill.' },
  bird: { name: 'Other birds', icon: 'bird', color: '#1d5fa8', taxa: [3], not: FOWL },
  mammal: { name: 'Other mammals', icon: 'paw', color: '#57534e', taxa: [40151], not: [...BIG, ...TAME, 43583] },
};
export const SORT_IDS = Object.keys(SORTS), SORTS_FIRST = ['game', 'fowl', 'fish', 'fungi'];
export const cleanSorts = (l: unknown) => (Array.isArray(l) ? SORT_IDS.filter((k) => l.includes(k)) : SORTS_FIRST);

const API = 'https://api.inaturalist.org/v2/observations', PAGE = 200, GAP = 1200, WORST = 1000, SAVE_PAGES = 3;
const FIELDS = '(id:!t,observed_on:!t,obscured:!t,location:!t,public_positional_accuracy:!t,license_code:!t,user:(login:!t,name:!t),taxon:(name:!t,preferred_common_name:!t))';
export function sightingsUrl(sort: string, [w, s, e, n]: BBox, page = 1): string {
  const k = SORTS[sort], q = new URLSearchParams({ swlng: String(w), swlat: String(s), nelng: String(e), nelat: String(n), taxon_id: k.taxa.join(), quality_grade: 'research', license: 'cc0,cc-by', geoprivacy: 'open', taxon_geoprivacy: 'open', captive: 'false', order_by: 'observed_on', order: 'desc', per_page: String(PAGE), page: String(page), locale: 'en', fields: FIELDS });
  if (k.not) q.set('without_taxon_id', k.not.join()); return `${API}?${q}`;
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
/** One sighting as a map point. Null when its place is hidden, too vague to be useful, or not openly licensed. */
export function readSighting(x: any, sort: string): GeoJSON.Feature | null {
  const at = String(x?.location ?? '').split(',').map(Number), sci = x?.taxon?.name, acc = x?.public_positional_accuracy;
  if (at.length !== 2 || !at.every(Number.isFinite) || Math.abs(at[0]) > 90 || Math.abs(at[1]) > 180 || x.obscured !== false || !/^cc(0|-by)$/.test(x.license_code) || typeof sci !== 'string' || !sci || !Number.isSafeInteger(x.id) || acc > WORST) return null;
  return { type: 'Feature', geometry: { type: 'Point', coordinates: [+at[1].toFixed(5), +at[0].toFixed(5)] }, properties: { _l: 'sightings', _c: 0, id: x.id, sort, name: cap(x.taxon.preferred_common_name || sci), sci, on: x.observed_on ?? '', by: x.user?.name || x.user?.login || 'someone', lic: x.license_code === 'cc0' ? 'CC0' : 'CC BY 4.0', ...(acc > 0 && { acc }) } };
}
const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((ok, no) => { if (signal?.aborted) return no(signal.reason); const stop = () => { clearTimeout(t); no(signal!.reason); }, t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms); signal?.addEventListener('abort', stop, { once: true }); });
let free = 0; // when the next request may go
async function ask(url: string, signal?: AbortSignal): Promise<any> {
  for (let wait; (wait = free - Date.now()) > 0;) await pause(wait, signal); free = Date.now() + GAP; signal?.throwIfAborted();
  const limit = AbortSignal.timeout(20000), r = await fetch(url, { signal: signal ? AbortSignal.any([signal, limit]) : limit }); if (r.status === 429) free = Date.now() + 60000; // asked to slow down
  if (!r.ok) throw new Error(`iNaturalist: ${r.status}`); return r.json();
}
async function read(sort: string, b: BBox, pages: number, signal?: AbortSignal): Promise<GeoJSON.Feature[]> {
  const out = new Map<number, GeoJSON.Feature>();
  for (let p = 1; p <= pages; p++) { const l = (await ask(sightingsUrl(sort, b, p), signal)).results; if (!Array.isArray(l)) throw new Error('iNaturalist: no results'); for (const x of l) { const f = readSighting(x, sort); if (f) out.set(x.id, f); } if (l.length < PAGE) break; }
  return [...out.values()];
}
/** Grows a view to a round box, so small moves of the map ask for nothing new. */
export function roundBox([w, s, e, n]: BBox): BBox { const step = 2 ** Math.ceil(Math.log2(Math.max(e - w, n - s, 1e-3) / 2)); return [Math.floor(w / step) * step, Math.max(-90, Math.floor(s / step) * step), Math.ceil(e / step) * step, Math.min(90, Math.ceil(n / step) * step)]; }
const seen = new Map<string, { t: number; f: GeoJSON.Feature[] }>();
/** The newest sightings of one sort in view. */
export async function sightingsIn(sort: string, view: BBox, signal?: AbortSignal): Promise<GeoJSON.Feature[]> {
  const b = roundBox(view), k = `${sort}/${b}`, had = seen.get(k); if (had && Date.now() - had.t < 6e5) return had.f;
  const f = await read(sort, b, 1, signal); if (seen.size > 80) seen.delete(seen.keys().next().value!); seen.set(k, { t: Date.now(), f }); return f;
}

export const SIGHTINGS: Overlay = {
  id: 'sightings', group: 'Wildlife and mushrooms', name: 'Sightings', about: 'Animals, fish and mushrooms that people have seen and others have confirmed, from iNaturalist. While this is on and you are online, the area you view is sent to iNaturalist.', area: 'BC + AB', geom: 'point', color: '#8a3b12', minzoom: 10,
  url: API, fields: [], credit: '<a href="https://www.inaturalist.org">Sightings: iNaturalist contributors</a>',
  /** For a saved area: the newest few hundred of every sort, so the filter still works with no signal. */
  async load(b, signal) { const features: GeoJSON.Feature[] = []; for (const k of SORT_IDS) features.push(...(await read(k, b, SAVE_PAGES, signal))); return { type: 'FeatureCollection', features, fetched: Date.now() }; },
  info: (p) => ({ title: p.name, note: SORTS[p.sort]?.note, link: `https://www.inaturalist.org/observations/${p.id}`, rows: rows(p.sci !== p.name && p.sci, p.on && `Seen ${new Date(`${p.on}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`, p.acc ? `Placed to within about ${p.acc < 1000 ? `${p.acc} m` : '1 km'}` : 'How exact the spot is was not given', `By ${p.by}, ${p.lic}`) }),
};
