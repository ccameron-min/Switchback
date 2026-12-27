import { db } from './db';
import { bboxContains, dist, firstInside, geomBBox, inPolygon, type BBox, type LngLat } from './geo';
import { agPublic, decodeLand, LAND_BOUNDS, LAND_Z1, landIndex, landTileAt, shapesAt, within, type LandSource, type Shape } from './land';
import type { Overlay, Props } from './overlay';
import { profileById } from './routing/profiles';
import type { Warning } from './routing/router';
import { fetchOverlay, loadBundled, overlayById } from './sources';
import { loadTile } from './tiles';
import { dfoArea } from './zones';

/*
 * Finds the zones at a spot and points to the official rulebook for them. The seasons and limits themselves are in
 * src/seasons.ts. They change mid-season and a stale copy could get someone charged, so each one is shown with its date and source.
 */
export interface Where { bc: boolean; ab: boolean; region?: string; mu?: string; fmz?: string; wmu?: string; /** national park code, such as BANF */ park?: string; tidal?: number; /** tidal subarea, such as 19-3 */ sub?: string }
export interface Doc { id: string; title: string; url: string; about?: string; /** last day this edition covers */ until?: string }
export interface Fact { text: string; url: string }
export interface Topic { id: string; name: string; layers: string[]; docs(z: Where): Doc[]; facts(z: Where): Fact[] }
export interface Hit { o: Overlay; p: Props; when?: number }
/** When the links and statements below were last checked. */
export const CHECKED = '2026-12-19';

const GOV = 'https://www2.gov.bc.ca/gov/content/', PDF = 'https://www2.gov.bc.ca/assets/gov/sports-recreation-arts-and-culture/outdoor-recreation/fishing-and-hunting/';
const HUNT = `${PDF}hunting/regulations/hunting-trapping-synopsis`, FISH = `${PDF}freshwater-fishing/`, ABR = 'https://albertaregulations.ca/';
const BIRDS = 'https://www.canada.ca/en/environment-climate-change/services/migratory-game-bird-hunting/regulations-provincial-territorial-summaries/';
const MVP = `${GOV}sports-culture/recreation/motor-vehicle-prohibitions`, ORV = `${GOV}industry/crown-land-water/crown-land/crown-land-uses/off-road-vehicles/registration`;
export const ABGUIDE = `${ABR}2026-Alberta-Guide-to-Sportfishing-Regulations.pdf`;
const SYN = `${GOV}sports-culture/recreation/fishing-hunting/hunting/regulations-synopsis`, BCFISH = `${GOV}sports-culture/recreation/fishing-hunting/fishing/fishing-regulations`;
const PARKS = 'https://parks.canada.ca/pn-np/ab/banff/securite-safety/regles-rules', PLUZ = 'https://www.alberta.ca/public-land-use-zones-regulations', RESTRICTED = 'https://www.pac.dfo-mpo.gc.ca/fm-gp/rec/restricted-restreint-eng.html';
const REGION: Record<string, string> = { '1': 'vancouver-island', '2': 'lower-mainland', '3': 'thompson', '4': 'kootenay', '5': 'cariboo', '6': 'skeena', '7A': 'omineca', '7B': 'peace', '8': 'okanagan' };
const PERM = 'https://www2.gov.bc.ca/assets/gov/farming-natural-resources-and-industry/natural-resource-use/land-water-use/crown-land/permissions.pdf', ABCAMP = 'https://www.alberta.ca/camping-on-public-land', ABHUNT = 'https://www.alberta.ca/hunting-in-alberta';
const OWN = ['bc_land', 'ab_area', 'bc_grazing', 'ab_grazing', 'bc_reserves', 'ab_reserves'];
const when = <T>(c: unknown, ...x: T[]): T[] => (c ? x : []);

