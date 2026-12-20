// Saves official zone boundaries into public/data so they ship inside the app and work anywhere offline.
// Run with: npm run zones. Some of these services do not allow web apps to read them, so a script has to.
import { writeFileSync } from 'node:fs';
import { encodeLine } from '../src/geo.ts';

const BC = 'https://maps.gov.bc.ca/arcgis/rest/services/whse/', AB = 'https://geospatial.alberta.ca/titan/rest/services/', ABO = 'https://services.arcgis.com/Eb8P5h4CJk8utIBz/arcgis/rest/services/';
const DFO = 'https://egisp.dfo-mpo.gc.ca/arcgis/rest/services/Pacific/';
const ABM = 'https://geospatial.alberta.ca/mimas/rest/services/boundaries/';
const W = BC + 'bcgw_pub_whse_wildlife_management/MapServer/';
const SETS = [
  ['bc_wmu', W + 25, .0004, 'WILDLIFE_MGMT_UNIT_ID,REGION_RESPONSIBLE_ID,REGION_RESPONSIBLE_NAME,GAME_MANAGEMENT_ZONE_NAME'],
  ['bc_leh', W + 64, .0003, 'LIMITED_ENTRY_HUNTING_ZONE,LTD_ENTRY_HUNTING_ZONE_TYPE,LTD_ENTRY_HUNTING_ZONE_LABEL,MANAGEMENT_UNITS'],
  ['bc_mvp', W + 75, .00015, 'REGULATION_GEOGRAPHIC_NAME,PROHIBITION_TYPE,EFFECTIVE_DESCRIPTION,EXEMPTION,SCHEDULE,SECTION,REGION,MU_NUMBER'],
  ['bc_mvp_roads', W + 74, .00005, 'REGULATION_GEOGRAPHIC_NAME,ROAD_NAME,ACCESS_STATUS,ACCESS_DESCRIPTION,ACCESS_LIMITATION,REGION'],
  ['bc_ama', BC + 'bcgw_pub_whse_wildlife_inventory/MapServer/9', .00015, 'SNOWMOBILE_AREA_NAME,AREA_MANAGEMENT_CLASS,AREA_TIMING_RESTRICTIONS,AREA_FEATURE_NOTES', 'AREA_POLYGON_RETIRED_DATE IS NULL'],
  ['ab_wmu', AB + 'recaccess/recaccess_wmu/MapServer/1', .0003, 'WMUNIT_NAME,WMUNIT_CODE'],
  ['ab_fmz', AB + 'fisheries/fisheries_regulations/MapServer/4', .0005, 'FISHUNIT_NAME'],
  ['natparks', 'https://proxyinternet.nrcan.gc.ca/arcgis/rest/services/CLSS-SATC/CLSS_Administrative_Boundaries/MapServer/1', .0003, 'adminAreaId,adminAreaNameEng', "adminAreaId IN ('BANF','JASP','YOHO','KOOT','REVE','GLAC','WATE','ELKI','WOOD','PRIM','GULF','GWAA')"],
  ['ab_whirl', AB + 'biota/whirling_disease_decontamination_zones_10tm_nad83_aep/MapServer/5', .001, 'ZONE'],
  ['ab_pluz', ABO + 'Pluz_web/FeatureServer/0', .0001, 'PLUZ_NAME,LinkWeb,MapLink1'],
  ['ab_grazing', AB + 'recaccess/recaccess_grazing/MapServer/1', .00015, 'ACTIVITY_TYPE,ACTIVITY_ID,COMMON_NAME'],
  // includes leases being renewed: the old one has lapsed on paper but the land is still in use
  ['bc_grazing', BC + 'bcgw_pub_whse_tantalis/MapServer/5', .0001, 'TENURE_STAGE,TENURE_STATUS,TENURE_LOCATION,CROWN_LANDS_FILE,TENURE_EXPIRY', "TENURE_PURPOSE='AGRICULTURE' AND TENURE_SUBPURPOSE='GRAZING' AND TENURE_TYPE='LEASE' AND (TENURE_STAGE='TENURE' OR APPLICATION_TYPE_CDE='REP')"],
  ['ab_area', ABM + 'land_green_white_area_public/MapServer/0', .0005, 'GWA_NAME'],
  ['ab_camp_pass', ABM + 'land_public_land_camping_pass_public/MapServer/0', .0003, 'Name'],
  ['ab_reserves', ABM + 'indigenous_land_public/MapServer/1', .0001, 'IRES_NAME,NTN_NAME'],
  ['bc_reserves', 'https://services6.arcgis.com/ubm4tcTYICKBpist/arcgis/rest/services/British_Columbia_Indian_Reserves_and_Band_Names_-_View/FeatureServer/12', .0001, 'ENGLISH_NAME,BAND_NAME'],
  ['bc_muni', BC + 'bcgw_pub_whse_legal_admin_boundaries/MapServer/18', .0001, 'ADMIN_AREA_NAME,ADMIN_AREA_ABBREVIATION'],
  ['ab_kpass', ABO + 'KC_Conservation_Pass/FeatureServer/0', .0002, 'OBJECTID_1'],
  ['pfma', DFO + 'DFO_BC_PFMA_SUBAREAS_50K_V3_1/MapServer/0', .0004, 'LABEL,MGNT_AREA', 'MGNT_AREA>0'],
  ['rca', DFO + 'PSSI_FRIM_Fishing_Regulations/MapServer/0', .0001, 'NameEN,UrlEN', "TypeEN='Rockfish Conservation Area'"],
  ['sturgeon', 'https://services6.arcgis.com/ubm4tcTYICKBpist/arcgis/rest/services/SBOT_Sturgeon_FS_White_Sturgeon_Spawning_Closure/FeatureServer/3', .00003, 'Name,Status'],
];
const ask = async (u) => { for (let a = 0; ; a++) try { const r = await fetch(u, { signal: AbortSignal.timeout(90e3) }), j = await r.json(); if (j.error) throw new Error(j.error.message); return j; } catch (e) { if (a > 2) throw e; } };
const only = process.argv.slice(2); // optionally name the layers to refresh
await Promise.all(SETS.filter((s) => !only.length || only.includes(s[0])).map(async ([id, url, tol, fields, where = '1=1']) => {
  const total = (await ask(`${url}/query?${new URLSearchParams({ where, returnCountOnly: 'true', f: 'json' })}`)).count, features = [];
  for (let got = 0; got < total;) {
    const j = await ask(`${url}/query?${new URLSearchParams({ where, outFields: fields, outSR: '4326', geometryPrecision: '5', maxAllowableOffset: String(tol), resultOffset: String(got), resultRecordCount: '50', f: 'geojson' })}`);
    if (!j.features.length) break; got += j.features.length;
    for (const { geometry: g, properties: p } of j.features) if (g) features.push({ p: Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null && v !== '' && v !== ' ').map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])), t: g.type, c: ({ Polygon: (c) => c.map(encodeLine), MultiPolygon: (c) => c.map((r) => r.map(encodeLine)), LineString: encodeLine, MultiLineString: (c) => c.map(encodeLine) })[g.type](g.coordinates) });
  }
  if (features.length < total * .98) throw new Error(`${id}: only ${features.length} of ${total} came back`);
  const text = JSON.stringify({ date: new Date().toLocaleDateString('en-CA'), features }); writeFileSync(`public/data/${id}.json`, text);
  console.log(id, features.length, 'of', total, (text.length / 1e6).toFixed(2) + ' MB');
}));
