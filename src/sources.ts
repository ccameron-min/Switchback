import { decodeLine, geomBBox, type BBox } from './geo';
import { BC, clean, day, OGLBC, rows, type Overlay } from './overlay';
import { LAND } from './land';
import { NO_SHOOT } from './closures';
import { CLIMBING } from './climbing';
import { OFFICIAL } from './official';
import { PADDLE } from './paddle';
import { RIVERS } from './rivers';
import { SIGHTINGS } from './sightings';
import { ZONES } from './zones';

export type { Info, Overlay } from './overlay';

export const OVERLAYS: Overlay[] = [
  ...LAND, ...(__TRIAL__ ? [] : NO_SHOOT),
  OFFICIAL,
  { id: 'bc_fsr', group: 'Roads, places and land', name: 'Forest service & permit roads', about: 'Resource roads with permit status. Dashed means retired.', area: 'BC', geom: 'line', color: '#a4511b', minzoom: 11,
    url: BC('British_Columbia_Forest_Tenure_Road_Section_Lines_-_View', 3), fields: ['MAP_LABEL', 'ROAD_SECTION_NAME', 'FILE_TYPE_DESCRIPTION', 'LIFE_CYCLE_STATUS_CODE', 'CLIENT_NAME', 'RETIREMENT_DATE'], simplify: .00003, credit: OGLBC,
    info: (p) => ({ title: p.ROAD_SECTION_NAME || p.MAP_LABEL || 'Resource road', rows: rows(p.FILE_TYPE_DESCRIPTION, p.LIFE_CYCLE_STATUS_CODE === 'RETIRED' ? `Retired ${day(p.RETIREMENT_DATE)}. May be deactivated or impassable.` : 'Active tenure', p.CLIENT_NAME && `Held by ${p.CLIENT_NAME}`, p.MAP_LABEL) }) },
  { id: 'bc_rec', group: 'Roads, places and land', name: 'Recreation sites and trails', about: 'Campsites, day-use sites and trails, with closures.', area: 'BC', geom: 'point', color: '#1d7a46', icon: 'tent', minzoom: 8, live: true,
    url: BC('RecSitesReservesInterpForests_DetailsClosures_publicView', 0), fields: ['PROJECT_NAME', 'PROJECT_TYPE', 'CLOSURE_IND', 'CLOSURE_DATE', 'CLOSURE_TYPE', 'CLOSURE_COMMENT', 'DEFINED_CAMPSITES', 'SITE_LOCATION', 'SITE_DESCRIPTION'], credit: OGLBC,
    info: (p) => ({ title: p.PROJECT_NAME || 'Recreation site', rows: rows(p.CLOSURE_IND === 'Y' && `CLOSED${p.CLOSURE_DATE ? ` since ${day(p.CLOSURE_DATE)}` : ''}. ${clean(p.CLOSURE_COMMENT) ?? ''}`, p.DEFINED_CAMPSITES > 0 ? `${p.DEFINED_CAMPSITES} ${p.DEFINED_CAMPSITES > 1 ? 'campsites' : 'campsite'}` : 'No campsites listed', String(p.PROJECT_TYPE ?? '').replace(/^\w+ - /, ''), p.SITE_LOCATION && `Near ${p.SITE_LOCATION}`), note: clean(p.SITE_DESCRIPTION) }) },
  { id: 'bc_fsr_safety', group: 'Roads, places and land', name: 'Road safety notices', about: 'Washouts, hazards and industrial traffic on forest roads.', area: 'BC', geom: 'point', color: '#c2410c', icon: 'hazard', minzoom: 7, live: true,
    url: BC('FSR_Safety_Information_View', 0), fields: ['ALERT_TYPE', 'LOCATION', 'INFORMATION', 'NOTICE', 'Contact'], credit: OGLBC,
    info: (p) => ({ title: p.LOCATION || 'Road notice', rows: rows(p.ALERT_TYPE, p.Contact && `Contact: ${p.Contact}`), note: clean(p.INFORMATION), link: p.NOTICE }) },
  { id: 'bc_fires', group: 'Fire and closures', name: 'Active wildfires', about: 'Fires not yet out.', area: 'BC', geom: 'point', color: '#dc2626', icon: 'fire', minzoom: 4, live: true,
    url: BC('BCWS_ActiveFires_PublicView', 0), where: "FIRE_STATUS<>'Out'", fields: ['INCIDENT_NAME', 'FIRE_NUMBER', 'FIRE_STATUS', 'CURRENT_SIZE', 'GEOGRAPHIC_DESCRIPTION', 'FIRE_URL'], credit: OGLBC,
    info: (p) => ({ title: p.GEOGRAPHIC_DESCRIPTION || p.INCIDENT_NAME || 'Wildfire', rows: rows(p.FIRE_STATUS, p.CURRENT_SIZE != null && `${p.CURRENT_SIZE} ha`, p.FIRE_NUMBER), link: p.FIRE_URL }) },
  { id: 'bc_perimeters', group: 'Fire and closures', name: 'Fire perimeters (this year)', about: 'Mapped burn areas. Expect hazard trees and closures.', area: 'BC', geom: 'fill', color: '#ef4444', minzoom: 6, live: true, simplify: .0002,
    url: BC('BCWS_FirePerimeters_PublicView', 0), fields: ['FIRE_NUMBER', 'FIRE_STATUS', 'FIRE_SIZE_HECTARES', 'FIRE_URL'], credit: OGLBC,
    info: (p) => ({ title: `Fire ${p.FIRE_NUMBER}`, rows: rows(p.FIRE_STATUS, `${p.FIRE_SIZE_HECTARES} ha`), link: p.FIRE_URL }) },
  { id: 'bc_evac', group: 'Fire and closures', name: 'Evacuation orders & alerts', about: 'Current orders and alerts.', area: 'BC', geom: 'fill', color: '#9333ea', minzoom: 4, live: true, simplify: .0002,
    url: BC('Evacuation_Orders_and_Alerts', 0), fields: ['EVENT_NAME', 'EVENT_TYPE', 'ORDER_ALERT_STATUS', 'ISSUING_AGENCY', 'DATE_MODIFIED'], credit: OGLBC,
    info: (p) => ({ title: `Evacuation ${p.ORDER_ALERT_STATUS ?? 'notice'}`, rows: rows(p.EVENT_NAME, p.EVENT_TYPE, p.ISSUING_AGENCY, p.DATE_MODIFIED && `Updated ${day(p.DATE_MODIFIED)}`) }) },
  { id: 'ab_trails', group: 'Roads, places and land', name: 'Cutlines & trails', about: 'Provincial base features. Mapped does not mean open to vehicles.', area: 'AB', geom: 'line', color: '#8a5a00', minzoom: 11, simplify: .00003,
    url: 'https://geospatial.alberta.ca/titan/rest/services/base_access/base_access_cutline_trail/MapServer/0', fields: ['FEATURE_TYPE_DESC', 'GEO_DATE'], credit: 'Open Government Licence - Alberta',
    info: (p) => ({ title: p.FEATURE_TYPE_DESC || 'Cutline / trail', rows: rows(p.GEO_DATE && `Surveyed ${p.GEO_DATE}`, 'Check the Public Land Use Zone rules before driving.') }) },
  { id: 'protected', group: 'Roads, places and land', name: 'Parks & protected areas', about: 'Parks, ecological reserves and conserved land.', area: 'BC + AB', geom: 'fill', color: '#2f7d32', minzoom: 7, simplify: .0003,
    url: 'https://maps-cartes.ec.gc.ca/arcgis/rest/services/CWS_SCF/CPCAD/MapServer/0', fields: ['NAME_E', 'TYPE_E', 'OWNER_E', 'MGMT_E'], credit: 'Environment and Climate Change Canada, CPCAD (Open Government Licence - Canada)',
    info: (p) => ({ title: p.NAME_E || 'Protected area', rows: rows(p.TYPE_E, p.MGMT_E && `Managed by ${p.MGMT_E}`) }) },
  ...ZONES, SIGHTINGS, CLIMBING, RIVERS, PADDLE,
];
export const GROUPS = [...new Set(OVERLAYS.map((o) => o.group))];
/** Layers an area download has to fetch. The others ship with the app. */
/** BC lists trails and day-use sites together with campsites, so each needs its own symbol. */
export const REC_ICONS = { camp: { name: 'Campsite', icon: 'tent', color: '#1d7a46' }, trail: { name: 'Trail', icon: 'sign', color: '#8a5a00' }, day: { name: 'Site with no campsites listed', icon: 'table', color: '#4d7c0f' } };
export const DOWNLOADABLE = OVERLAYS.filter((o) => !o.file);
/** Asks an outside community site, so these are only saved with an area by people who have turned them on. */
export const OPT_IN = ['sightings', 'climbing'];
export const overlayById = (id: string) => OVERLAYS.find((o) => o.id === id);

