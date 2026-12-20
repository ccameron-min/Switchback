import { PARKS } from './fresh';
import { ABO, BC, clean, day, OGLAB, OGLBC, rows, type Overlay } from './overlay';

const title = (s: string) => s.toLowerCase().replace(/^./, (c) => c.toUpperCase());
/** DFO's page of limits and openings for a tidal area. Offshore areas share a page with the inshore one. */
/** Offshore areas share a page with the inshore area beside them. */
export const dfoPage = (n: number) => (n === 130 || n === 142 ? 2 : n === 22 ? 21 : n > 100 ? n - 100 : n);
export const dfoArea = (n: number) => `https://www.pac.dfo-mpo.gc.ca/fm-gp/rec/tidal-maree/a-s${dfoPage(n)}-eng.html`;
/** Boundaries that rarely change ship with the app, so they work everywhere with no download. */
const built = { geom: 'fill', minzoom: 0, url: '', file: true, fields: [] as string[] } as const;
const HUNT = 'Hunting', FISH = 'Fishing', RIDE = 'Vehicles and snowmobiles', FIRE = 'Fire and closures';

/** Hunting, fishing, vehicle and closure zones. */
export const ZONES: Overlay[] = [
  { ...built, id: 'bc_wmu', group: HUNT, name: 'BC management units', about: 'Seasons and limits are set by management unit.', area: 'BC', color: '#9a5b13', credit: OGLBC, label: ['concat', 'MU ', ['get', 'WILDLIFE_MGMT_UNIT_ID']],
    info: (p) => ({ title: `Management Unit ${p.WILDLIFE_MGMT_UNIT_ID}`, rows: rows(`Region ${p.REGION_RESPONSIBLE_ID}, ${p.REGION_RESPONSIBLE_NAME}`, p.GAME_MANAGEMENT_ZONE_NAME && `Game management zone: ${p.GAME_MANAGEMENT_ZONE_NAME}`) }) },
  { ...built, id: 'bc_leh', group: HUNT, name: 'BC limited entry zones', about: 'Where a species has a limited entry (draw) hunt. Zones overlap.', area: 'BC', color: '#a21caf', credit: OGLBC, label: ['concat', ['get', 'LTD_ENTRY_HUNTING_ZONE_TYPE'], '\n', ['get', 'LIMITED_ENTRY_HUNTING_ZONE']],
    info: (p) => ({ title: `Limited entry: ${title(p.LTD_ENTRY_HUNTING_ZONE_TYPE)}`, rows: rows(p.LTD_ENTRY_HUNTING_ZONE_LABEL, `Hunt zone ${p.LIMITED_ENTRY_HUNTING_ZONE}`) }) },
  { ...built, id: 'ab_wmu', group: HUNT, name: 'Alberta wildlife management units', about: 'Seasons and limits are set by unit.', area: 'AB', color: '#9a5b13', credit: OGLAB, label: ['concat', 'WMU ', ['to-string', ['to-number', ['get', 'WMUNIT_CODE']]]],
    info: (p) => ({ title: `WMU ${+p.WMUNIT_CODE}`, rows: rows(p.WMUNIT_NAME) }) },

  { ...built, id: 'ab_fmz', group: FISH, name: 'Alberta fish management zones', about: 'Default rules apply unless a lake or river has its own.', area: 'AB', color: '#1769aa', credit: OGLAB, label: ['get', 'FISHUNIT_NAME'],
    info: (p) => ({ title: `Fish management zone ${p.FISHUNIT_NAME}`, rows: [] }) },
  { ...built, id: 'natparks', group: FISH, name: 'National parks', about: 'Provincial hunting and fishing rules do not apply inside.', area: 'BC + AB', color: '#3f6212', credit: 'National park boundaries: Natural Resources Canada, Open Government Licence - Canada', label: ['get', 'adminAreaNameEng'],
    info: (p) => ({ title: PARKS[p.adminAreaId] ? `${PARKS[p.adminAreaId].name} National Park${/RESERVE/.test(p.adminAreaNameEng) ? ' Reserve' : ''}` : p.adminAreaNameEng, rows: ['National park rules apply here, not provincial ones.'], link: PARKS[p.adminAreaId]?.url }) },
  { ...built, id: 'pfma', group: FISH, name: 'Tidal fishing areas', about: 'Federal saltwater areas, copied from the fisheries department.', area: 'BC', color: '#0e7490', credit: 'Fisheries and Oceans Canada, non-commercial copy', label: ['concat', 'Area ', ['get', 'LABEL']],
    info: (p) => ({ title: `Tidal area ${p.LABEL}`, rows: rows(`Pacific fishery management area ${p.MGNT_AREA}`), link: dfoArea(p.MGNT_AREA) }) },
  { ...built, id: 'rca', group: FISH, name: 'Rockfish conservation areas', about: 'Restricted saltwater fishing. The closure order sets the exact edge.', area: 'BC', color: '#dc2626', credit: 'Fisheries and Oceans Canada, non-commercial copy', label: ['get', 'NameEN'],
    info: (p) => ({ title: `Rockfish conservation area: ${p.NameEN}`, rows: ['Fishing is restricted here. The official page has the exact boundary.'], link: p.UrlEN ?? 'https://www.pac.dfo-mpo.gc.ca/fm-gp/rec/restricted-restreint-eng.html' }) },
  { ...built, id: 'sturgeon', group: FISH, name: 'Sturgeon spawning areas', about: 'Fraser River spawning closures, as mapped in 2023.', area: 'BC', color: '#be185d', credit: OGLBC, label: ['get', 'Name'],
    info: (p) => ({ title: p.Name || 'Sturgeon spawning closure', rows: rows(p.Status && `Listed as: ${p.Status}`, 'Check the Region 2 fishing rules for dates.') }) },
  { ...built, id: 'ab_whirl', group: FISH, name: 'Alberta whirling disease zones', about: 'Decontamination zones for boats and gear.', area: 'AB', color: '#a16207', credit: OGLAB, label: ['get', 'ZONE'], closed: (p) => /RED/.test(p.ZONE),
    info: (p) => ({ title: `Whirling disease: ${title(p.ZONE)} zone`, rows: ['Clean, drain and dry boats, waders and gear between waters.'], link: 'https://www.alberta.ca/whirling-disease' }) },

  { ...built, id: 'bc_mvp', group: RIDE, name: 'BC motor vehicle closures', about: 'Wildlife Act areas closed to vehicles (red), or to hunting with them (orange).', area: 'BC', color: '#c2410c', credit: OGLBC, label: ['get', 'REGULATION_GEOGRAPHIC_NAME'], closed: (p) => !/Hunting/.test(p.PROHIBITION_TYPE),
    info: (p) => ({ title: p.REGULATION_GEOGRAPHIC_NAME || 'Vehicle closure', rows: rows(p.PROHIBITION_TYPE.replace(/Areas$/, 'area'), p.EFFECTIVE_DESCRIPTION, p.EXEMPTION && `Exemption: ${p.EXEMPTION}`, 'Some roads inside may stay open.', `Motor Vehicle Prohibition Regulation, schedule ${p.SCHEDULE}, section ${p.SECTION}`), link: 'https://www2.gov.bc.ca/gov/content/sports-culture/recreation/motor-vehicle-prohibitions' }) },
  { ...built, id: 'bc_mvp_roads', geom: 'line', group: RIDE, name: 'BC roads with vehicle rules', about: 'Roads that stay open, or close, inside those areas.', area: 'BC', color: '#7e22ce', credit: OGLBC,
    info: (p) => ({ title: p.ROAD_NAME || p.REGULATION_GEOGRAPHIC_NAME || 'Road with vehicle rules', rows: rows(p.ACCESS_STATUS, p.ACCESS_DESCRIPTION) }) },
  { ...built, id: 'bc_ama', group: RIDE, name: 'BC snowmobile areas', about: 'Riding areas. Red is closed for all or part of the year.', area: 'BC', color: '#2563c9', credit: OGLBC, label: ['get', 'SNOWMOBILE_AREA_NAME'], closed: (p) => !/^Open/.test(p.AREA_TIMING_RESTRICTIONS),
    info: (p) => ({ title: `Snowmobile area: ${p.SNOWMOBILE_AREA_NAME}`, rows: rows(p.AREA_TIMING_RESTRICTIONS, p.AREA_MANAGEMENT_CLASS === 'Wildlife Act - MVPR' ? 'Set by the Wildlife Act vehicle regulation' : p.AREA_MANAGEMENT_CLASS), note: p.AREA_FEATURE_NOTES, link: 'https://www2.gov.bc.ca/gov/content/sports-culture/recreation/motor-vehicle-prohibitions/snowmobiling-in-bc/snowmobile-closures' }) },
  { id: 'bc_sled', group: RIDE, name: 'Central Selkirk snowmobile status', about: 'Zones that open and close with caribou movements.', area: 'BC', geom: 'fill', color: '#2563c9', minzoom: 6, live: true, simplify: .0001, closed: (p) => p.Status === 'Closed', label: ['get', 'Status'],
    url: BC('management_areas_vw', 0), fields: ['Status', 'Chng_Date', 'Update_On', 'Wshd_ID'], credit: OGLBC,
    info: (p) => ({ title: `Central Selkirk zone ${p.Wshd_ID}: ${p.Status}`, rows: rows(p.Chng_Date && `Status since ${day(p.Chng_Date)}`, p.Update_On && `Source updated ${day(p.Update_On)}`) }) },
  { ...built, id: 'ab_pluz', group: RIDE, name: 'Alberta public land use zones', about: 'Each zone has its own vehicle and camping rules. Boundaries from 2021.', area: 'AB', color: '#7e22ce', credit: OGLAB, label: ['get', 'PLUZ_NAME'],
    info: (p) => ({ title: `${p.PLUZ_NAME} public land use zone`, rows: ['Some zones allow no vehicles. Where allowed, they may leave the road only on designated trails.'], link: p.LinkWeb || 'https://www.alberta.ca/public-land-use-zones' }) },
  { id: 'ab_ohv', group: RIDE, name: 'Alberta off-highway vehicle restrictions', about: 'Temporary restrictions by order.', area: 'AB', geom: 'fill', color: '#dc2626', minzoom: 4, live: true, simplify: .0003, closed: () => true,
    url: `${ABO}off_highway_vehicle_ohv_restriction/FeatureServer/0`, fields: ['Order_Number', 'Effective', 'Expiry', 'Website_Name', 'Website_URL'], credit: OGLAB,
    info: (p) => ({ title: 'Off-highway vehicle restriction', rows: rows(p.Website_Name, p.Order_Number && `Order ${p.Order_Number}`, p.Effective && `From ${day(p.Effective)}`, p.Expiry && `Until ${day(p.Expiry)}`), link: p.Website_URL }) },

  { id: 'bc_bans', group: FIRE, name: 'BC fire prohibitions', about: 'Campfire, open burning and other bans.', area: 'BC', geom: 'fill', color: '#dc2626', minzoom: 4, live: true, simplify: .0005, label: ['get', 'TYPE'],
    url: BC('British_Columbia_Bans_and_Prohibition_Areas_-_View', 14), fields: ['TYPE', 'ACCESS_PROHIBITION_DESCRIPTION', 'ACCESS_STATUS_EFFECTIVE_DATE', 'FIRE_CENTRE_NAME', 'BULLETIN_URL'], credit: OGLBC,
    info: (p) => ({ title: `Fire prohibition: ${p.TYPE ?? 'see bulletin'}`, rows: rows(p.FIRE_CENTRE_NAME, p.ACCESS_STATUS_EFFECTIVE_DATE && `From ${day(p.ACCESS_STATUS_EFFECTIVE_DATE)}`), note: clean(p.ACCESS_PROHIBITION_DESCRIPTION), link: p.BULLETIN_URL }) },
  { id: 'bc_area', group: FIRE, name: 'BC area restrictions', about: 'Places closed to the public, usually around wildfires.', area: 'BC', geom: 'fill', color: '#b91c1c', minzoom: 4, live: true, simplify: .0002, closed: () => true, label: ['get', 'NAME'],
    url: BC('British_Columbia_Area_Restrictions_-_View', 13), fields: ['NAME', 'ACCESS_STATUS_EFFECTIVE_DATE', 'FIRE_CENTRE_NAME', 'BULLETIN_URL'], credit: OGLBC,
    info: (p) => ({ title: `Area restriction: ${p.NAME ?? 'see bulletin'}`, rows: rows(p.FIRE_CENTRE_NAME, p.ACCESS_STATUS_EFFECTIVE_DATE && `From ${day(p.ACCESS_STATUS_EFFECTIVE_DATE)}`), link: p.BULLETIN_URL }) },
  { id: 'bc_parks', group: FIRE, name: 'BC Parks closures', about: 'Parks with closures, restrictions or a campfire ban.', area: 'BC', geom: 'fill', color: '#c2410c', minzoom: 5, live: true, simplify: .0003, closed: (p) => /^(Full closure|Inaccessible)$/.test(p.ACCESS_STATUS), label: ['get', 'ACCESS_STATUS'],
    url: BC('British_Columbia_Protected_Lands_Access_Restrictions_-_View2', 2), fields: ['PROTECTED_LANDS_NAME', 'ACCESS_STATUS', 'ACCESS_DETAILS', 'EVENT_TYPE', 'CAMPFIRE_BAN_IND', 'ACCESS_STATUS_EFFECTIVE_DATE', 'PARK_WEBSITE_URL'], credit: OGLBC,
    info: (p) => ({ title: p.PROTECTED_LANDS_NAME, rows: rows(p.ACCESS_STATUS, p.EVENT_TYPE, p.CAMPFIRE_BAN_IND === 'Y' && 'Campfire ban in effect', p.ACCESS_STATUS_EFFECTIVE_DATE && `Since ${day(p.ACCESS_STATUS_EFFECTIVE_DATE)}`), note: clean(p.ACCESS_DETAILS), link: p.PARK_WEBSITE_URL }) },
  { id: 'ab_fire', group: FIRE, name: 'Alberta fire bans and forest closures', about: 'Bans, restrictions, advisories and forest area closures.', area: 'AB', geom: 'fill', color: '#ea580c', minzoom: 4, live: true, simplify: .0005, closed: (p) => /Ban|Closure/.test(p.alert_type), label: ['get', 'alert_type'],
    url: `${ABO}alberta_fire_ban_system/FeatureServer`, parts: [4, 3, 2, 1], fields: ['name', 'alert_type', 'contact_number', 'start_date', 'order_number'], credit: OGLAB,
    info: (p) => ({ title: `${p.alert_type}: ${p.name}`, rows: rows(p.start_date && `From ${day(p.start_date)}`, p.contact_number && `Contact: ${p.contact_number}`), link: 'https://www.albertafirebans.ca/' }) },
  { ...built, id: 'ab_kpass', group: FIRE, name: 'Kananaskis Conservation Pass area', about: 'Where vehicles may need a pass. Boundary from 2021.', area: 'AB', color: '#0f766e', credit: OGLAB,
    info: () => ({ title: 'Kananaskis Conservation Pass area', rows: ['Check whether your vehicle needs a pass. Boundary from 2021.'], link: 'https://www.alberta.ca/kananaskis-conservation-pass' }) },
];