export const TOPICS: Topic[] = [
  { id: 'hunt', name: 'Hunting', layers: [...OWN, 'bc_noshoot', 'bc_noshoot_pins', 'bc_wmu', 'bc_leh', 'ab_wmu', 'bc_mvp', 'bc_mvp_roads', 'bc_area', 'ab_fire', 'protected'],
    docs: (z) => [
      ...when(z.region, { id: `bc-hunt-${z.region}`, title: `BC hunting rules, Region ${z.region}`, url: `${HUNT}-region-${z.region?.toLowerCase()}-${REGION[z.region!]}.pdf`, about: `Look up MU ${z.mu}`, until: '2028-06-30' }),
      ...when(z.bc, { id: 'bc-hunt', title: 'BC hunting synopsis 2026-2028', url: `${HUNT}.pdf`, about: 'Full rulebook', until: '2028-06-30' }, { id: 'bc-hunt-page', title: 'BC corrections, closed areas and maps', url: SYN, about: 'Check before you go' },
        { id: 'bc-leh', title: 'BC limited entry hunting', url: `${GOV}sports-culture/recreation/fishing-hunting/hunting/limited-entry-hunting` }, { id: 'bc-birds', title: 'Migratory birds, BC', url: `${BIRDS}british-columbia.html` }),
      ...when(z.ab, { id: 'ab-hunt-seasons', title: 'Alberta big game seasons 2026', url: `${ABR}pdfs/hunting-regs/Big-Game-Seasons.pdf`, about: z.wmu ? `Look up WMU ${z.wmu}` : 'Listed by WMU' }, { id: 'ab-hunt', title: 'Alberta hunting regulations 2026', url: `${ABR}2026-Alberta-Hunting-Regulations.pdf`, about: 'Full rulebook' }, { id: 'ab-birds', title: 'Migratory birds, Alberta', url: `${BIRDS}alberta.html` })],
    facts: (z) => [...when(!z.mu && !z.wmu, { text: "No hunting unit is mapped at this spot, which is normal in national parks and on the water. Don't take that as permission to hunt.", url: PARKS }), { text: 'Firearms and hunting are not permitted in national parks.', url: PARKS },
      ...when(z.bc, { text: 'In BC you need consent to hunt on cultivated land, and on Crown land under a grazing lease while livestock are there.', url: `${HUNT}.pdf` }),
      ...when(z.ab, { text: 'In Alberta you need permission to hunt on private land. Land under a grazing lease needs contact with the leaseholder first.', url: ABHUNT }),
      ...when(z.bc, { text: 'BC Parks prohibits firearms except in parks listed for hunting.', url: 'https://bcparks.ca/plan-your-trip/visit-responsibly/fishing-hunting-guide/' }, { text: 'In BC you may not hunt or shoot within 100 m of an occupied house, farm building, school, church or playground, or on the road allowance of a maintained two-lane road. These are not drawn here.', url: `${HUNT}.pdf` }, { text: 'City and regional district firearm bylaws are not in the BC rulebook or on this map. Ask the local office.', url: `${HUNT}.pdf` })] },
  { id: 'fish', name: 'Freshwater fishing', layers: [...OWN, 'bc_wmu', 'ab_fmz', 'natparks', 'sturgeon', 'ab_whirl', 'protected'],
    docs: (z) => [
      ...when(z.region, { id: `bc-fish-${z.region}`, title: `BC freshwater rules, Region ${z.region}`, url: `${FISH}region_${z.region?.toLowerCase()}_${REGION[z.region!]?.replace('-', '_')}.pdf`, about: 'Regional limits and table of waters, 2025-2027' }),
      ...when(z.bc, { id: 'bc-fish-season', title: 'BC in-season changes', url: BCFISH, about: 'These add to the rulebook. Check before you go' }, { id: 'bc-fish-prov', title: 'BC province-wide freshwater rules', url: `${FISH}pw_regulations_guide.pdf`, about: '2025-2027' }),
      ...when(z.fmz, { id: `ab-fish-${z.fmz}`, title: `Alberta ${z.fmz}, waters with their own rules`, url: `${ABR}pdfs/fishing-regs/${z.fmz}.pdf`, about: 'Look here first for your lake or river', until: '2027-03-31' }, { id: `ab-fish-${z.fmz}-d`, title: `Alberta ${z.fmz}, default rules`, url: `${ABR}pdfs/fishing-regs/${z.fmz}-default.pdf`, about: 'For waters not listed', until: '2027-03-31' }),
      ...when(z.ab, { id: 'ab-fish', title: 'Alberta sportfishing guide 2026', url: ABGUIDE, about: 'Full rulebook', until: '2027-03-31' })],
    facts: () => [] },
  { id: 'tidal', name: 'Saltwater fishing', layers: ['pfma', 'rca'],
    docs: (z) => [...when(z.tidal, { id: `dfo-${z.tidal}`, title: `Limits and openings, Area ${z.tidal}`, url: dfoArea(z.tidal!), about: 'Changes often. Needs a connection' }),
      { id: 'dfo-restricted', title: 'Restricted fishing areas', url: RESTRICTED, about: 'Includes rockfish conservation areas' }, { id: 'dfo-shell', title: 'Shellfish contamination closures', url: 'https://www.pac.dfo-mpo.gc.ca/fm-gp/contamination/index-eng.html', about: 'Check on the day. Not mapped in this app' },
      { id: 'dfo-licence', title: 'Tidal fishing licences', url: 'https://www.pac.dfo-mpo.gc.ca/fm-gp/rec/licence-permis/index-eng.html' }],
    facts: () => [{ text: 'DFO says to always check the latest closures for the area where you are fishing.', url: RESTRICTED }] },
  { id: 'drive', name: '4x4, ATV, dirt bike', layers: [...OWN, 'bc_mvp', 'bc_mvp_roads', 'ab_pluz', 'ab_ohv', 'bc_area', 'ab_fire', 'protected'],
    docs: (z) => [...when(z.bc, { id: 'bc-mvp', title: 'BC motor vehicle prohibitions', url: MVP, about: 'Official maps by region' }, { id: 'bc-orv', title: 'BC off-road vehicle registration', url: ORV }),
      ...when(z.ab, { id: 'ab-moto', title: 'Alberta motorized recreation', url: 'https://www.alberta.ca/motorized-recreation-on-public-land' }, { id: 'ab-pluz-rules', title: 'Public land use zone rules', url: PLUZ }, { id: 'ab-closures', title: 'Alberta public land closures', url: 'https://www.alberta.ca/public-land-closures' })],
    facts: (z) => [...when(z.bc, { text: 'Off-road vehicles on BC Crown land need ICBC registration and a visible plate or sticker.', url: ORV }), ...when(z.ab, { text: 'Off-highway vehicle users on Alberta public land must wear a CSA-compliant helmet.', url: 'https://www.alberta.ca/off-highway-vehicle-helmet-law' })] },
  { id: 'sled', name: 'Snowmobiling', layers: [...OWN, 'bc_ama', 'bc_sled', 'bc_mvp', 'ab_pluz', 'ab_ohv', 'bc_area', 'protected'],
    docs: (z) => [...when(z.bc, { id: 'bc-sled', title: 'BC snowmobile closures', url: `${MVP}/snowmobiling-in-bc/snowmobile-closures`, about: 'Official maps for GPS and print' }, { id: 'bc-orv', title: 'BC off-road vehicle registration', url: ORV }), ...when(z.ab, { id: 'ab-pluz-rules', title: 'Public land use zone rules', url: PLUZ })],
    facts: (z) => when(z.bc, { text: 'Snowmobiles on BC Crown land need ICBC registration and a visible plate or sticker.', url: ORV }) },
  { id: 'camp', name: 'Camping and campfires', layers: [...OWN, 'bc_muni', 'ab_camp_pass', 'bc_bans', 'bc_area', 'bc_parks', 'bc_evac', 'ab_fire', 'ab_pluz', 'ab_kpass', 'protected'],
    docs: (z) => [...when(z.bc, { id: 'bc-fire', title: 'BC fire prohibitions', url: `${GOV}safety/wildfire-status/prevention/fire-bans-and-restrictions` }, { id: 'bc-crown', title: 'BC Crown land permission policy', url: PERM, about: 'Where and how long you can camp' }, { id: 'bc-camp', title: 'BC Parks camping guide', url: 'https://bcparks.ca/plan-your-trip/visit-responsibly/camping-day-use-guide/' }),
      ...when(z.ab, { id: 'ab-fire', title: 'Alberta fire bans', url: 'https://www.albertafirebans.ca/' }, { id: 'ab-camp', title: 'Camping on Alberta public land', url: ABCAMP }, { id: 'ab-ag', title: 'Alberta grazing lease access', url: agPublic }, { id: 'ab-pass', title: 'Public Lands Camping Pass', url: 'https://www.alberta.ca/public-lands-camping-pass', about: 'Includes a map of where it applies' }, { id: 'ab-kpass', title: 'Kananaskis Conservation Pass', url: 'https://www.alberta.ca/kananaskis-conservation-pass' })],
    facts: (z) => [...when(z.bc, { text: 'BC lets anyone camp on Crown land for up to 14 days in a row. That does not cover parks, conservation lands, municipalities, leases, federal land, or land signed as closed.', url: PERM }),
      ...when(z.ab, { text: 'Alberta allows random camping on public land for up to 14 days unless signs say otherwise. It is not allowed within 1 km of a provincial park, provincial recreation area or public land recreation area.', url: ABCAMP }, { text: 'A grazing leaseholder can refuse camping.', url: ABCAMP })] },
  { id: 'boat', name: 'Boating and paddling', layers: ['ab_whirl', 'bc_parks', 'protected'],
    docs: (z) => [...when(z.bc, { id: 'boat-reg', title: 'Does my boat need to be registered?', url: `${FISH}does_my_boat_need_to_be_registered.pdf` }), ...when(z.ab, { id: 'ab-whirl', title: 'Alberta whirling disease', url: 'https://www.alberta.ca/whirling-disease', about: 'Cleaning boats and gear' }), { id: 'tc-boat', title: 'Transport Canada safe boating guide', url: 'https://tc.canada.ca/en/marine-transportation/marine-safety/safe-boating-guide' }],
    facts: () => [{ text: 'Motor and speed limits on individual lakes are not mapped in this app.', url: 'https://tc.canada.ca/en/marine-transportation/marine-safety/safe-boating-guide' }] },
  { id: 'drone', name: 'Drones', layers: ['protected'],
    docs: () => [{ id: 'nrc', title: 'Drone site selection map', url: 'https://nrc.canada.ca/en/drone-tool-2/', about: 'Airspace is not mapped in this app' }, { id: 'tc-drone', title: 'Where to fly your drone', url: 'https://tc.canada.ca/en/aviation/drone-safety/learn-rules-you-fly-your-drone/where-fly-your-drone' }, { id: 'bc-drone', title: 'BC Parks permits', url: 'https://bcparks.ca/park-use-permits/activities-that-need-authorization/' }],
    facts: () => [{ text: 'Recreational drones are prohibited in national parks.', url: PARKS }, { text: 'BC Parks rarely allows drones, and flying without permission is illegal.', url: 'https://bcparks.ca/park-use-permits/activities-that-need-authorization/' }] },
];