export type Dated = GeoJSON.FeatureCollection & { fetched?: number };
const bundled = new Map<string, Promise<Dated>>();
/** Zones that ship with the app. Each keeps its bounds, so point and route checks stay quick. */
export function loadBundled(o: Overlay): Promise<Dated> {
  let t = bundled.get(o.id);
  if (!t) {
    t = fetch(new URL(`data/${o.id}.json`, document.baseURI)).then(async (r): Promise<Dated> => {
      if (!r.ok) throw new Error(`${o.name}: ${r.status}`);
      const j = await r.json(), un = (c: any): any => (typeof c === 'string' ? decodeLine(c) : typeof c === 'number' ? c : c.map(un));
      const features = j.features.map((f: any): GeoJSON.Feature => { const geometry = { type: f.t, coordinates: un(f.c) }; return { type: 'Feature', geometry, bbox: geomBBox(geometry), properties: { ...f.p, _l: o.id, _c: o.closed?.(f.p) ? 1 : 0 } }; });
      return { type: 'FeatureCollection', features, fetched: Date.parse(`${j.date}T12:00`) };
    });
    t.catch(() => bundled.delete(o.id)); bundled.set(o.id, t);
  }
  return t;
}

/** Reads every page of an ArcGIS layer inside the box. */
export async function fetchOverlay(o: Overlay, b: BBox, signal?: AbortSignal, maxPages = 40): Promise<Dated> {
  if (o.load) return o.load(b, signal);
  if (o.parts) { const all = await Promise.all(o.parts.map((n) => fetchOverlay({ ...o, parts: undefined, url: `${o.url}/${n}` }, b, signal, maxPages))); return { ...all[0], features: all.flatMap((f) => f.features) }; }
  const features: GeoJSON.Feature[] = [], fetched = Date.now();
  for (let page = 0; page < maxPages; page++) {
    const q = new URLSearchParams({ where: o.where ?? '1=1', geometry: b.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326', outSR: '4326', spatialRel: 'esriSpatialRelIntersects',
      outFields: o.fields.join(','), geometryPrecision: '5', resultOffset: String(page * 1000), resultRecordCount: '1000', f: 'geojson' });
    if (o.simplify) q.set('maxAllowableOffset', String(o.simplify));
    const r = await fetch(`${o.url}/query?${q}`, { signal }), j = await r.json();
    if (!r.ok || !j.features) throw new Error(`${o.name}: ${j.error?.message ?? r.status}`);
    for (const f of j.features) if (f.geometry) features.push({ type: 'Feature', geometry: f.geometry, properties: { ...f.properties, _l: o.id, _c: o.closed?.(f.properties) ? 1 : 0 } });
    if (j.features.length < 1000) break;
  }
  return { type: 'FeatureCollection', features, fetched };
}
export { POI_KINDS } from './places.ts';
