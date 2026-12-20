import { dist, type LngLat } from './geo.ts';

/** OpenStreetMap stops that matter on a trip. Used for saved areas and for the copy that ships with the app. */
export const POI_KINDS: Record<string, { name: string; icon: string; color: string }> = {
  camp: { name: 'Campsite', icon: 'tent', color: '#1d7a46' }, rv: { name: 'RV park', icon: 'rv', color: '#1d7a46' },
  ranger: { name: 'Ranger or warden station', icon: 'ranger', color: '#8a3b12' }, hut: { name: 'Hut or cabin', icon: 'hut', color: '#7c4a21' },
  water: { name: 'Water', icon: 'drop', color: '#1769aa' }, toilet: { name: 'Outhouse or toilet', icon: 'toilet', color: '#475569' },
  cache: { name: 'Bear-proof food cache', icon: 'cache', color: '#9a6b00' }, shelter: { name: 'Shelter', icon: 'shelter', color: '#7c4a21' },
  trailhead: { name: 'Trailhead', icon: 'flag', color: '#0f6b57' }, fuel: { name: 'Fuel', icon: 'fuel', color: '#334155' },
  spring: { name: 'Hot spring', icon: 'drop', color: '#be4b7b' }, view: { name: 'Viewpoint', icon: 'eye', color: '#6d4aa8' },
  dump: { name: 'RV dump station', icon: 'dot', color: '#78716c' }, peak: { name: 'Peak', icon: 'peak', color: '#57534e' },
};
/** Most useful first. Decides which symbol wins where several crowd together. */
export const KIND_ORDER = Object.keys(POI_KINDS);
type Tags = Record<string, string>;
const RANGER = /\b(ranger|warden|patrol)\b/i;