const landTiles = new Map<string, Promise<Shape[]>>();
function shapes(s: LandSource, x: number, y: number): Promise<Shape[]> {
  const k = `${s}/${x}/${y}`; let t = landTiles.get(k);
  if (!t) { t = loadTile(s, LAND_Z1, x, y, AbortSignal.timeout(15000)).then((b) => decodeLand(b, x, y)); t.catch(() => landTiles.delete(k)); if (landTiles.size > 150) landTiles.delete(landTiles.keys().next().value!); landTiles.set(k, t); }
  return t;
}
/** Owner records at a spot. BC only publishes parcels, so a spot inside BC with none is reported as likely Crown. */
async function ownersAt(s: LandSource, at: number[]): Promise<Props[]> {
  if (!within(LAND_BOUNDS[s], at)) return [];
  const p = shapesAt(await shapes(s, ...landTileAt(at)), at).map((x) => x.p); if (p.length) return p;
  const inside = async (id: string) => (await loadBundled(overlayById(id)!)).features.some((f) => within(f.bbox as BBox, at) && inPolygon(f.geometry, at));
  return (await inside('bc_muni')) ? [{ o: 'none' }] : (await inside('bc_wmu')) ? [{ o: 'crown' }] : [];
}

interface Got { features: GeoJSON.Feature[]; when?: number; /** false when some of the box could not be checked */ complete: boolean }
/** Features near a box, from the app itself, a saved area or the network. */
async function gather(o: Overlay, b: BBox): Promise<Got> {
  if (o.tiles) { const at: LngLat = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; return { features: (await ownersAt(o.tiles, at)).map((p) => ({ type: 'Feature', properties: p, geometry: { type: 'Polygon', coordinates: [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]]] } })), when: await landIndex().then((i) => Date.parse(`${i.date}T12:00`), () => undefined), complete: true }; }
  if (o.file) { const f = await loadBundled(o); return { features: f.features, when: f.fetched, complete: true }; }
  const fromSaved = async (): Promise<Got> => {
    const d = await db(), out: Got = { features: [], complete: false };
    for (const r of await d.getAll('regions')) {
      if (r.bbox[0] > b[2] || r.bbox[2] < b[0] || r.bbox[1] > b[3] || r.bbox[3] < b[1]) continue;
      const f = await d.get('overlays', `${r.id}/${o.id}`); if (!f) continue;
      out.features.push(...f.features); out.when = Math.min(out.when ?? Infinity, f.fetched ?? r.updated); out.complete ||= bboxContains(r.bbox, b);
    }
    return out;
  };
  const saved = await fromSaved(); if (saved.complete && !(o.live && navigator.onLine)) return saved;
  if (navigator.onLine) try { const f = await fetchOverlay(o, b, AbortSignal.timeout(15000)); return { features: f.features, when: f.fetched, complete: true }; } catch { /* use what is saved */ }
  return saved;
}
const touches = (f: GeoJSON.Feature, b: BBox) => { const g = (f.bbox ??= geomBBox(f.geometry)) as BBox; return g[0] <= b[2] && g[2] >= b[0] && g[1] <= b[3] && g[3] >= b[1]; };

