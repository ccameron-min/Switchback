import { geomBBox, inPolygon, lat2y, lon2x, type BBox, type LngLat } from './geo';
import { OGLAB, OGLBC, type Overlay, type Props } from './overlay';

/*
 * Who owns the land.
 * BC: map tiles made from ParcelMap BC by scripts/land-fetch.mjs and land-build.mjs, and served with the app.
 * Alberta: only the Green and White Areas. The province's ownership map is for government use, so it must not be added back without permission.
 */
export type LandSource = 'landbc';
export const LAND_Z0 = 8, LAND_Z1 = 12;
export const LAND_BOUNDS: Record<LandSource, BBox> = { landbc: [-139.1, 48.2, -114, 60.1] };
export const isLand = (s: string): s is LandSource => s === 'landbc';
/** A new one each time: the map hands buffers to its worker, after which they can't be stored. */
const empty = () => new ArrayBuffer(0);

let index: Promise<{ date: string; files: string[] }> | undefined;
export const landIndex = () => {
  index ??= fetch(new URL('land/index.json', document.baseURI)).then((r) => { if (!r.ok) throw new Error(`Land index: ${r.status}`); return r.json(); });
  index.catch(() => { index = undefined; }); return index;
};
interface Pack { dirs: Record<string, [number, number]>; data: Uint8Array; start: number }
const packs = new Map<string, Promise<Pack>>();
/** One file holds every tile under a zoom 8 square. */
function pack(k: string): Promise<Pack> {
  let p = packs.get(k);
  if (!p) {
    p = fetch(new URL(`land/${k}.bin`, document.baseURI)).then(async (r) => {
      if (!r.ok) throw new Error(`Land ${k}: ${r.status}`);
      const data = new Uint8Array(await new Response(r.body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()), n = new DataView(data.buffer).getUint32(0, true);
      return { dirs: JSON.parse(new TextDecoder().decode(data.subarray(4, 4 + n))), data, start: 4 + n };
    });
    p.catch(() => packs.delete(k)); if (packs.size > 6) packs.delete(packs.keys().next().value!); packs.set(k, p);
  }
  return p;
}
/** Fetches one ownership tile. An empty one means no titled parcel there, or a spot outside the province. */
export async function fetchLand(z: number, x: number, y: number): Promise<ArrayBuffer> {
  if (z < LAND_Z0) return empty();
  const n = 2 ** (z - LAND_Z0), k = `${Math.floor(x / n)}-${Math.floor(y / n)}`; if (!(await landIndex()).files.includes(k)) return empty();
  const { dirs, data, start } = await pack(k), d = dirs[`${z}/${x}/${y}`]; return d ? data.slice(start + d[0], start + d[0] + d[1]).buffer : empty();
}

export interface Shape { p: Props; g: GeoJSON.Geometry; b: BBox }
export async function decodeLand(buf: ArrayBuffer, x: number, y: number): Promise<Shape[]> {
  if (!buf.byteLength) return [];
  const [{ VectorTile }, { PbfReader }] = await Promise.all([import('@mapbox/vector-tile'), import('pbf')]), t = new VectorTile(new PbfReader(new Uint8Array(buf)));
  return Object.values(t.layers).flatMap((l) => Array.from({ length: l.length }, (_, i) => { const f = l.feature(i), g = f.toGeoJSON(x, y, LAND_Z1).geometry; return { p: f.properties as Props, g, b: geomBBox(g) }; }));
}
export const landTileAt = ([lon, lat]: ArrayLike<number> & number[]): [number, number] => [Math.floor(lon2x(lon, LAND_Z1)), Math.floor(lat2y(lat, LAND_Z1))];
export const shapesAt = (list: Shape[], [x, y]: number[]) => list.filter(({ g, b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && inPolygon(g, [x, y]));
export const within = (b: BBox, [x, y]: LngLat | number[]) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];

const CROWN = '#3f9142', PRIVATE = '#b4460f';
/** colour, name, and what it means for someone standing there */
export const OWNERS: Record<string, [string, string, string]> = {
  private: [PRIVATE, 'Private land', "Get the owner's permission before you camp, hunt or drive here."],
  mixed: [PRIVATE, 'Mixed ownership', 'Part private. Get permission before you camp, hunt or drive here.'],
  local: ['#7c3aed', 'Local government land', 'Owned by a city, town or region, which sets its own rules.'],
  federal: ['#1d4ed8', 'Federal land', 'Can be a national park, military land or a First Nations reserve.'],
  nation: ['#a3155f', 'First Nations land', 'Get permission from the First Nation.'],
  agency: ['#0e7490', 'Crown agency land', 'Held by a public agency, which sets its own rules.'],
  unknown: ['#6b7280', 'Parcel with no owner type', 'Treat it as private until you confirm.'],
  none: ['#6b7280', 'No parcel mapped here', 'Inside a municipality this is usually a road, water or public space, not open Crown land.'],
  crown: [CROWN, 'Likely Crown land', 'No private or other non-Crown parcel is mapped here. Parks, leases, roads, water and closures still have their own rules.'],
};
const info = (o: string) => { const [, title, text] = OWNERS[o] ?? OWNERS.unknown; return { title, rows: [text] }; };
const GROUP = 'Land ownership', built = { group: GROUP, geom: 'fill', minzoom: 0, url: '', file: true, fields: [] as string[] } as const;
const DISPO: Record<string, string> = { GRL: 'Grazing lease', FDL: 'Farm development lease', FGL: 'Forest grazing licence', GRP: 'Grazing permit', GRR: 'Provincial grazing reserve', CUP: 'Cultivation permit' };
export const agPublic = 'https://www.alberta.ca/recreation-on-agricultural-public-land';

export const LAND: Overlay[] = [
  { id: 'bc_land', tiles: 'landbc', group: GROUP, name: 'BC Crown and private land', about: 'Who owns each parcel. Small lots are merged into blocks.', area: 'BC', geom: 'fill', color: PRIVATE, minzoom: LAND_Z0, url: '', fields: [], credit: OGLBC,
    paint: ['match', ['get', 'o'], ...Object.entries(OWNERS).flatMap(([k, v]) => [k, v[0]]), OWNERS.unknown[0]], legend: ['crown', 'private', 'local', 'federal', 'nation', 'agency', 'unknown'].map((k) => [OWNERS[k][0], OWNERS[k][1]]), info: (p) => info(p.o) },
  { ...built, id: 'ab_area', name: 'Alberta Green and White Areas', about: 'Where most land is public, and where most is private. Alberta does not let apps show who owns each parcel.', area: 'AB', color: PRIVATE, credit: OGLAB,
    paint: ['case', ['==', ['get', 'GWA_NAME'], 'Green Area'], CROWN, PRIVATE], legend: [[CROWN, 'Green Area, mostly public land'], [PRIVATE, 'White Area, mostly private land']],
    info: (p) => (p.GWA_NAME === 'Green Area' ? { title: 'Alberta Green Area', rows: ['Most land here is public, but some is private, leased or reserve land. Parks and closures have their own rules.'] } : { title: 'Alberta White Area', rows: ["Most land here is private. Get the owner's permission before you camp, hunt or drive, unless you know it is public."] }) },
  { ...built, id: 'ab_grazing', name: 'Alberta grazing and farm leases', about: 'Public land where you may need to contact the leaseholder first.', area: 'AB', color: '#a16207', credit: OGLAB,
    info: (p) => ({ title: p.COMMON_NAME || DISPO[p.ACTIVITY_TYPE] || 'Agricultural public land', rows: [...(p.COMMON_NAME ? [DISPO[p.ACTIVITY_TYPE] ?? 'Agricultural public land'] : []), `Number ${p.ACTIVITY_ID}`, /^(GRL|FDL)$/.test(p.ACTIVITY_TYPE) ? 'Contact the leaseholder before you go.' : 'Basic access conditions apply.'], link: agPublic }) },
  { ...built, id: 'bc_grazing', name: 'BC grazing leases', about: 'Crown land leased for livestock. Grazing licences on open range are not included.', area: 'BC', color: '#a16207', credit: OGLBC,
    info: (p) => ({ title: 'Grazing lease', rows: [...(p.TENURE_LOCATION ? [String(p.TENURE_LOCATION).toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase())] : []), `Crown land file ${p.CROWN_LANDS_FILE}`, ...(p.TENURE_STAGE === 'APPLICATION' ? ['The lease is listed as being replaced or renewed. Treat it as active.'] : []), 'You need consent to hunt here while livestock are on it. The right to camp on Crown land does not cover leases.'] }) },
  { ...built, id: 'bc_reserves', name: 'BC First Nations reserves', about: 'Not Crown land open to the public. Get permission first.', area: 'BC', color: OWNERS.nation[0], credit: OGLBC, label: ['get', 'ENGLISH_NAME'],
    info: (p) => ({ title: p.ENGLISH_NAME || 'First Nations reserve', rows: [...(p.BAND_NAME ? [p.BAND_NAME] : []), 'Get permission from the First Nation.'] }) },
  { ...built, id: 'ab_reserves', name: 'Alberta First Nations reserves', about: 'Not Crown land open to the public. Get permission first.', area: 'AB', color: OWNERS.nation[0], credit: OGLAB, label: ['get', 'IRES_NAME'],
    info: (p) => ({ title: p.IRES_NAME || 'First Nations reserve', rows: [...(p.NTN_NAME ? [p.NTN_NAME] : []), 'Get permission from the First Nation.'] }) },
  { ...built, id: 'bc_muni', name: 'BC municipalities', about: "The province's permission to camp on Crown land does not apply inside them.", area: 'BC', color: '#6d5b8f', credit: OGLBC, label: ['get', 'ADMIN_AREA_ABBREVIATION'],
    info: (p) => ({ title: p.ADMIN_AREA_NAME || 'Municipality', rows: ["Inside a municipality. The province's permission to camp on Crown land does not apply here."] }) },
  { ...built, id: 'ab_camp_pass', name: 'Public Lands Camping Pass area', about: 'Where random camping on public land needs a pass.', area: 'AB', color: '#0f766e', credit: OGLAB,
    info: () => ({ title: 'Public Lands Camping Pass area', rows: ['You need this pass to random camp on public land here.'], link: 'https://www.alberta.ca/public-lands-camping-pass' }) },
];