export function poiKind(t: Tags): string | null {
  const tour = t.tourism ?? '', am = t.amenity ?? '';
  if (tour === 'caravan_site') return 'rv';
  if (tour === 'camp_site' || tour === 'camp_pitch') return 'camp';
  if (am === 'ranger_station' || (RANGER.test(t.name ?? '') && (am === 'shelter' || t.building || /_hut$/.test(tour)))) return 'ranger';
  if (/^(alpine_hut|wilderness_hut)$/.test(tour)) return 'hut';
  if (am === 'shelter') { // bus stops are tagged as shelters too
    if (t.shelter_type === 'public_transport' || t.highway === 'bus_stop' || t.public_transport || t.bus === 'yes') return null;
    return /^(basic_hut|weather_shelter)$/.test(t.shelter_type ?? '') || /\b(hut|cabin)\b/i.test(t.name ?? '') ? 'hut' : 'shelter';
  }
  if (t.building === 'cabin') return /\b(public|forest service|recreation|trapper'?s?|emergency|shelter|hut)\b/i.test(t.name ?? '') && !/^(private|no)$/.test(t.access ?? '') ? 'hut' : null;
  if (am === 'drinking_water' || am === 'water_point' || t.natural === 'spring' || t.man_made === 'water_tap') return 'water';
  if (t.man_made === 'water_well') return t.drinking_water === 'yes' ? 'water' : null;
  if (am === 'toilets') return 'toilet';
  if (am === 'bear_box') return 'cache';
  if (t.natural === 'hot_spring') return 'spring';
  if (am === 'fuel') return 'fuel';
  if (t.highway === 'trailhead' || t.information === 'trailhead') return 'trailhead';
  if (t.natural === 'peak') return 'peak';
  if (tour === 'viewpoint') return 'view';
  return am === 'sanitary_dump_station' ? 'dump' : null;
}

export interface Extra { ele?: string; fee?: string; access?: string; seasonal?: string; drinking?: string; capacity?: string; website?: string; desc?: string; has?: string }
export function poiExtra(t: Tags): Extra {
  const camp = /^camp_|caravan/.test(t.tourism ?? ''), yes = (v?: string) => !!v && v !== 'no';
  const has = [camp && (yes(t.toilets) || t.amenity === 'toilets') && 'toilet', camp && (t.drinking_water === 'yes' || t.amenity === 'drinking_water') && 'drinking water', camp && (t.amenity === 'bear_box' || yes(t.bear_box)) && 'bear-proof food cache'].filter(Boolean).join(', ');
  const x: Extra = { ele: t.ele, fee: t.fee, access: t.access, seasonal: t.seasonal, drinking: t.drinking_water, capacity: t.capacity, website: t.website, desc: t.description, has };
  return Object.fromEntries(Object.entries(x).filter(([, v]) => v)) as Extra;
}

interface Element { type: string; id: number; lon?: number; lat?: number; center?: { lon: number; lat: number }; tags?: Tags }
export type Packed = [lon: number, lat: number, kind: number, name?: string, extra?: Extra];
/** Small enough to ship: whole-number coordinates, and numbered campground pitches only where no campground is mapped. */
export function compactPlaces(all: Element[]) {
  const seen = new Set<string>(), p: Packed[] = [], count: Record<string, number> = {}, camps = new Map<string, LngLat[]>(), cell = (a: LngLat) => [Math.floor(a[0] / .01), Math.floor(a[1] / .01)];
  const at = (e: Element): LngLat | undefined => { const c = e.center ?? e; return c.lon === undefined ? undefined : [c.lon, c.lat!]; };
  const crowded = (a: LngLat, m: number) => { const [x, y] = cell(a); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (camps.get(`${x + i},${y + j}`)?.some((c) => dist(a, c) < m)) return true; return false; };
  const isPitch = (e: Element) => e.tags?.tourism === 'camp_pitch';
  for (const e of [...all].sort((a, b) => +isPitch(a) - +isPitch(b))) {
    const kind = e.tags && poiKind(e.tags), c = at(e), k = e.type + e.id; if (!kind || !c || seen.has(k)) continue; seen.add(k);
    if (kind === 'camp' || kind === 'rv') { if (isPitch(e) && crowded(c, 600)) continue; const q = cell(c).join(); camps.set(q, [...(camps.get(q) ?? []), c]); }
    const x = poiExtra(e.tags!); if (x.desc) x.desc = x.desc.slice(0, 400);
    const row: Packed = [Math.round(c[0] * 1e5), Math.round(c[1] * 1e5), KIND_ORDER.indexOf(kind)], n = isPitch(e) ? '' : e.tags!.name ?? '';
    if (n || Object.keys(x).length) row.push(n); if (Object.keys(x).length) row.push(x);
    p.push(row); count[kind] = (count[kind] ?? 0) + 1;
  }
  return { kinds: KIND_ORDER, p, count };
}
export const placeFeature = (at: LngLat, kind: string, name = '', extra: Extra = {}): GeoJSON.Feature => ({ type: 'Feature', geometry: { type: 'Point', coordinates: at }, properties: { _l: 'poi', kind, name, ...extra, rank: KIND_ORDER.indexOf(kind) } });

let shipped: Promise<GeoJSON.Feature[]> | undefined;
/** Every place in BC and Alberta, from the copy that ships with the app. */
export function loadPlaces(): Promise<GeoJSON.Feature[]> {
  shipped ??= fetch(new URL('data/places.json', document.baseURI)).then(async (r) => {
    if (!r.ok) throw new Error(`places: ${r.status}`);
    const j = await r.json() as { kinds: string[]; p: Packed[] };
    return j.p.map(([x, y, k, n, e]) => placeFeature([x / 1e5, y / 1e5], j.kinds[k], n, e));
  });
  shipped.catch(() => { shipped = undefined; });
  return shipped;
}
/** Saved areas are newer, so theirs wins where both have the same place. */
export function mergePlaces(saved: GeoJSON.Feature[], all: GeoJSON.Feature[]): GeoJSON.Feature[] {
  const key = (f: GeoJSON.Feature) => { const c = (f.geometry as GeoJSON.Point).coordinates; return `${f.properties!.kind}${Math.round(c[0] * 1e4)},${Math.round(c[1] * 1e4)}`; };
  // older saves used fewer kinds and included bus shelters, so places are matched by spot and refreshed from the shipped copy
  const out = new Map(all.map((f) => [key(f), f])), old = saved.filter((f) => f.properties!.rank === undefined), now = saved.filter((f) => f.properties!.rank !== undefined);
  for (const f of now) out.set(key(f), f);
  const spots = new Set([...out.values()].map((f) => key(f).replace(/^[a-z]+/, '')));
  for (const f of old) if (!spots.has(key(f).replace(/^[a-z]+/, '')) && !(f.properties!.kind === 'hut' && !f.properties!.name)) out.set(key(f), placeFeature((f.geometry as GeoJSON.Point).coordinates as LngLat, f.properties!.kind, f.properties!.name, f.properties as Extra));
  return [...out.values()];
}