const PINS = 'bc_noshoot_pins';
/** Closures with no mapped edge, close enough to matter, nearest first. */
export const nearPins = (list: GeoJSON.Feature[], at: LngLat): Props[] => list.map((f): Props => ({ ...f.properties!, _km: dist(at, (f.geometry as GeoJSON.Point).coordinates) / 1000 })).filter((p) => p._km <= p.km).sort((a, b) => a._km - b._km).slice(0, 4);

export interface Zones { hits: Hit[]; unchecked: Overlay[]; /** still waiting on a server */ pending: Overlay[] }
/** `onPart` gets what is known so far each time a layer answers, so one slow server doesn't hold up the rest. */
export async function zonesAt(at: LngLat, ids: string[], onPart?: (z: Zones) => void): Promise<Zones> {
  const e = .0001, b: BBox = [at[0] - e, at[1] - e, at[0] + e, at[1] + e], unchecked: Overlay[] = [];
  const list = ids.map(overlayById).filter((o): o is Overlay => o?.geom === 'fill' || o?.id === PINS), found = new Map<string, Hit[]>();
  const sofar = (): Zones => ({ hits: list.flatMap((o) => found.get(o.id) ?? []), unchecked, pending: list.filter((o) => !found.has(o.id)) });
  await Promise.all(list.map(async (o) => {
    const r = await gather(o, b).catch((): Got => ({ features: [], complete: false })); if (!r.complete) unchecked.push(o);
    const seen = new Set<string>();
    found.set(o.id, (o.id === PINS ? nearPins(r.features, at) : r.features.filter((f) => touches(f, b) && inPolygon(f.geometry, at)).map((f) => f.properties!)).map((p): Hit => ({ o, p, when: r.when })).filter((h) => { const i = o.info(h.p), k = i.title + i.rows.join(); return !seen.has(k) && !!seen.add(k); })); onPart?.(sofar());
  }));
  return sofar();
}
export async function whereIs(at: LngLat): Promise<Where> {
  const { hits } = await zonesAt(at, ['bc_wmu', 'ab_wmu', 'ab_fmz', 'pfma', 'natparks']), get = (id: string) => hits.find((x) => x.o.id === id)?.p;
  const mu = get('bc_wmu'), ab = get('ab_wmu'), fz = get('ab_fmz'), sea = get('pfma'), bc = !!mu || !!sea, inAb = !!ab || !!fz, neither = !bc && !inAb;
  return { bc: bc || neither, ab: inAb || neither, region: mu?.REGION_RESPONSIBLE_ID, mu: mu?.WILDLIFE_MGMT_UNIT_ID, fmz: fz?.FISHUNIT_NAME, wmu: ab && String(+ab.WMUNIT_CODE), tidal: sea?.MGNT_AREA, sub: sea?.LABEL, park: get('natparks')?.adminAreaId };
}

const OFFROAD = ['atv', 'moto', 'snowmobile'];
/** Which zones matter to an activity. Hunting-only vehicle closures don't stop someone driving through. */
export function closes(id: string, p: Props, profile: string): boolean {
  const sled = profile === 'snowmobile', motor = profileById(profile).kind === 'motor' || sled, off = OFFROAD.includes(profile), type = String(p.PROHIBITION_TYPE ?? '');
  switch (id) {
    case 'bc_mvp': return motor && !/Hunting/.test(type) && (/^Motor Vehicle/.test(type) || (/^Snowmobile/.test(type) ? sled : off));
    case 'bc_ama': return sled && p._c === 1 && p.AREA_MANAGEMENT_CLASS !== 'Wildlife Act - MVPR'; // those are already in bc_mvp
    case 'bc_sled': return sled && p._c === 1;
    case 'ab_pluz': return motor;
    case 'ab_ohv': return off || profile === '4x4';
    case 'bc_parks': return /closure$|^Inaccessible|permit required/i.test(p.ACCESS_STATUS ?? '');
    case 'ab_fire': return /Closure/.test(p.alert_type ?? '');
    case 'bc_evac': return /order/i.test(p.ORDER_ALERT_STATUS ?? '');
    case 'bc_area': return true;
  }
  return false;
}
const ON_ROADS = ['car', 'roadbike', 'gravel'];
/** Stretches of a route that leave Crown land. Short ones are ignored: parcel lines and trails are rarely that exact. */
async function landAlong(pts: number[][], profile: string, mayBC: boolean, mayAB: boolean): Promise<Warning[]> {
  if (ON_ROADS.includes(profile)) return [];
  if (new Set(pts.map((p) => landTileAt(p).join())).size > 120) throw new Error('Route too long to check');
  const areas = mayAB ? (await loadBundled(overlayById('ab_area')!)).features : [];
  const sum = new Map<string, { m: number; at: LngLat }>(); let run: { k: string; m: number; at: LngLat } | null = null;
  const close = () => { if (run && run.m >= 150) { const t = sum.get(run.k); t ? (t.m += run.m) : sum.set(run.k, { m: run.m, at: run.at }); } run = null; };
  for (let i = 0; i < pts.length; i++) {
    const own = mayBC ? await ownersAt('landbc', pts[i]) : [], white = areas.some((f) => f.properties!.GWA_NAME === 'White Area' && within(f.bbox as BBox, pts[i]) && inPolygon(f.geometry, pts[i]));
    const k = own.some((p) => /^(private|mixed|unknown)$/.test(p.o)) ? 'private or unconfirmed land' : own.some((p) => p.o === 'nation') ? 'First Nations land' : own.some((p) => p.o === 'federal') ? 'federal land' : white ? "Alberta's White Area, where most land is private" : '';
    if (run && run.k === k) run.m += dist(pts[i - 1], pts[i]); else { close(); if (k) run = { k, m: 0, at: pts[i].slice(0, 2) as LngLat }; }
  }
  close(); return [...sum].map(([k, v]) => ({ kind: 'closure', text: `About ${v.m < 1000 ? `${Math.round(v.m / 50) * 50} m` : `${(v.m / 1000).toFixed(1)} km`} ${profile === 'paddle' ? `runs through ${k}. Check before you land, carry or camp there` : `crosses ${k}. Check that the road or trail is open to the public`}`, at: v.at }));
}
const ROUTE_LAYERS = ['bc_mvp', 'bc_ama', 'bc_sled', 'ab_pluz', 'ab_ohv', 'bc_parks', 'ab_fire', 'bc_area', 'bc_evac'], SLED_ONLY = ['bc_ama', 'bc_sled'];
/** Closures a route passes through, plus a line naming any layer that couldn't be checked. */
export async function routeZones(coords: number[][], profile: string): Promise<Warning[]> {
  const b = geomBBox({ type: 'LineString', coordinates: coords }), out: Warning[] = [], missed: string[] = [], pts: number[][] = [];
  for (const c of coords) if (!pts.length || dist(pts[pts.length - 1], c) > 60) pts.push(c); pts.push(coords[coords.length - 1]);
  const mayBC = b[0] < -114, mayAB = b[2] > -120; // the border lies between these, so skip sources that can't apply
  await Promise.all(ROUTE_LAYERS.map(async (id) => {
    const o = overlayById(id)!; if (!(o.area === 'BC' ? mayBC : mayAB) || (SLED_ONLY.includes(id) && profile !== 'snowmobile') || (id === 'ab_ohv' && !OFFROAD.includes(profile) && profile !== '4x4')) return;
    const r = await gather(o, b).catch((): Got => ({ features: [], complete: false })), seen = new Set<string>(); if (!r.complete) missed.push(o.name);
    for (const f of r.features) {
      const p = f.properties!; if (!touches(f, b) || !closes(id, p, profile)) continue;
      const hit = firstInside(f.geometry, pts, f.bbox as BBox | undefined); if (!hit) continue;
      const i = o.info(p), what = id === 'bc_mvp' ? `${p.PROHIBITION_TYPE.replace(/Areas$/, 'area').toLowerCase()}, ${(p.EFFECTIVE_DESCRIPTION ?? 'see the regulation').replace(/^./, (c: string) => c.toLowerCase())}. ${p.EXEMPTION ? `Exemption: ${p.EXEMPTION.replace(/\.$/, '')}. ` : ''}Some roads may stay open` : i.rows[0], text = what ? `${i.title}: ${what}` : i.title;
      if (!seen.has(text)) { seen.add(text); out.push({ kind: 'closure', text, at: hit.slice(0, 2) as LngLat }); }
    }
  }));
  await landAlong(pts, profile, mayBC, mayAB).then((w) => out.push(...w), () => missed.push('land ownership'));
  if (missed.length) out.push({ kind: 'closure', text: `Couldn't check for this route: ${missed.join(', ')}`, at: coords[0].slice(0, 2) as LngLat });
  return out;
}

// ---------- rulebooks kept on this device ----------
export interface Book { id: string; title: string; saved: number; file: Blob }
export async function loadBooks(): Promise<Map<string, Book>> { return new Map(((await (await db()).getAll('kv', IDBKeyRange.bound('book:', 'book:~'))) as Book[]).map((b) => [b.id, b])); }
export async function keepBook(doc: Doc, file: File) {
  if ((await file.slice(0, 5).text()) !== '%PDF-') throw new Error('That file is not a PDF.');
  const book: Book = { id: doc.id, title: doc.title, saved: Date.now(), file: new Blob([await file.arrayBuffer()], { type: 'application/pdf' }) };
  await (await db()).put('kv', book, `book:${doc.id}`);
}
export const dropBook = async (id: string) => (await db()).delete('kv', `book:${id}`);
