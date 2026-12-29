import { db, kvGet, kvSet, uid, type Region, type Saved } from './db';
import { deleteRegion, downloadRegion, estimate, refreshConditions, type Progress } from './download';
import { bboxAreaKm2, bboxContains, dist, gainLoss, lineLength, outsideText, ringArea, parseCoords, type BBox, type LngLat } from './geo';
import { Follower, Gps } from './gps';
import { parseGpx } from './gpx';
import { canShareFile, canShareText, copyText, gpxFile, send, waypointText } from './share';
import { OWNERS } from './land';
import { accuracyRing, applyLayers, applyTheme, CLICKABLE, createMap, DEFAULT_LAYERS, ICONS, MINOR, ml, savedOverlay, setData, SLOPE_LEGEND, TRAILS, type Layers, type Theme } from './map';
import { PROFILES, profileById, type Options } from './routing/profiles';
import type { RoutePoint, RouteResult } from './routing/router';
import { call } from './rpc';
import { expired, inSeason, loadSalt, loadAbFish, loadFresh, loadSeasons, muNumber, rangeText, saltView, seasonsFor, type SaltLine, type Season, type SeasonFile } from './seasons';
import { newer, whatsNew } from './changelog';
import { aboutCard, feedbackDialog } from './feedback';
import { VERSION } from './project';
import { freshUrl, type FreshRegion, type FreshRow, type SaltArea, type SaltLimit } from './salt';
import { freshKey, freshToday, PARKS, PARKS_CHECKED, watersNear, type AbFish, type AbWater, type FreshWater, type ParkRules } from './fresh';
import { dfoArea } from './zones';
import { ABGUIDE, CHECKED, dropBook, keepBook, loadBooks, routeZones, TOPICS, whereIs, zonesAt, type Doc, type Where, type Zones } from './rules';
import { MAJORS, majorZoom, type Major } from './majors';
import { netIndex, netSize, type NetIndex } from './netfiles';
import { loadPlaces, mergePlaces } from './places.ts';
import { addDays, cleanMax, dayCues, dayLabel, daysOfRoute, daysOfSaved, expandTrip, insertNights, nightsOf, overLimit, passes, pickCamps, runningDistance, tripDefaults, validDate, type Camp, type Day, type TripPrefs } from './trip';
import { coastStation, dropTides, localDay, localTime, nearStations, savedTides, TIDE_LICENCE, TIDE_REACH, tides, tideStations, type Tide } from './tides';
import { MARGIN, crossingsOn, passTimes, tidalCrossings, tidalText, type Crossing } from './tidal';
import { ACTIVITIES, cleanTags, cleanType, liveFilter, matches, tagCounts, UNTAGGED, WP_TYPES } from './waypoints';
import { allReports, average, byText, CONDITIONS, condText, isReport, reportsOf, reportsOn, starText, takeIn, validDay, withReports, type Report, type ReportItem } from './reports';
import { areaUrl, readPin } from './climbing';
import { amount, history, newest, withPins } from './rivers';
import { cleanSorts, SORTS, sightingsIn } from './sightings';
import { trailFacts, trailTitle, trailType, type TrailClass, type TrailHit } from './trail';
import { BANS } from './closures';
import { DOWNLOADABLE, fetchOverlay, GROUPS, loadBundled, overlayById, OVERLAYS, POI_KINDS, REC_ICONS, type Info, OPT_IN } from './sources';
import { ago, area, ask, btn, dur, elevationChart, h, icon, iconBtn, km, mb, miniProfile, riverChart, mtr, segmented, shapeThumb, toast, toggle } from './ui';
import { MODES, modeOf, withMode, type Mode } from './modes';
import { ahead, compass, cone, fetchWind, windAt, type Wind } from './wind';
import { dropUnused, getPhoto, keepPhoto, MAX_PHOTOS, photoImg, readPhoto, type Photo } from './photos';
import { merge, pack, unpack, type Backup } from './backup';
import { TRIAL, trialBar } from './trial';
import { base64, native, onNative, saveBlob, unbase64 } from './native';
import { installCard, installed, installHint, startInstall, updateCard } from './install';
import './style.css'; // last, so it wins over the map library's own styles

type Tab = 'plan' | 'layers' | 'rules' | 'offline' | 'saved';
interface Plan { profile: string; opts: Options; points: RoutePoint[]; loop: boolean; trip?: TripPrefs }
/** Tides for one day of the trip: null when it doesn't reach the sea. */
type DayTides = { name: string; away: number; list: Tide[]; err?: string } | null;
/** When a beach section can be crossed on a given day. `times` is missing where no limit is published. */
type Beach = { c: Crossing; /** seconds of walking before it, and along it */ after: number; cross: number; times?: [number, number][]; lows?: number[]; err?: string };
/** What the map is measuring or showing wind for. One at a time, in a bar over the map. */
type Tool = { kind: 'measure'; pts: LngLat[] } | { kind: 'wind'; at: LngLat; i: number; wind?: Wind; err?: string };
type Size = 'peek' | 'half' | 'full'; type Look = 'auto' | Theme;
const phone = () => innerWidth < 800;
const S = {
  /** how much of a phone's screen the panel takes */ size: 'peek' as Size, look: await kvGet<Look>('look', 'auto'), tool: null as Tool | null, /** recording numbers fill the screen */ big: false, backedUp: await kvGet('backedUp', 0),
  tab: 'plan' as Tab, open: true, drawing: false, straight: false, sel: 0, results: [] as RouteResult[], /** the points the results were worked out from */ routed: [] as RoutePoint[], error: '', missing: false, busy: false, picking: false,
  plan: await kvGet<Plan>('plan', { profile: 'hike', opts: { difficulty: 2, avoidFerries: false, avoidHighways: false }, points: [], loop: false }),
  layers: { ...DEFAULT_LAYERS, ...(await kvGet<Partial<Layers>>('layers', {})) } as Layers,
  regions: await (await db()).getAll('regions'), saved: await (await db()).getAll('saved'),
  dl: null as { p: Progress; abort: AbortController; name: string } | null, dlLayers: DOWNLOADABLE.map((o) => o.id), /** which sightings to show */ sorts: cleanSorts(await kvGet<unknown>('sorts', null)), dlTopo: false, voice: await kvGet('voice', true),
  follow: null as Follower | null, followName: '', track: false,
  wpFilter: await kvGet<string[]>('wpFilter', []),
  tripNote: '', finding: false, tides: null as { days: DayTides[]; beaches?: Beach[][]; err?: string; busy?: boolean } | null, tideSaved: [] as { id: string; name: string; months: string[] }[],
  topic: await kvGet('topic', 'hunt'), rulesAt: null as LngLat | null, rules: null as { at: LngLat; topic: string; z: Where; } & Zones | null, limits: null as Limits | null, books: await loadBooks(),
};
if (!(await kvGet('landShown', false))) { S.layers.overlays = [...new Set(['bc_land', 'ab_area', ...S.layers.overlays])]; await kvSet('layers', S.layers); await kvSet('landShown', true); }
if (!(await kvGet('closuresShown', false))) { S.layers.overlays = [...new Set([...S.layers.overlays, 'bc_grazing', 'bc_noshoot', 'bc_noshoot_pins'])]; await kvSet('layers', S.layers); await kvSet('closuresShown', true); } // on once for people who had the app before
if (!(await kvGet('officialShown', false))) { if (!modeOf(S.layers)) S.layers.overlays = [...new Set(['official', ...S.layers.overlays])]; await kvSet('layers', S.layers); await kvSet('officialShown', true); } // likewise, unless a mode that leaves it out is on
if (!(await kvGet('abLandGone', false))) { // the old Alberta ownership map is gone, so swap the layer and clear its saved tiles
  const was = (l: string[]) => [...new Set(l.map((x) => (x === 'ab_land' ? 'ab_area' : x)))], d = await db(), range = IDBKeyRange.bound('landab/', 'landab0');
  if (S.layers.overlays.includes('ab_land')) { S.layers.overlays = was(S.layers.overlays); await kvSet('layers', S.layers); }
  for (const r of await d.getAll('regions')) if (r.layers.includes('ab_land')) await d.put('regions', { ...r, layers: was(r.layers) });
  await d.delete('tiles', range); await d.delete('browse', range); await kvSet('abLandGone', true); S.regions = await d.getAll('regions');
}
S.dlLayers = S.dlLayers.filter((x) => !OPT_IN.includes(x) || S.layers.overlays.includes(x));
const openGroups = new Set<string>();
const view = await kvGet('view', { center: [-123.02, 49.98] as LngLat, zoom: 9.500 });

// ---------- layout ----------
const app = document.getElementById('app')!, mapEl = h('div', { id: 'map', role: 'application', 'aria-label': 'Map' }), panel = h('section', { class: 'panel', 'aria-live': 'off' }), hud = h('div', { class: 'hud', hidden: true });
const searchIn = h('input', { type: 'search', placeholder: 'Search places, trails or coordinates', 'aria-label': 'Search', enterkeyhint: 'search' }) as HTMLInputElement, searchOut = h('div', { class: 'results', hidden: true });
const net = h('span', { class: 'net' });
/** The version, always in view. A dot on it means the app was updated since the list was last opened. */
let seen = await kvGet('seenVersion', ''); const verB = h('button', { type: 'button', class: 'ver', onclick: () => { whatsNew(seen); seen = VERSION; kvSet('seenVersion', seen); drawVer(false); } }, `v${VERSION}`);
const drawVer = (dot: boolean) => { verB.classList.toggle('dot', dot); verB.setAttribute('aria-label', `Version ${VERSION}. ${dot ? 'Updated: see what is new' : "What's new"}`); }; drawVer(false);
const TABS: [Tab, string, string][] = [['plan', 'Plan', 'plan'], ['layers', 'Layers', 'layers'], ['rules', 'Rules', 'rules'], ['offline', 'Offline', 'offline'], ['saved', 'Saved', 'saved']];
const nav = h('nav', { 'aria-label': 'Main' }, TABS.map(([id, name, ic]) => h('button', { type: 'button', 'data-tab': id, onclick: () => { if (S.big) { S.big = false; drawHud(); } const here = S.tab === id && S.open; if (here && !phone()) S.open = false; else openTab(id, here && S.size !== 'peek' ? 'peek' : 'half'); if (id === 'rules' && !here) checkRules(); render(); } }, icon(ic), name)));
const locateB = iconBtn('Show my location', 'locate', () => locate(), { class: 'fab' }), recB = iconBtn('Record a track', 'rec', () => toggleRec(), { class: 'fab rec' }), rulerB = iconBtn('Measure distance and area', 'ruler', () => setTool(S.tool?.kind === 'measure' ? null : { kind: 'measure', pts: [] }), { class: 'fab' });
const toolBar = h('div', { class: 'hud tool', hidden: true, role: 'region', 'aria-label': 'Map tool' });
app.append(mapEl, h('header', { class: 'search' }, icon('search'), searchIn, net, verB, searchOut), panel, nav, h('div', { class: 'fabs' }, locateB, recB, rulerB), hud, toolBar);
const map = createMap(mapEl, view);
(window as any).__map = map;
const drawn = h('div', { class: 'cross', hidden: true }, h('span', null, 'Area to save')); mapEl.append(drawn);

// ---------- day, night and sunlight ----------
const darkMode = matchMedia('(prefers-color-scheme: dark)'), theme = (): Theme => (S.look === 'auto' ? (darkMode.matches ? 'night' : 'day') : S.look);
function drawTheme() { document.documentElement.dataset.theme = theme(); applyTheme(map, theme()); }
function setLook(l: Look) { S.look = l; kvSet('look', l); drawTheme(); drawHud(); render(); }
darkMode.addEventListener('change', drawTheme); document.documentElement.dataset.theme = theme();

// ---------- panel ----------
const SIZES: Size[] = ['peek', 'half', 'full'], PEEK = 148, NAV = 62;
function openTab(t: Tab, size: Size = 'half') { S.tab = t; S.open = true; S.size = size; }
const sheetPx = (s: Size) => (s === 'peek' ? PEEK : s === 'half' ? innerHeight * .44 : innerHeight - NAV - 72 - (document.querySelector<HTMLElement>('.trial')?.offsetHeight ?? 0));
/** How much of the bottom of the map is covered on a phone. A full panel counts as half, because the map can't be seen at all then. */
const covered = () => (phone() ? NAV + (S.open ? sheetPx(S.size === 'full' ? 'half' : S.size) : 0) : 0);
const setSize = (s: Size | null) => { if (s) S.size = s; else S.open = false; render(); };
let dragged = 0;
/** The handle on top of the panel: drag it, tap it, or use the arrow keys. */
function grabber() {
  const step = (d: number) => { const i = SIZES.indexOf(S.size) + d; if (i < 3) setSize(SIZES[i] ?? null); panel.querySelector<HTMLElement>('.grab')?.focus(); };
  return h('button', { type: 'button', class: 'grab', 'aria-label': `Panel size: ${{ peek: 'small', half: 'half', full: 'full' }[S.size]}. Use the up and down keys to change it.`, onclick: () => { if (performance.now() - dragged > 300) setSize(S.size === 'half' ? 'peek' : 'half'); },
    onkeydown: (e: KeyboardEvent) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); step(e.key === 'ArrowUp' ? 1 : -1); } },
    onpointerdown: (e: PointerEvent) => {
      const y0 = e.clientY, h0 = panel.offsetHeight; let now = h0, last = { y: y0, t: e.timeStamp }, speed = 0, moved = false;
      const move = (m: PointerEvent) => { if (m.pointerId !== e.pointerId) return; if (!moved && Math.abs(m.clientY - y0) < 6) return; moved = true; now = Math.max(40, Math.min(sheetPx('full'), h0 + y0 - m.clientY)); speed = (last.y - m.clientY) / Math.max(1, m.timeStamp - last.t); last = { y: m.clientY, t: m.timeStamp }; panel.classList.add('dragging'); panel.style.height = `${now}px`; };
      const end = (m: PointerEvent) => {
        if (m.pointerId !== e.pointerId) return; removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); panel.classList.remove('dragging'); panel.style.height = ''; if (!moved) return; dragged = performance.now();
        const aim = now + Math.max(-130, Math.min(130, speed * 180)); if (aim < PEEK * .6) return setSize(null); setSize(SIZES.reduce((a, b) => (Math.abs(sheetPx(b) - aim) < Math.abs(sheetPx(a) - aim) ? b : a)));
      };
      addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
    } }, h('i', null));
}
function render() {
  document.body.dataset.tab = S.tab; document.body.dataset.size = S.open ? S.size : 'none'; document.body.classList.toggle('closed', !S.open);
  nav.querySelectorAll<HTMLElement>('button').forEach((b) => b.setAttribute('aria-current', String(b.dataset.tab === S.tab && S.open)));
  drawn.hidden = !(S.tab === 'offline' && S.open && !S.dl); drawRulesPin();
  const top = panel.scrollTop, same = panel.dataset.tab === S.tab;
  panel.replaceChildren(grabber(), ...{ plan: planTab, layers: layersTab, rules: rulesTab, offline: offlineTab, saved: savedTab }[S.tab]().filter((x): x is HTMLElement => !!x));
  const row = panel.querySelector('.topics fieldset'), cur = row?.querySelector<HTMLElement>('[aria-pressed=true]'); if (row && cur) row.scrollLeft = cur.offsetLeft - (row.clientWidth - cur.offsetWidth) / 2;
  panel.dataset.tab = S.tab; if (same) panel.scrollTop = top;
  mapEl.classList.toggle('drawing', S.drawing);
}
type Parts = (HTMLElement | null | false)[];

function planTab(): Parts {
  const p = profileById(S.plan.profile), wet = p.kind === 'paddle', n = S.plan.points.length, r = S.results[S.sel], set = (o: Partial<Plan>) => { Object.assign(S.plan, o); replan(); };
  const pickList = h('div', { class: 'acts', hidden: !S.picking }, [...new Set(PROFILES.map((x) => x.group))].map((g) => h('fieldset', null, h('legend', null, g),
    PROFILES.filter((x) => x.group === g).map((x) => h('button', { type: 'button', 'aria-pressed': String(x === p), onclick: () => { S.picking = false; set({ profile: x.id, ...(S.plan.trip && x.kind !== p.kind && { trip: { ...S.plan.trip, by: tripDefaults(x.kind).by, max: tripDefaults(x.kind).max } }) }); } }, x.name)))));
  return [
    r && !S.drawing && routeSummary(r),
    h('div', { class: 'row' },
      btn(S.drawing ? 'Done' : n ? 'Add points' : 'Plan a route', () => { S.drawing = !S.drawing; if (S.drawing) setTool(null); S.size = S.drawing ? 'peek' : S.results.length ? 'half' : S.size; render(); if (S.drawing) toast('Tap the map to add points. Drag a point to move it, or tap it for options.'); }, { class: S.drawing || !n ? 'pri' : '', icon: S.drawing ? 'saved' : 'plan' }),
      n > 0 && iconBtn('Undo last point', 'undo', () => set({ points: S.plan.points.slice(0, -1) })), n > 1 && iconBtn('Reverse route', 'swap', () => set({ points: reversed(S.plan.points) })), n > 0 && iconBtn('Clear route', 'trash', () => { S.drawing = false; set({ points: [], loop: false }); })),
    r && S.drawing && h('p', { class: 'brief', role: 'status' }, `${km(r.distance)} · ${dur(r.time)} · ${mtr(r.gain)} climb`),
    S.error ? h('p', { class: 'err', role: 'alert' }, icon('warn'), S.error) : null,
    S.missing && (S.dl ? h('p', { class: 'muted', role: 'status' }, `Saving ${S.dl.name}. If it covers these points, your route appears when it finishes.`) : btn('Download this area', frameRoute, { icon: 'offline', class: 'pri' })),
    S.busy && !r && h('p', { class: 'muted' }, 'Working out the route…'),
    r && routeCard(r),
    h('button', { type: 'button', class: 'act', 'aria-expanded': String(S.picking), onclick: () => { S.picking = !S.picking; render(); } }, h('span', null, h('small', null, 'Activity'), h('b', null, p.name)), icon('down')), pickList,
    p.levels && h('div', null, h('h3', null, wet ? 'Hazards and carries' : 'Hardest terrain allowed'), segmented(wet ? 'Hazards and carries' : 'Hardest terrain allowed', p.levels.map((l, i) => [i + 1, l] as [number, string]), S.plan.opts.difficulty, (v) => set({ opts: { ...S.plan.opts, difficulty: v as 1 } })), wet && h('p', { class: 'muted' }, ['Goes around every mapped hazard on a mapped trail, and stays within 300 m of shore.', 'Also lets you find your own way around a hazard with no trail, and crosses up to 600 m from shore.', 'Also paddles down rapids, whatever their grade, and crosses up to 1.3 km from shore. Never runs falls, dams or weirs.'][S.plan.opts.difficulty - 1])),
    (S.drawing || n > 0) && segmented('Next segment', [['net', wet ? 'Follow the water' : 'Follow trails'], ['line', 'Straight line']], S.straight ? 'line' : 'net', (v) => { S.straight = v === 'line'; render(); }),
    !n && !S.drawing && h('p', { class: 'muted' }, wet ? 'Tap Plan a route, then tap a lake or river. Paddling routes cover lakes and rivers in BC and Alberta, and work with no signal. They do not cover the ocean.' : 'Tap Plan a route, then tap the map. Anywhere in BC and Alberta works while you are online. Save an area or a whole region in the Offline tab to plan routes with no signal.'),
    n > 1 && h('div', null, toggle('Loop back to start', 'Prefers a different way home', S.plan.loop, (v) => set({ loop: v })),
      (p.kind === 'motor' || p.kind === 'bike' || p.kind === 'foot') && toggle('Avoid highways', null, S.plan.opts.avoidHighways, (v) => set({ opts: { ...S.plan.opts, avoidHighways: v } })), !wet && toggle('Avoid ferries', null, S.plan.opts.avoidFerries, (v) => set({ opts: { ...S.plan.opts, avoidFerries: v } }))),
    r && tripSection(r),
    r && h('details', { class: 'card' }, h('summary', null, `Directions (${r.cues.length})`), h('ol', { class: 'cues' }, r.cues.slice(0, 200).map((c) => h('li', null, h('button', { type: 'button', onclick: () => { setSize('peek'); fly(c.at, 15); } }, h('span', null, c.text), h('small', null, km(c.dist))))))),
    r && h('p', { class: 'muted' }, wet ? "For planning only. The app can't see logjams, unmapped rapids, today's water level or wind. Rivers are assumed to flow the way they are drawn. Carry times are for one trip across." : 'Based on OpenStreetMap, with official trails where it has none. Mapped access and difficulty can be wrong or out of date, so follow signs and closures.'),
    updateCard(!!gps.rec || !!S.dl), !n && !S.drawing && installHint(() => { openTab('offline'); render(); }),
  ];
}

// ---------- trips ----------
const DAY_COLORS = ['#d0156b', '#1d4ed8', '#c2410c', '#7e22ce', '#0e7490'], dayColor = (i: number) => DAY_COLORS[i % DAY_COLORS.length];
const kindNow = () => profileById(S.plan.profile).kind, trip = (): TripPrefs => S.plan.trip ?? tripDefaults(kindNow());
const tripDays = (r: RouteResult): Day[] => (trip().on ? daysOfRoute(r, S.routed) : []);
/** Whether point i is an overnight stop that splits the trip. */
const sleeps = (i: number) => trip().on && !!S.plan.points[i]?.night && i > 0 && (S.plan.loop || i < S.plan.points.length - 1);
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
function setTrip(o: Partial<TripPrefs>) { S.plan.trip = { ...trip(), ...o }; S.tripNote = ''; kvSet('plan', S.plan); drawPoints(); drawRoute(); render(); loadTripTides(); }
const limitText = (t: TripPrefs) => `${t.max} ${t.by === 'km' ? 'km' : t.max === 1 ? 'hour' : 'hours'}`;
/** Where a night can be: tents and huts on foot, somewhere to park for vehicles. */
const CAMP_KINDS: Record<string, string[]> = { foot: ['camp', 'hut'], snow: ['camp', 'hut'], horse: ['camp', 'hut'], bike: ['camp', 'hut', 'rv'], motor: ['camp', 'rv'] };
const allPlaces = async () => local.get('poi') ?? await loadPlaces();

async function suggestCamps() {
  if (S.finding) return; const t = trip(), id = seq, kind = kindNow(); S.finding = true; S.tripNote = ''; render(); let note = '', next: RoutePoint[] | null = null;
  try {
    // start again from the stops you chose yourself
    const points = S.plan.points.filter((p) => !p.auto), same = points.length === S.plan.points.length;
    const r = same ? S.results[S.sel] : (await call('route', { points, profile: S.plan.profile, opts: S.plan.opts, loop: S.plan.loop }))[0];
    const cum = runningDistance(r.coords), used = (i: number) => (t.by === 'km' ? cum[i] / 1000 : r.clock[i] / 3600), reach = kind === 'motor' ? 2500 : 1000;
    const spots = [...(await allPlaces()).filter((f) => CAMP_KINDS[kind].includes(f.properties!.kind) && !/^(private|no)$/.test(f.properties!.access ?? '')).map((f) => ({ at: (f.geometry as GeoJSON.Point).coordinates as LngLat, name: (f.properties!.name || `Unnamed ${POI_KINDS[f.properties!.kind].name.toLowerCase()}`) as string })),
      ...S.saved.filter((s) => s.kind === 'waypoint' && (s.type === 'camp' || s.type === 'cabin')).map((s) => ({ at: s.coords[0].slice(0, 2) as LngLat, name: s.name }))];
    const camps: Camp[] = spots.flatMap((s) => passes(r.coords, cum, s.at, reach).map((p) => ({ ...s, ...p })));
    const ends = [0, ...nightsOf(points, r.stops).map((n) => n.at), r.coords.length - 1], picks = ends.slice(1).flatMap((e, k) => pickCamps(used, ends[k], e, camps, t.max, reach));
    const cuts = [...new Set([...ends, ...picks.map((p) => p.i)])].sort((a, b) => a - b), long = cuts.slice(1).filter((c, k) => used(c) - used(cuts[k]) > t.max * 1.005).length;
    note = long ? `No mapped camps are close enough to keep ${long === 1 ? '1 day' : `${long} days`} within ${limitText(t)}. Add your own stop, or raise the limit.` : picks.length ? '' : `Every day is already within ${limitText(t)}, so no more stops are needed.`;
    if (picks.length || !same) next = insertNights(points, r.stops, picks, true);
  } catch (e) { note = (e as Error).message; }
  S.finding = false; if (id !== seq) return render(); // the route changed meanwhile
  if (next) { S.plan.points = next; await replan(); } S.tripNote = note; render();
}
/** Puts an overnight stop where the route passes closest, or turns a point that is already there into one. */
async function campHere(at: LngLat, name?: string) {
  const r = S.results[S.sel], pts = S.plan.points, here = pts.findIndex((p, i) => i > 0 && (S.plan.loop || i < pts.length - 1) && dist(p.at, at) < 30);
  S.plan.trip = { ...trip(), on: true }; openTab('plan');
  if (here > 0) S.plan.points = pts.map((p, i) => (i === here ? { ...p, night: true, auto: undefined, name: p.name ?? name } : p));
  else {
    let i = 0, best = Infinity; r?.coords.forEach((c, k) => { const d = dist(c, at); if (d < best) { best = d; i = k; } });
    S.plan.points = insertNights(pts, r?.stops ?? pts.map((_, k) => k), [{ at, i: r ? i : pts.length - 2, off: best, name: name ?? '' }]);
  }
  await replan(); toast(S.results.length ? 'Overnight stop added.' : 'Overnight stop added, but there is no route through it.');
}
function pointMenu(i: number) {
  const p = S.plan.points[i], can = i > 0 && (S.plan.loop || i < S.plan.points.length - 1), on = sleeps(i);
  pop(p.at, h('h3', null, p.name || (i ? `Point ${i + 1}` : 'Start')), !can && i > 0 && h('p', { class: 'muted' }, 'To stay here overnight, add another point after it.'),
    h('div', { class: 'row' }, can && btn(on ? "Don't stay overnight" : 'Stay overnight here', () => { popup?.remove(); S.plan.points = S.plan.points.map((q, j) => (j === i ? { ...q, night: !on, auto: undefined } : q)); S.plan.trip = { ...trip(), on: trip().on || !on }; replan(); }, { icon: 'moon' }),
      btn('Remove point', () => { popup?.remove(); S.plan.points = S.plan.points.filter((_, j) => j !== i); replan(); }, { icon: 'trash' })));
}
function removeNight(i: number) { // a stop that was added as a camp goes; a point you placed stays on the route
  S.plan.points = S.plan.points.flatMap((p, j) => (j !== i ? [p] : p.name !== undefined ? [] : [{ ...p, night: false }])); replan();
}
const NEARBY = ['water', 'toilet', 'cache', 'shelter', 'hut'];
function campAbout(at: number[]): string {
  const near = new Map<string, number>(), add = (k: string, d: number) => near.set(k, Math.min(d, near.get(k) ?? Infinity));
  for (const f of local.get('poi') ?? []) {
    const c = (f.geometry as GeoJSON.Point).coordinates, p = f.properties!; if (Math.abs(c[1] - at[1]) > .01 || Math.abs(c[0] - at[0]) > .02) continue;
    const d = dist(c, at); if (d > 800) continue; if (NEARBY.includes(p.kind)) add(p.kind, d);
    if (p.kind === 'camp' && d < 500) for (const [k, w] of [['toilet', 'toilet'], ['water', 'drinking water'], ['cache', 'food cache']]) if (p.has?.includes(w)) add(k, d);
  }
  const list = NEARBY.filter((k) => near.has(k)).map((k) => `${POI_KINDS[k].name.toLowerCase()} ${km(near.get(k)!)}`);
  return `${list.length ? `Mapped near camp: ${list.join(', ')}.` : ''}${near.has('water') ? '' : ' No water source is mapped within 800 m.'}`.trim();
}
const dayStats = (d: Day) => `${km(d.distance)} · ${mtr(d.gain)} climb · ${mtr(d.loss)} descent · ${dur(d.time)}`;
const dayBox = (d: Day, i: number, start: string | undefined, ...kids: (HTMLElement | null | false | undefined)[]) =>
  h('div', { class: 'day', style: `--c:${dayColor(i)}` }, h('b', null, `Day ${i + 1}${start ? ` · ${dayLabel(addDays(start, i))}` : ''}`), h('span', null, `${d.start} to ${d.end}`), h('small', null, dayStats(d)), kids);
const showDay = (c: number[][], i: number) => btn('Show', () => fit(boundsOf(c)), { 'aria-label': `Show day ${i + 1} on the map` });
function dayCard(r: RouteResult, d: Day, i: number, night?: number): HTMLElement {
  const t = trip(), coords = r.coords.slice(d.from, d.to + 1), tide = t.tides ? S.tides?.days[i] : null;
  return dayBox(d, i, t.start, overLimit(d, t) && h('p', { class: 'err' }, icon('warn'), `Over your limit of ${limitText(t)} a day`), beachList(r, d, i), night !== undefined && h('small', null, campAbout(r.coords[d.to])), tide && tideBlock(tide),
    h('div', { class: 'row' }, showDay(coords, i), btn('Start', () => startFollow(coords, d.time, dayCues(r.cues, runningDistance(r.coords), d, r.coords[d.to].slice(0, 2) as LngLat), `day ${i + 1}`), { icon: 'locate', 'aria-label': `Start day ${i + 1}` }),
      night !== undefined && btn('Remove stop', () => removeNight(night), { 'aria-label': `Remove the stop at ${d.end}` })));
}
const coastal = (r: RouteResult) => tidalCrossings(r.coords).length > 0 || r.coords.some((c) => c[0] < -122 && c[1] < 56 && c[2] <= 10);
function tripSection(r: RouteResult): HTMLElement {
  const t = trip(), days = tripDays(r), nights = nightsOf(S.routed, r.stops), sea = coastal(r), kind = kindNow(), warnLine = (s: string) => h('p', { class: 'err', role: 'status' }, icon('warn'), s);
  const max = h('input', { type: 'number', min: 1, step: 'any', inputmode: 'decimal', value: String(t.max), 'aria-label': 'Most per day', onchange: () => setTrip({ max: cleanMax(max.value, t.by, t.max) }) }) as HTMLInputElement;
  const start = h('input', { type: 'date', value: t.start ?? '', onchange: () => setTrip({ start: validDate(start.value) ? start.value : undefined }) }) as HTMLInputElement;
  const by = (v: 'km' | 'h') => { if (v !== t.by) setTrip({ by: v, max: v === 'h' ? (kind === 'motor' ? 5 : 6) : kind === 'motor' ? 200 : kind === 'bike' ? 50 : 15 }); };
  return h('div', { class: 'trip' }, toggle('Multi-day trip', 'Splits the route at overnight stops', t.on, (v) => setTrip({ on: v })),
    t.on && h('div', { class: 'card', 'aria-busy': String(S.busy) },
      h('div', { class: 'field' }, 'Most per day', h('div', { class: 'row' }, max, segmented('Limit each day by', [['km', 'Kilometres'], ['h', 'Hours moving']], t.by, by))),
      h('label', { class: 'field' }, 'First day', start),
      h('button', { type: 'button', class: 'pri', disabled: S.finding || S.busy, onclick: suggestCamps }, icon('moon'), S.finding ? 'Looking for camps…' : 'Suggest camps'),
      S.tripNote && warnLine(S.tripNote),
      h('p', { class: 'muted' }, `${days.length > 1 ? `${days.length} days.` : 'No overnight stops yet.'} To pick your own stop, tap a campsite or route point and choose Stay overnight here.`),
      sea && toggle('Tide tables', 'High and low tides for days that reach the coast. Kept for offline use.', !!t.tides, (v) => setTrip({ tides: v })),
      t.tides && sea && (!t.start ? warnLine('Set the first day to see tides.') : S.tides?.busy ? h('p', { class: 'muted', role: 'status' }, 'Getting tides…') : S.tides?.err ? warnLine(S.tides.err) : S.tides && !S.tides.days.some(Boolean) && !S.tides.beaches?.some((b) => b.length) ? h('p', { class: 'muted' }, `No tide station within ${TIDE_REACH / 1000} km of this route.`) : null),
      (days.length > 1 || tidalCrossings(r.coords).length > 0 || (sea && t.tides && t.start)) && h('div', { class: 'days' }, days.map((d, i) => dayCard(r, d, i, nights[i]?.p))),
      t.tides && t.start && (S.tides?.days.some(Boolean) || S.tides?.beaches?.some((b) => b.length)) && tideNotice(),
      days.length > 1 && h('p', { class: 'muted' }, 'Camps come from OpenStreetMap, so some are missing or closed. Check permits, bookings and fees yourself. Times are moving time only.')));
}
const savedTrip = (r: RouteResult): Pick<Saved, 'trip'> => { const days = tripDays(r); return days.length > 1 ? { trip: { start: trip().start, nights: nightsOf(S.routed, r.stops).map(({ at, name }) => ({ at, name })), times: days.map((d) => d.time) } } : {}; };
function savedDays(s: Saved): HTMLElement | null {
  const days = daysOfSaved(s), start = s.trip?.start;
  if (days.length < 2) return s.kind === 'route' ? savedBeaches(s, { from: 0, to: s.coords.length - 1, start: '', end: '', distance: s.stats?.distance ?? 0, time: s.stats?.time ?? 0, gain: 0, loss: 0 }, start) : null;
  return h('details', null, h('summary', null, `${days.length} days${start ? ` from ${dayLabel(start)}` : ''}`), h('div', { class: 'days' }, days.map((d, i) => {
    const c = s.coords.slice(d.from, d.to + 1); return dayBox(d, i, start, savedBeaches(s, d, start && addDays(start, i)), h('div', { class: 'row' }, showDay(c, i), btn('Follow', () => startFollow(c, d.time, [], `${s.name}, day ${i + 1}`), { icon: 'locate', 'aria-label': `Follow day ${i + 1}` })));
  })));
}

// ---------- tides ----------
const monthName = (m: string) => new Date(`${m}-01T00:00Z`).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthSpan = (m: string[]) => (m.length > 2 ? `${m.length} months, ${monthName(m[0])} to ${monthName(m[m.length - 1])}` : m.map(monthName).join(', '));
const tideRow = (list: Tide[]) => h('ul', { class: 'tides' }, list.map((x) => h('li', null, h('small', null, x.high ? 'High' : 'Low'), h('b', null, localTime(x.t)), h('span', null, `${x.h.toFixed(1)} m`))));
const tideBlock = (x: NonNullable<DayTides>) => h('div', null, h('small', null, `Tides at ${x.name}, ${km(x.away)} away`), x.err ? h('p', { class: 'err' }, icon('warn'), x.err) : tideRow(x.list));
// the wording of the second paragraph is required by the licence
const tideNotice = () => h('details', null, h('summary', null, 'About these tides'),
  h('p', { class: 'muted' }, 'Predicted highs and lows in BC time (UTC−7, no clock changes). Heights are above chart datum. Wind, swell and low pressure can push water well above the prediction, and your beach can differ from the station, so leave a wide margin.'),
  h('p', { class: 'muted' }, 'This product is not to be used for navigation. This product was made by or for the User of this app and contains intellectual property (Data) of the Canadian Hydrographic Service of the Department of Fisheries and Oceans. The copyrights in the Data are and remain the property of His Majesty the King in Right of Canada and shall not be sold, licensed, leased, assigned or given to a third party. The incorporation of the Data in this product does not constitute an endorsement or an approval of this product by the Canadian Hydrographic Service, the Department of Fisheries and Oceans or His Majesty the King in Right of Canada.'),
  h('p', { class: 'muted' }, 'Getting tides means accepting their ', ext(TIDE_LICENCE, 'licence'), ', which is for non-commercial use.'));
async function tidesChanged() {
  const list = await savedTides(), names = list.length ? new Map((await tideStations().catch(() => [])).map((s) => [s.id, s.name])) : new Map<string, string>();
  S.tideSaved = list.map((s) => ({ ...s, name: names.get(s.id) ?? 'Tide station' })); if (S.tab === 'offline' && S.open && !S.dl) render();
}
/** Beach sections on a day, with when each can be crossed. `clock` gives walking seconds at a position in coords. */
async function beachTimes(coords: number[][], d: Day, day: string, clock: (i: number) => number): Promise<Beach[]> {
  return Promise.all(beachesOn(coords, d).map(async (c): Promise<Beach> => {
    const from = Math.max(c.from, d.from), b: Beach = { c, after: clock(from) - clock(d.from), cross: clock(Math.min(c.to, d.to)) - clock(from) }, at = coords[from].slice(0, 2) as LngLat;
    try {
      const s = c.s.station ?? nearStations(await tideStations(), at, 1)[0], list = await tides(s.id, addDays(day, -1), addDays(day, 1));
      return c.s.limit ? { ...b, times: passTimes(list, c.s.limit, day, at, b.cross) } : { ...b, lows: list.filter((x) => !x.high && localDay(x.t) === day).map((x) => x.t) };
    } catch (e) { return { ...b, err: tideErr(e) }; }
  }));
}
const beachesOn = (coords: number[][], d: Day) => crossingsOn(coords, d.from, d.to);
const span = (l: [number, number][]) => l.map(([a, b]) => `${localTime(a)} to ${localTime(b)}`).join(', ');
function beachBox({ s }: Crossing, b?: Beach): HTMLElement {
  const long = b && b.cross > 600, fits = b?.times?.length;
  return h('div', { class: 'beach' }, h('b', null, icon('warn'), s.name),
    h('span', null, s.limit ? `Passable below ${s.limit} m at ${s.station!.name}.` : 'Can be cut off or difficult at high tide. No height limit is published.'),
    b?.err ? h('p', { class: 'err' }, icon('warn'), b.err) : b?.times ? (fits ? h('p', { class: 'ok' }, h('small', null, 'Low enough in daylight'), h('strong', null, span(b.times))) : h('p', { class: 'err' }, icon('warn'), 'The tide is not low enough for long enough in daylight on this day.'))
      : b?.lows?.length ? h('p', { class: 'ok' }, h('small', null, 'Low tides'), h('strong', null, b.lows.map(localTime).join(', '))) : null,
    b && !b.err && h('small', null, `${b.after < 300 ? 'At the start of the day.' : `About ${dur(b.after)} of walking into the day.`}${long ? ` Takes about ${dur(b.cross)} to cross${fits ? `, so start by ${b.times!.map(([, e]) => localTime(e - b.cross * 1000)).join(' or ')}` : ''}.` : ''}`),
    s.note && h('small', null, s.note), h('small', null, 'Source: ', ext(s.url, s.source), s.official ? '.' : '. Not an official figure.'));
}
function beachList(r: RouteResult, d: Day, i: number): HTMLElement | null {
  const on = beachesOn(r.coords, d), t = trip(), known = t.tides && t.start ? S.tides?.beaches?.[i] : undefined; if (!on.length) return null;
  return h('div', { class: 'beaches' }, on.map((c, k) => beachBox(c, known?.[k]?.c.s === c.s ? known[k] : undefined)),
    !t.start ? h('small', null, 'Set the first day to see when you can cross.') : !t.tides ? btn('Show when you can cross', () => setTrip({ tides: true })) : known?.some((b) => b.times) ? h('small', null, `Times allow ${MARGIN} m extra for estimating between high and low. They assume calm seas: swell, wind and storms raise the water, so go near low tide and turn back if waves reach the route.`) : null);
}
/** Beach sections for one day of a saved trip, filled in once the tides have been read. */
function savedBeaches(s: Saved, d: Day, day?: string): HTMLElement | null {
  const on = beachesOn(s.coords, d); if (!on.length) return null; const box = h('div', { class: 'beaches' }, on.map((c) => beachBox(c)));
  const cum = runningDistance(s.coords), clock = (i: number) => ((cum[i] - cum[d.from]) / (d.distance || 1)) * d.time; // a saved trip keeps only each day's total
  if (day && tideOk()) beachTimes(s.coords, d, day, clock).then((l) => box.replaceChildren(...l.map((b) => beachBox(b.c, b)), h('small', null, 'Times assume calm seas. Go near low tide and turn back if waves reach the route.')));
  return box;
}
/** Tides are only fetched once they have been turned on, or looked up, somewhere in the app. */
const tideOk = () => !!trip().tides || S.tideSaved.length > 0;
let tideSeq = 0;
async function loadTripTides() {
  const id = ++tideSeq, t = trip(), r = S.results[S.sel]; if (!t.on || !t.tides || !t.start || !r || !coastal(r)) { S.tides = null; return; }
  S.tides = { days: [], busy: true }; render();
  try {
    const list = await tideStations(), days = await Promise.all(tripDays(r).map(async (d, i): Promise<DayTides> => {
      const s = coastStation(list, r.coords.slice(d.from, d.to + 1)), on = addDays(t.start!, i); if (!s) return null;
      try { return { name: s.name, away: s.away, list: await tides(s.id, on, on) }; } catch (e) { return { name: s.name, away: s.away, list: [], err: tideErr(e) }; }
    }));
    const beaches = await Promise.all(tripDays(r).map((d, i) => beachTimes(r.coords, d, addDays(t.start!, i), (k) => r.clock[k])));
    if (id !== tideSeq) return; S.tides = { days, beaches };
  } catch (e) { if (id !== tideSeq) return; S.tides = { days: [], err: tideErr(e) }; }
  render(); tidesChanged();
}
const tideErr = (e: unknown) => (e instanceof TypeError || (e as Error).name === 'TimeoutError' ? "The tide service can't be reached. Check your connection." : (e as Error).message);
/** A week of tides at the stations near a spot, or at one saved station. */
async function tideDialog(at: LngLat | null, saved?: { id: string; from: string }) {
  const body = h('div', { role: 'status' }, h('p', { class: 'muted' }, 'Getting tides…')), pick = h('select', null) as HTMLSelectElement, first = trip().start;
  const from = h('input', { type: 'date', value: saved?.from ?? (validDate(first) ? first : today()) }) as HTMLInputElement, where = h('label', { class: 'field' }, 'Tide station', pick), when = h('label', { class: 'field' }, 'Week starting', from);
  const d = h('dialog', { class: 'wide' }, h('form', { method: 'dialog' }, h('h2', null, 'Tides'), where, when, body, tideNotice(), h('div', { class: 'row end' }, h('button', { class: 'pri' }, 'Done')))) as HTMLDialogElement;
  d.addEventListener('close', () => { d.remove(); tidesChanged(); }); document.body.append(d); d.showModal();
  const fail = (e: unknown) => body.replaceChildren(h('p', { class: 'err' }, icon('warn'), tideErr(e))); let n = 0;
  const load = async () => {
    const id = ++n, a = from.value; if (!validDate(a)) return body.replaceChildren(h('p', { class: 'muted' }, 'Choose a date.')); body.replaceChildren(h('p', { class: 'muted' }, 'Getting tides…'));
    try {
      const list = await tides(pick.value, a, addDays(a, 6)); if (id !== n) return;
      body.replaceChildren(...Array.from({ length: 7 }, (_, i) => { const day = addDays(a, i); return h('div', { class: 'day' }, h('b', null, dayLabel(day)), tideRow(list.filter((x) => localDay(x.t) === day))); }), h('p', { class: 'muted' }, 'Saved on this device for offline use.'));
    } catch (e) { if (id === n) fail(e); }
  };
  try {
    const all = await tideStations(), list = saved ? all.filter((s) => s.id === saved.id).map((s) => ({ ...s, away: NaN })) : nearStations(all, at!).filter((s) => s.away <= TIDE_REACH);
    if (!list.length) { where.hidden = when.hidden = true; return body.replaceChildren(h('p', null, `There is no tide station within ${TIDE_REACH / 1000} km of here.`)); }
    pick.append(...list.map((s) => h('option', { value: s.id }, Number.isFinite(s.away) ? `${s.name}, ${km(s.away)} away` : s.name))); pick.value = list[0].id; pick.onchange = from.onchange = load; load();
  } catch (e) { fail(e); }
}

// ---------- rules ----------
let rulesSeq = 0; let rulesPin: ml.Marker | undefined;
function drawRulesPin() { rulesPin?.remove(); rulesPin = undefined; if (S.tab === 'rules' && S.open && S.rulesAt) rulesPin = new ml.Marker({ color: '#12342b' }).setLngLat(S.rulesAt).addTo(map); }
async function checkRules(at: LngLat = S.rulesAt ?? gps.fix?.at ?? visibleCentre()) {
  const id = ++rulesSeq, topic = S.topic; S.rulesAt = at; S.rules = null; S.limits = null; render();
  const z = await whereIs(at); if (id !== rulesSeq) return;
  loadLimits(topic, z, (l) => { if (id === rulesSeq) { S.limits = l; if (S.tab === 'rules') render(); } });
  await zonesAt(at, TOPICS.find((t) => t.id === topic)!.layers, (r) => { if (id === rulesSeq) { S.rules = { at, topic, z, ...r }; if (S.tab === 'rules') render(); } });
}
function openRules(at: LngLat) { openTab('rules'); checkRules(at); }
const visibleCentre = (): LngLat => { const wide = innerWidth >= 800, m = mapEl.getBoundingClientRect(), p = map.unproject(wide ? [(m.width + 420) / 2, m.height / 2] : [m.width / 2, (m.height - covered() + 60) / 2]); return [p.lng, p.lat]; };
const ext = (url: string, text: string) => h('a', { href: url, target: '_blank', rel: 'noopener' }, text);
function docRow(d: Doc) {
  const book = S.books.get(d.id), pdf = /\.pdf$/.test(d.url), old = d.until && Date.parse(`${d.until}T23:59`) < Date.now();
  const file = h('input', { type: 'file', accept: '.pdf,application/pdf', hidden: true, onchange: async (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return; try { await keepBook(d, f); S.books = await loadBooks(); toast('Saved. It opens with no signal.'); render(); } catch (err) { toast((err as Error).message); } } });
  return h('li', null, ext(d.url, d.title), d.about && h('small', null, d.about), old && h('p', { class: 'err' }, icon('warn'), 'This edition has expired. Look for the new one.'),
    book ? h('div', { class: 'row' }, btn('Open offline copy', async () => { if (native) { native.openFile(`${d.id}.pdf`, 'application/pdf', await base64(book.file)); return; } const u = URL.createObjectURL(book.file); window.open(u, '_blank'); setTimeout(() => URL.revokeObjectURL(u), 60000); }), iconBtn(`Delete offline copy of ${d.title}`, 'trash', async () => { if (await ask(`Delete the offline copy of ${d.title}?`, 'Delete')) { await dropBook(d.id); S.books = await loadBooks(); render(); } }), h('small', null, `Added ${new Date(book.saved).toLocaleDateString()}`))
      : pdf && h('div', { class: 'row' }, file, btn('Add downloaded PDF', () => file.click(), { icon: 'offline' })));
}
// Seasons and limits. Every list carries its date and a link, and says so when a copy is old.
interface Limits { hunt?: { unit: number; /** set in BC */ mu?: string; file: SeasonFile }; salt?: SaltArea; park?: ParkRules; fresh?: { key: string; region: FreshRegion }; ab?: AbFish; /** why there is nothing to show */ missing?: 'seasons' | 'salt' | 'fish' }
async function loadLimits(topic: string, z: Where, show: (l: Limits) => void) {
  if (topic === 'tidal' && z.tidal) return loadSalt(z.tidal, (salt) => show({ salt })).then((salt) => show(salt ? { salt } : { missing: 'salt' }), () => show({ missing: 'salt' }));
  if (topic === 'fish') {
    const none = () => show({ missing: 'fish' }), key = freshKey(z.region, z.mu);
    if (z.park && PARKS[z.park]) return show({ park: PARKS[z.park] });
    if (key) return loadFresh(key, (region) => show({ fresh: { key, region } })).then((region) => (region ? show({ fresh: { key, region } }) : none()), none);
    if (z.fmz) return loadAbFish().then((ab) => show({ ab }), none);
  }
  if (topic !== 'hunt') return;
  const unit = z.wmu ? +z.wmu : z.mu ? muNumber(z.mu) : 0;
  if (unit) await loadSeasons(z.wmu ? 'ab' : 'bc').then((file) => show({ hunt: { unit, mu: z.wmu ? undefined : z.mu, file } }), () => show({ missing: 'seasons' }));
}
const niceDay = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const fold = (title: string, key: string, kids: () => (HTMLElement | false)[]) => { const d = h('details', { ontoggle: () => { const o = (d as HTMLDetailsElement).open; o ? openFolds.add(key) : openFolds.delete(key); if (o && !d.querySelector('.in')) d.append(h('div', { class: 'in' }, kids())); } }, h('summary', null, title)); if (openFolds.has(key)) { (d as HTMLDetailsElement).open = true; d.append(h('div', { class: 'in' }, kids())); } return d; };
const openFolds = new Set<string>();
const KIND: Record<string, string> = { archery: 'Archery only', bow: 'Bow only', youth: 'Under 18 only', 'youth bow': 'Under 18 only, with a bow' };
function seasonRow(e: Season) {
  const tags = [KIND[e.k], e.draw && 'Draw or special licence only'].filter(Boolean).join('. ');
  return h('li', { class: e.open ? 'on' : e.dayOff ? 'off' : '' }, h('b', null, e.s), e.t && h('span', null, e.t), h('span', null, e.dates.map(rangeText).join(', ')), e.day && h('span', null, `Daily limit ${e.day}${e.pos ? `, possession ${e.pos.replace(/^No/, 'no')}` : ''}`), e.lim && h('span', null, e.lim),
    tags && h('span', { class: 'tag' }, tags), e.notes.map((n) => h('small', null, n)), e.differ && h('p', { class: 'err' }, icon('warn'), h('span', null, 'The law and the printed guide give different dates. Use only the days both agree on, or ask Alberta before you go.')));
}
function huntCard({ unit, mu, file }: NonNullable<Limits['hunt']>) {
  const all = seasonsFor(file, unit), open = all.filter((e) => e.open), off = all.filter((e) => e.dayOff && !e.open), later = all.filter((e) => !e.open && !e.dayOff && e.opens !== undefined), past = all.filter((e) => !e.open && !e.dayOff && e.opens === undefined), old = expired(file);
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }), list = (l: Season[]) => h('ul', { class: 'seasons' }, l.map(seasonRow));
  const changed = (file.changed ?? []).filter((c) => c.u.includes(unit)).map((c) => c.s.replace(/^[A-Z](?=[a-z-]+ )(?!anada|olumbian)/, (x) => x.toLowerCase()).replace(/^[A-Z](?=[a-z]+$)/, (x) => x.toLowerCase())), name = mu ? `MU ${mu}` : `WMU ${unit}`;
  const src = mu ? h('p', { class: 'muted' }, 'From ', ext('https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/190_84_00_multi', file.law), `, copy current to ${file.current}. Checked ${niceDay(file.checked)} against the 2026 to 2028 rulebook. These materials contain information that has been derived from information originally made available by the Province of British Columbia at: http://www.bclaws.gov.bc.ca and this information is being used in accordance with the King's Printer Licence – British Columbia available at: `, ext('https://www.bclaws.gov.bc.ca/standards/Licence.html', 'https://www.bclaws.gov.bc.ca/standards/Licence.html'), '. They have not, however, been produced in affiliation with, or with the endorsement of, the Province of British Columbia and THESE MATERIALS ARE NOT AN OFFICIAL VERSION.')
    : h('p', { class: 'muted' }, 'From ', ext('https://kings-printer.alberta.ca/1266.cfm?page=1997_143.cfm&leg_type=Regs&isbncln=9780779854899', file.law), `, current to ${file.current}. Checked ${niceDay(file.checked)}. © Alberta King's Printer, 2026. Unofficial copy: the official version has the final say.`);
  return h('div', { class: 'card' }, h('h3', null, `${old ? 'Seasons' : 'Open today'} in ${name}`),
    old ? h('p', { class: 'err' }, icon('warn'), h('span', null, `These dates ran out on ${niceDay(file.until)}. Update the app, or use the official rules below.`))
      : !all.length ? h('p', null, 'No seasons are listed for this unit. Check the official rules below.')
      : open.length ? [h('p', { class: 'muted' }, today), list(open)] : h('p', null, `Nothing listed is open today, ${today}.`),
    changed.length > 0 && h('p', { class: 'err' }, icon('warn'), h('span', null, `Not listed here, so look them up in the rulebook below: ${changed.join(', ')}. The rulebook in force has different dates from the copy of the law this list comes from.`)),
    off.length > 0 && h('p', { class: 'muted' }, 'In season, but closed on this day of the week'), off.length > 0 && list(off),
    later.length > 0 && fold(`Opens later (${later.length})`, 'later', () => [list(later)]), past.length > 0 && fold(`${old ? 'Last known seasons' : 'Over for this year'} (${past.length})`, 'past', () => [list(past)]),
    h('p', { class: 'muted' }, mu ? 'Limited entry (draw) hunts are not listed. Deer and turkey have shared limits, so check the rulebook for how many you can take. Local closures and no-shooting areas can apply inside an open unit.' : 'Your licence and tags set how many big game animals you can take. Pronghorn, bison and non-trophy sheep use their own areas, and wolves, coyotes and furbearers have separate rules, so none of those are listed here.'), src);
}
const limitName = (l: SaltLimit) => l.type.replace(/ Pieces$| \(g\/w\)$/, '').toLowerCase().replace(/^./, (c) => c.toUpperCase());
const limitLine = (l: SaltLimit) => h('li', null, h('b', null, l.type === 'Reminder' ? l.s : `${l.s}: ${limitName(l).toLowerCase()}`), h('span', null, l.text), h('small', null, l.a));
function saltRow({ rule: r, closures, limits }: SaltLine, shut = false) {
  return h('li', { class: closures.length || shut ? 'off' : r.status === 'Open' ? 'on' : '' }, h('b', null, r.s), !shut && h('span', null, `Daily limit ${r.limit.replace(/ \* ?/, '. ').replace(/ • /g, '; ').replace(/:;/, ':')}${r.size ? `. Minimum size ${r.size}` : ''}`), !shut && r.gear && h('small', null, r.gear), h('small', null, `Area ${r.a.replace(/,(?=\d)/g, ', ')}`),
    !shut && closures.map((c) => h('p', { class: 'err' }, icon('warn'), h('span', null, `Closed, ${c.a}: ${c.text}`))), !shut && limits.map((l) => h('small', null, `${l.type === 'Reminder' ? '' : `${limitName(l)}: `}${l.text.replace(/ ?\* ?/, '. ').replace(/ • /g, '; ').replace(/:;/, ':')}`)));
}
function saltCard(a: SaltArea, z: Where) {
  const days = Math.floor((Date.now() - +new Date(`${a.fetched}T00:00`)) / 864e5), beach = a.beaches.find((b) => b.sub === z.sub), place = z.sub ?? z.tidal, list = (l: SaltLine[], shut = false) => h('ul', { class: 'seasons' }, l.map((x) => saltRow(x, shut))), lines = (l: SaltLimit[]) => h('ul', { class: 'seasons' }, l.map(limitLine));
  return h('div', { class: 'card' }, h('h3', null, `Limits and openings in area ${place}`), h('p', { class: days > 7 ? 'err' : 'muted' }, days > 7 && icon('warn'), h('span', null, `Checked ${niceDay(a.fetched)}${days > 7 ? '. That is more than a week ago, and openings change often. Connect to get the current ones' : ''}.`)),
    a.groups.map((g) => { const v = saltView(g, z.tidal!, z.sub), k = `salt-${g.name}`, shell = g.name.startsWith('Clams');
      return fold(shell ? g.name : `${g.name}: ${v.open.length} open`, k, () => [
        h('small', null, `Updated by Fisheries and Oceans ${niceDay(g.updated)}`),
        shell && h('p', { class: beach && !/^Closed/.test(beach.open) && !beach.closed.length ? '' : 'err' }, icon('warn'), h('span', null, beach ? `${/^Closed/.test(beach.open) ? `${place} is closed to all bivalves (clams, oysters, mussels, scallops) because of toxins.` : `Only these are safe to harvest for toxins in ${place}: ${beach.open || 'none listed'}.`}${beach.closed.length ? ` Contaminated and closed: ${beach.closed.join('; ')}.` : ''} This can change any day, so check the closure map before you dig.` : 'No safety status is listed for this spot. Treat it as closed until you have checked the closure map.')),
        v.open.length > 0 && list(v.open), v.plain.length > 0 && list(v.plain), v.release.length > 0 && h('h4', null, 'Release only'), v.release.length > 0 && list(v.release, true), v.closed.length > 0 && h('h4', null, 'Closed'), v.closed.length > 0 && h('p', null, v.closed.map((x) => x.rule.s).join(', ')),
        v.places.length > 0 && h('h4', null, 'Closed spots in this area'), v.places.length > 0 && lines(v.places), v.shared.length > 0 && h('h4', null, 'Rules for everyone'), v.shared.length > 0 && lines(v.shared)]); }),
    h('p', { class: 'muted' }, 'A copy of ', ext(dfoArea(z.tidal!), `${a.title}: recreational fishing limits, openings and closures`), ', Fisheries and Oceans Canada. Not made or endorsed by the department. The official page has the final say.'));
}
const staleNote = (iso: string) => { const days = Math.floor((Date.now() - +new Date(`${iso}T00:00`)) / 864e5); return h('p', { class: days > 7 ? 'err' : 'muted' }, days > 7 && icon('warn'), h('span', null, `Checked ${niceDay(iso)}${days > 7 ? '. That is more than a week ago, and openings change often. Connect to get the current ones' : ''}.`)); };
function parkCard(p: ParkRules) {
  const old = p.until && expired({ until: p.until }), md = (new Date().getMonth() + 1) * 100 + new Date().getDate(), on = (r: { d: [number, number][] }) => r.d.some((d) => inSeason(d, md));
  const row = (r: NonNullable<ParkRules['rows']>[number]) => h('li', { class: !old && on(r) ? 'on' : '' }, h('b', null, r.w), h('span', null, r.d.map(rangeText).join(', '))), open = old ? [] : (p.rows ?? []).filter(on), shut = (p.rows ?? []).filter((r) => !open.includes(r));
  return h('div', { class: 'card' }, h('h3', null, `Fishing in ${p.name} National Park`), old && h('p', { class: 'err' }, icon('warn'), h('span', null, `These rules ran out on ${niceDay(p.until!)}. Check the park's page for the new ones.`)),
    p.shut ? h('p', { class: 'err' }, icon('warn'), h('span', null, p.shut)) : !p.rows ? h('p', null, "National park rules apply here, not provincial ones. This park's rules aren't in the app, so ask the park before you fish.")
      : [!old && h('h4', null, 'In season today'), !old && (open.length ? h('ul', { class: 'seasons' }, open.map(row)) : h('p', null, 'Nothing is in season today.')), shut.length > 0 && fold(old ? 'Last known seasons' : `Closed today (${shut.length})`, 'park-shut', () => [h('ul', { class: 'seasons' }, shut.map(row))]),
        h('h4', null, 'Daily limits'), h('ul', null, p.limits!.map((x) => h('li', null, x))), h('p', { class: 'err' }, icon('warn'), h('span', null, `Closed all year: ${p.closed}.`)), ...(p.notes ?? []).map((x) => h('p', null, x))].flat(),
    h('p', { class: 'muted' }, 'You need a national park fishing permit. Provincial licences are not valid here. Parks also close waters at short notice.'),
    h('p', { class: 'muted' }, p.page ? [p.shut ? 'From ' : 'Shortened from the version of ', ext(p.url, p.page), `, available at Parks Canada${p.updated ? `, updated ${niceDay(p.updated)}` : ''}. Checked ${niceDay(PARKS_CHECKED)}. The park's page has the final say.`] : ext(p.url, 'National Parks of Canada Fishing Regulations')));
}
function freshCard({ key, region: r }: NonNullable<Limits['fresh']>) {
  const wide = (w: string) => /^(A\. )?All\b/i.test(w), now = freshToday(r), broad = now.filter((w) => wide(w.w) && !w.keep.length && w.closed.length), shut = now.filter((w) => !wide(w.w) && !w.keep.length && !w.release.length && !w.unsure.length && w.closed.length), keep = now.filter((w) => w.keep.length), other = now.filter((w) => !w.keep.length && !broad.includes(w) && (w.release.length || w.unsure.length)), line = (x: FreshRow) => [h('span', null, `${x.s}: ${x.l} (${x.d})`), x.a && h('small', null, x.a.replace(/^./, (c) => c.toUpperCase()))];
  const water = (w: FreshWater) => h('li', { class: w.keep.length ? 'on' : '' }, h('b', null, w.w), w.h && h('small', null, w.h), [...w.keep, ...w.release, ...w.rule, ...w.unsure].flatMap(line), w.closed.map((x) => h('p', { class: 'err' }, icon('warn'), h('span', null, `${x.s}: ${x.l} (${x.d})${x.a ? `, ${x.a}` : ''}`))));
  return h('div', { class: 'card' }, h('h3', null, `Salmon in fresh water, ${r.title}`), staleNote(r.fetched), h('p', null, r.rest.replace(' in the table below', ' here')),
    r.rows.some((x) => wide(x.w)) && h('p', { class: 'err' }, icon('warn'), h('span', null, 'Entries for all waters apply only where a river or its watershed has no entry of its own. Check every entry for your river.')),
    r.rows.length > 0 && [h('h4', null, `Salmon you can keep today: ${keep.length || 'none listed'}`), keep.length > 0 && h('ul', { class: 'seasons' }, keep.map(water)),
      broad.length > 0 && h('h4', null, 'Closures over a wide area today'), broad.length > 0 && h('ul', { class: 'seasons' }, broad.map(water)),
      shut.length > 0 && fold(`Closed today (${shut.length})`, 'fresh-shut', () => [h('ul', { class: 'seasons' }, shut.map(water))]),
      other.length > 0 && fold(`Release only, or not decided yet (${other.length})`, 'fresh-rel', () => [h('ul', { class: 'seasons' }, other.map(water))]),
      fold(`Every water and date (${r.rows.length})`, 'fresh-all', () => [h('ul', { class: 'seasons' }, r.rows.map((x, i) => h('li', null, (!i || r.rows[i - 1].w !== x.w || r.rows[i - 1].h !== x.h) && h('b', null, x.w), x.h && r.rows[i - 1]?.h !== x.h && h('small', null, x.h), line(x)))), r.notes.length > 0 && h('ul', null, r.notes.map((n) => h('li', null, n)))]),
      fold('Rules for the whole region', 'fresh-rules', () => [h('ul', null, r.rules.map((x) => h('li', null, x)))])],
    h('p', { class: 'muted' }, 'Other fish, such as trout, bass and kokanee, are only in the rulebook below, which can\'t be copied into apps without permission.'),
    h('p', { class: 'muted' }, 'A copy of ', ext(freshUrl(key), `${r.title}: Recreational salmon fishing limits, openings and closures`), `, Fisheries and Oceans Canada, updated ${niceDay(r.updated)}. Not made or endorsed by the department. The official page has the final say.`));
}
function abFishCard(f: AbFish, z: Where, at: LngLat) {
  const near = watersNear(f, at).slice(0, 12), here = f.waters.filter((w) => w.z === z.fmz).sort((a, b) => a.n.localeCompare(b.n)), old = expired(f);
  const row = (w: AbWater, km?: number) => h('li', null, ext(`${ABGUIDE}#page=${w.p}`, w.n), h('small', null, `${w.z}, guide page ${w.p}${km === undefined ? '' : km < 2 ? ', within 2 km' : `, about ${Math.round(km)} km away`}${w.a ? '' : ', place not known, so never shown as nearby'}`));
  return h('div', { class: 'card' }, h('h3', null, `Waters with their own rules near here`), old && h('p', { class: 'err' }, icon('warn'), h('span', null, `This list is from the ${f.guide} guide, which ran out on ${niceDay(f.until)}.`)),
    near.length ? h('ul', { class: 'docs' }, near.map((x) => row(x.w, x.km))) : h('p', null, 'None within 15 km.'), fold(`All ${here.length} in zone ${z.fmz}`, 'ab-fish', () => [h('ul', { class: 'docs' }, here.map((w) => row(w)))]),
    h('p', null, `Each link opens the page with that water's season and limits. Any water not in the full zone list follows the ${z.fmz} default rules below.`),
    h('p', { class: 'muted' }, `Alberta's seasons and limits are only printed in its ${f.guide} guide, which can't be copied into apps without permission. Locations: Government of Alberta, Open Government Licence - Alberta.`));
}
/** The answer first. Closures, and anything that couldn't be checked, always show here and are never folded away. */
const ALERT = /^(bc_noshoot|bc_noshoot_pins|bc_area|bc_evac|bc_bans|bc_parks|bc_mvp|bc_mvp_roads|ab_fire|ab_ohv|rca|sturgeon)$/, listed = (l: string[], most = 4) => (l.length > most ? `${l.slice(0, most).join(', ')} and ${l.length - most} more` : l.join(', '));
function rulesSummary(topic: string, r: NonNullable<typeof S.rules>): HTMLElement {
  const l = S.limits, out: HTMLElement[] = [], name = (o: { p: any; o: any }) => o.o.info(o.p).title as string;
  const say = (label: string, text: string, kind = '') => { out.push(h('li', { class: kind }, h('small', null, label), h('b', null, text))); };
  if (l?.missing) say('Seasons and limits', "Couldn't be loaded. Use the official rules.", 'bad');
  if (l?.hunt) {
    const { file, unit } = l.hunt, all = seasonsFor(file, unit), open = [...new Set(all.filter((e) => e.open).map((e) => e.s))], more = (file.changed ?? []).filter((c) => c.u.includes(unit)).length;
    if (expired(file)) say('Seasons', `These dates ran out on ${niceDay(file.until)}. Use the official rules.`, 'bad'); else say(`In season today, ${l.hunt.mu ? `MU ${l.hunt.mu}` : `WMU ${unit}`}`, open.length ? listed(open) : 'Nothing listed', open.length ? 'good' : '');
    if (more && !expired(file)) say('Look up in the rulebook', `${more} more ${more === 1 ? 'animal' : 'animals'} not listed here`, 'bad');
  }
  if (l?.salt) {
    const z = r.z, a = l.salt, days = (Date.now() - +new Date(`${a.fetched}T00:00`)) / 864e5, fin = a.groups.filter((g) => !g.name.startsWith('Clams')).map((g) => [g.name, saltView(g, z.tidal!, z.sub).open.length] as const).filter((x) => x[1]), beach = a.beaches.find((b) => b.sub === z.sub);
    say(`Kinds listed as open, area ${z.sub ?? z.tidal}`, fin.length ? fin.map(([n, c]) => `${n} (${c})`).join(', ') : 'None', fin.length ? 'good' : ''); if (days > 8) say('Out of date', `Checked ${niceDay(a.fetched)}. Openings change often.`, 'bad');
    say('Clams, oysters and other shellfish', !beach ? 'No safety status here. Treat as closed.' : /^Closed/.test(beach.open) ? 'Closed because of toxins' : beach.closed.length ? 'Some beaches closed. See the details.' : 'Check the closure map before you dig', 'bad');
  }
  if (l?.park) { const p = l.park, md = (new Date().getMonth() + 1) * 100 + new Date().getDate(), open = (p.rows ?? []).filter((x) => x.d.some((d) => inSeason(d, md))); if (p.shut) say(`${p.name} National Park`, p.shut, 'bad'); else if (!p.rows || (p.until && expired({ until: p.until }))) say(`${p.name} National Park`, 'Ask the park for its current rules', 'bad'); else say(`Fishing today in ${p.name}`, open.length ? listed(open.map((x) => x.w), 3) : 'Nothing in season', open.length ? 'good' : ''); }
  if (l?.fresh) { const f = l.fresh.region, keep = freshToday(f).filter((w) => w.keep.length).length, days = (Date.now() - +new Date(`${f.fetched}T00:00`)) / 864e5; say('Salmon you can keep today', keep ? `On ${keep} listed ${keep === 1 ? 'water' : 'waters'}. Find yours in the details.` : 'None listed', keep ? 'good' : ''); if (days > 8) say('Out of date', `Checked ${niceDay(f.fetched)}. Openings change often.`, 'bad'); say('Trout and other fish', 'Only in the official rules'); }
  if (l?.ab) { const n = watersNear(l.ab, r.at).length; say('Waters nearby with their own rules', n ? `${n} within 15 km. Find yours in the details.` : `None within 15 km. ${r.z.fmz} default rules apply.`); }
  const shut = r.hits.filter((x) => x.p._c === 1 || ALERT.test(x.o.id)), land = r.hits.find((x) => x.o.tiles || x.o.id === 'ab_area'), other = r.hits.filter((x) => /_(grazing|reserves|muni|camp_pass)$/.test(x.o.id));
  for (const x of shut) say(x.o.name, name(x), 'bad');
  if (TRIAL && topic === 'hunt' && r.z.bc) say('BC no-hunting and no-shooting areas', 'Not in this browser trial. Check the BC synopsis.', 'bad');
  if (land) say('Land', name(land)); for (const x of other) say(x.o.name, name(x));
  if (topic === 'camp') { const ids = ['bc_bans', 'ab_fire'], has = (a: { id: string }[]) => a.some((o) => ids.includes(o.id)); if (!r.hits.some((x) => ids.includes(x.o.id))) say('Campfires', has(r.pending) ? 'Checking for bans…' : has(r.unchecked) ? "Bans couldn't be checked" : 'No ban mapped here. Towns and parks can have their own.', has(r.unchecked) ? 'bad' : has(r.pending) ? '' : 'good'); }
  return h('div', { class: 'card' }, h('ul', { class: 'answer' }, out.length ? out : h('li', null, h('b', null, r.pending.length ? 'Checking…' : 'Nothing mapped for this activity here. Other rules can still apply.'))),
    r.pending.length > 0 && h('p', { class: 'muted', role: 'status' }, `Still checking: ${r.pending.map((o) => o.name).join(', ')}`),
    r.unchecked.length > 0 && h('p', { class: 'err' }, icon('warn'), h('span', null, `Couldn't check: ${r.unchecked.map((o) => o.name).join(', ')}. Save or refresh this area while online to use them offline.`)),
    h('small', null, `At ${r.at[1].toFixed(4)}, ${r.at[0].toFixed(4)}`));
}
const limitsPart = (z: Where) => { const l = S.limits; return !l ? false : l.park ? parkCard(l.park) : l.fresh ? freshCard(l.fresh) : l.ab ? abFishCard(l.ab, z, S.rulesAt!) : l.missing === 'fish' ? h('p', { class: 'err' }, icon('warn'), h('span', null, "The fishing limits couldn't be loaded. Use the official rules below.")) : l.salt ? saltCard(l.salt, z) : l.hunt ? huntCard(l.hunt) : h('p', { class: 'err' }, icon('warn'), h('span', null, l.missing === 'salt' ? "This area's limits couldn't be loaded. Connect and try again, or use the official page below." : "The seasons couldn't be loaded. Use the official rules below.")); };
function rulesTab(): Parts {
  const t = TOPICS.find((x) => x.id === S.topic)!, r = S.rules?.topic === t.id ? S.rules : null, shown = t.layers.every((l) => S.layers.overlays.includes(l));
  const showZones = (v: boolean) => { S.layers.overlays = v ? [...new Set([...S.layers.overlays, ...t.layers])] : S.layers.overlays.filter((l) => !t.layers.includes(l)); kvSet('layers', S.layers); applyLayers(map, S.layers); refreshOverlays(); render(); };
  return [
    h('h2', null, 'Rules here'), h('p', { class: 'muted' }, 'Tap the map to check a spot.'),
    h('div', { class: 'acts topics' }, h('fieldset', null, h('legend', null, 'Activity'), TOPICS.map((x) => h('button', { type: 'button', 'aria-pressed': String(x === t), onclick: () => { S.topic = x.id; kvSet('topic', x.id); checkRules(); } }, x.name)))),
    !r ? h('p', { class: 'muted', role: 'status' }, 'Checking this spot…') : rulesSummary(t.id, r),
    r && S.limits && fold(t.id === 'hunt' ? 'Seasons' : 'Limits and openings', 'rules-limits', () => [limitsPart(r.z)]),
    r && fold(`Zones and land here (${r.hits.length})`, 'rules-zones', () => [h('div', { class: 'card' },
      r.hits.length ? h('ul', { class: 'zones' }, r.hits.map(({ o, p, when }) => { const i = o.info(p); return h('li', { class: p._c ? 'shut' : '', style: `--c:${o.id.startsWith('bc_noshoot') ? BANS[p.kind][0] : o.tiles ? OWNERS[p.o]?.[0] ?? o.color : o.id === 'ab_area' && p.GWA_NAME === 'Green Area' ? OWNERS.crown[0] : o.color}` }, h('b', null, i.title), i.rows.map((x) => h('span', null, x)), i.note && h('span', null, i.note), h('small', null, `${o.file || o.tiles ? 'Map data copied' : 'Checked'} ${when ? new Date(when).toLocaleDateString() : 'date unknown'}`), i.link && /^https?:/.test(i.link) && ext(i.link, 'Official page')); }))
        : !r.pending.length && h('p', null, r.unchecked.length ? 'Nothing found in the layers that could be checked.' : 'No mapped zones for this activity here. Other rules can still apply.'))]),
    r && fold(`Official rules (${t.docs(r.z).length})`, 'rules-docs', () => [h('ul', { class: 'docs' }, t.docs(r.z).map(docRow)),
      t.docs(r.z).some((d) => /\.pdf$/.test(d.url)) && h('p', { class: 'muted' }, 'To read a rulebook with no signal, open it, download the PDF, then add it here. The government sites do not let this app download it for you.')]),
    r && t.facts(r.z).length > 0 && fold(`Good to know (${t.facts(r.z).length})`, 'rules-facts', () => [h('ul', { class: 'docs' }, t.facts(r.z).map((f) => h('li', null, h('span', null, f.text), ext(f.url, 'Source'))))]),
    t.id === 'hunt' && S.rulesAt && btn('Wind at this spot', () => openWind(S.rulesAt!), { icon: 'wind' }),
    toggle('Show these zones on the map', null, shown, showZones),
    btn('Report a mistake here', () => feedbackDialog(toast, 'data'), { icon: 'export' }),
    h('p', { class: 'muted' }, `Seasons and limits here are for planning. They can change mid-season, so check the official rules before you go. Boundaries here are simplified, so don't rely on them near an edge. Links checked ${new Date(`${CHECKED}T12:00`).toLocaleDateString()}.`),
  ];
}
/** Adds closures to each route's warnings once the route is on screen. */
async function checkRoutes(id: number) {
  const list = S.results, found = await Promise.all(list.map((r) => routeZones(r.coords, S.plan.profile).catch(() => [{ kind: 'closure', text: "Closures couldn't be checked for this route", at: r.coords[0].slice(0, 2) as LngLat }])));
  if (id !== seq || list !== S.results) return; list.forEach((r, i) => { r.warnings = [...found[i], ...r.warnings]; }); render();
}
function reversed(pts: RoutePoint[]): RoutePoint[] { const r = [...pts].reverse(); return r.map((p, i) => ({ ...p, straight: i > 0 && pts[pts.length - i].straight })); }
const stat = (v: string, l: string) => h('div', null, h('b', null, v), h('small', null, l));
const hover = (c: number[][]) => (i: number | null) => setData(map, 'hover', i === null ? [] : [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c[i] } }]);

/** The numbers that matter, kept on top so they show even when the panel is small. */
const routeSummary = (r: RouteResult) => h('div', { class: 'sum', 'aria-busy': String(S.busy) }, stat(km(r.distance), 'distance'), stat(dur(r.time), 'moving'), stat(mtr(r.gain), 'climb'), btn('Start', () => startFollow(r.coords, r.time, r.cues, `${profileById(S.plan.profile).name} route`), { class: 'pri', icon: 'locate' }));
const CARRY = { yes: 'Mapped portage', maybe: 'Trail, not confirmed', rough: 'No trail mapped' };
function carryList(r: RouteResult): HTMLElement {
  const l = r.carries!, total = l.reduce((a, x) => a + x.distance, 0); if (!l.length) return h('p', { class: 'muted' }, 'No carries on this route.');
  return h('details', { class: 'carries' }, h('summary', null, `${l.length} ${l.length === 1 ? 'carry' : 'carries'}, ${km(total)} in all`), h('ol', { class: 'cues' }, l.map((x) => h('li', null, h('button', { type: 'button', onclick: () => { if (phone()) setSize('peek'); fly(x.at, 15); } }, h('span', null, x.name || (x.hazards.length ? `Past ${x.hazards.join(', ')}` : 'Portage'), h('small', null, CARRY[x.kind])), h('small', null, km(x.distance)))))));
}
function routeCard(r: RouteResult): HTMLElement {
  return h('div', { class: 'card', 'aria-busy': String(S.busy) },
    S.results.length > 1 && segmented('Route options', S.results.map((x, i) => [i, `${i ? `Option ${i + 1}` : 'Best'} · ${km(x.distance)}`] as [number, string]), S.sel, (v) => { S.sel = v; drawRoute(); render(); loadTripTides(); }),
    elevationChart(r.coords, runningDistance(r.coords), hover(r.coords), tripDays(r).slice(0, -1).map((d) => d.to)),
    h('div', { class: 'surf' }, h('div', { class: 'bar', 'aria-hidden': 'true' }, r.surfaces.map((s) => h('i', { 'data-s': s.name, style: `flex:${Math.max(.02, s.distance / (r.distance || 1))}` }))), h('ul', null, r.surfaces.map((s) => h('li', { 'data-s': s.name }, h('span', null, s.name), h('b', null, km(s.distance)))), h('li', { class: 'down' }, h('span', null, 'Descent'), h('b', null, mtr(r.loss))))),
    r.carries && carryList(r),
    r.warnings.length > 0 && h('div', { class: 'warns' }, h('h3', null, `Check before you go (${r.warnings.length})`), r.warnings.slice(0, 12).map((w) => h('button', { type: 'button', onclick: () => { if (phone()) setSize('peek'); fly(w.at, 14); } }, icon('warn'), w.text))),
    h('div', { class: 'row' }, btn('Save', saveRoute, { icon: 'saved' }), btn('Share', () => share([asSaved(r, 'Route')], 'route'), { icon: 'export' })));
}

const group = (g: string, on: number, kids: (HTMLElement | false)[]) => h('details', { 'data-k': g, class: 'group', open: openGroups.has(g), ontoggle: (e: Event) => { (e.target as HTMLDetailsElement).open ? openGroups.add(g) : openGroups.delete(g); } }, h('summary', null, g, on ? h('small', null, `${on} on`) : null), kids);
const modePicker = (cur: Mode | undefined, on: (m: Mode) => void) => h('div', { class: 'modes', role: 'group', 'aria-label': 'Map mode' }, MODES.map((m) => h('button', { type: 'button', 'aria-pressed': String(m === cur), title: m.about, onclick: () => on(m) }, icon(m.icon), m.name)));
/** Starts the planner and the Rules tab on what the mode is for. A route already drawn keeps its activity. */
function useMode(m: Mode) { if (!S.plan.points.length) { S.plan.profile = m.profile; kvSet('plan', S.plan); } S.topic = m.topic; kvSet('topic', m.topic); }
const keyRow = (k: [string, string][]) => h('span', { class: 'legend' }, k.map(([c, t]) => h('i', { style: `--c:${c}` }, t)));
function layersTab(): Parts {
  const L = S.layers, set = (o: Partial<Layers>) => { Object.assign(L, o); kvSet('layers', L); applyLayers(map, L); refreshOverlays(); render(); };
  const offlineHas = (id: string) => S.regions.some((r) => r.layers.includes(id));
  return [
    h('h2', null, 'Layers'), modePicker(modeOf(L), (m) => { set(withMode(L, m)); useMode(m); toast(`${m.name}: ${m.about}.`); }), segmented('Base map', [['map', 'Map'], ['topo', 'Gov. topo'], ['sat', 'Satellite']], L.base, (v) => set({ base: v as 'map' })),
    L.base === 'sat' && h('p', { class: 'muted' }, 'Satellite tiles you have already viewed stay available offline. They are not part of area downloads.'),
    h('h3', null, 'Colours'), segmented('Colours', [['auto', 'Auto'], ['day', 'Day'], ['night', 'Night'], ['sun', 'Bright sun']], S.look, setLook),
    group('Terrain', [L.contours, L.hillshade, L.slope, L.terrain].filter(Boolean).length, [toggle('Contours', null, L.contours, (v) => set({ contours: v })), toggle('Hill shading', null, L.hillshade, (v) => set({ hillshade: v })),
    toggle('Slope angle', 'For avalanche terrain and off-trail planning', L.slope, (v) => set({ slope: v }), L.slope && h('span', { class: 'legend' }, SLOPE_LEGEND.map((s) => h('i', { style: `--c:${s.color}` }, s.label)))),
    L.slope && h('p', { class: 'muted' }, 'Computed from roughly 25 m terrain data. Short steep rolls and cliffs will not show.'),
    toggle('3D terrain', 'Tilt with two fingers or right-drag', L.terrain, (v) => { set({ terrain: v }); map.easeTo({ pitch: v ? 60 : 0 }); })]),
    group('Places', +L.poi, [toggle('Camps, outhouses, cabins, water and more', 'All of BC and Alberta, from OpenStreetMap. Built in, and saved areas add newer ones. Outhouses, food caches, viewpoints and dump stations appear once you zoom in.', L.poi, (v) => set({ poi: v }), L.poi && keyRow(Object.entries(POI_KINDS).filter(([k]) => k !== 'peak').map(([, p]) => [p.color, p.name])))]),
    ...GROUPS.map((g) => { const list = OVERLAYS.filter((o) => o.group === g), on = list.filter((o) => L.overlays.includes(o.id)).length; return group(g, on, list.flatMap((o) => [toggle(o.name, `${o.about} ${o.area}.`, L.overlays.includes(o.id), (v) => { if (OPT_IN.includes(o.id)) S.dlLayers = [...S.dlLayers.filter((x) => x !== o.id), ...(v ? [o.id] : [])]; set({ overlays: v ? [...L.overlays, o.id] : L.overlays.filter((x) => x !== o.id) }); }, o.legend && L.overlays.includes(o.id) ? h('div', null, keyRow(o.legend), h('small', null, o.file ? 'Built in, works offline' : offlineHas(o.id) ? 'Saved offline' : `Online, zoom ${o.minzoom}+`)) : o.id === 'bc_rec' ? h('div', null, keyRow([...Object.values(REC_ICONS).map((r): [string, string] => [r.color, r.name]), ['#b91c1c', 'Closed']]), h('small', null, offlineHas(o.id) ? 'Saved offline' : `Online, zoom ${o.minzoom}+`)) : h('span', { class: 'key', style: `--c:${o.color}` }, o.file ? 'Built in, works offline' : offlineHas(o.id) ? 'Saved offline' : `Online, zoom ${o.minzoom}+`)), ...(o.id === 'sightings' && L.overlays.includes(o.id) ? [sortPicker()] : [])])); }),
  ];
}

function sortPicker(): HTMLElement {
  const pick = (k: string) => { S.sorts = cleanSorts(S.sorts.includes(k) ? S.sorts.filter((x) => x !== k) : [...S.sorts, k]); kvSet('sorts', S.sorts); refreshOverlays(); render(); };
  return h('div', { class: 'sorts' }, h('fieldset', { class: 'chips' }, h('legend', null, 'Show sightings of'), Object.entries(SORTS).map(([k, s]) => h('button', { type: 'button', 'aria-pressed': String(S.sorts.includes(k)), onclick: () => pick(k) }, h('i', { class: 'dot', style: `--c:${s.color}` }), s.name))),
    h('small', { class: 'muted' }, 'The newest 200 of each in view. Zoom in for older ones. Places iNaturalist hides, such as those of threatened species, are left out. Few pins can just mean few people looked.'));
}
const viewBox = (): BBox => { // the framed part of the map, clear of the panel
  const f = drawn.getBoundingClientRect(), m = mapEl.getBoundingClientRect(), a = map.unproject([f.left - m.left, f.bottom - m.top]), b = map.unproject([f.right - m.left, f.top - m.top]);
  return [a.lng, a.lat, b.lng, b.lat].map((v) => +v.toFixed(5)) as BBox;
};
function offlineTab(): Parts {
  if (S.dl) {
    const { p, abort, name } = S.dl;
    return [h('h2', null, `Saving ${name}`), h('p', null, p.label), h('progress', p.total ? { max: p.total, value: p.done } : null), p.total > 1 && h('p', { class: 'muted' }, `${p.done.toLocaleString()} of ${p.total.toLocaleString()}`), h('p', { class: 'muted' }, 'Keep the app open until this finishes.'), btn('Cancel', () => abort.abort(new Error('Cancelled')))];
  }
  const b = viewBox(), e = estimate(b, S.dlTopo);
  return [
    updateCard(!!gps.rec), installCard(), h('h2', null, 'Offline areas'), h('p', { class: 'muted' }, 'Move the map so the frame covers your trip. You get the map, terrain, routing and public data.'),
    h('div', { class: 'card' }, h('div', { class: 'stats two' }, stat(`${Math.round(bboxAreaKm2(b)).toLocaleString()} km²`, 'in frame'), stat(e.tooBig ? 'Too large' : `~${mb(e.bytes)}`, e.tooBig ? 'zoom in a little' : 'to download')),
      toggle('Include government topo', 'Larger download', S.dlTopo, (v) => { S.dlTopo = v; render(); }),
      h('details', null, h('summary', null, `Public data layers (${S.dlLayers.length} of ${DOWNLOADABLE.length})`), DOWNLOADABLE.map((o) => toggle(o.name, o.area, S.dlLayers.includes(o.id), (v) => { S.dlLayers = v ? [...S.dlLayers, o.id] : S.dlLayers.filter((x) => x !== o.id); render(); }))),
      h('button', { type: 'button', class: 'pri', disabled: e.tooBig, onclick: saveArea }, icon('offline'), 'Save this area')),
    majorPicker(), ...S.regions.map(regionCard),
    h('h3', null, 'Tide tables'), h('p', { class: 'muted' }, 'High and low tides for the BC coast, kept on this device.'),
    ...S.tideSaved.map((s) => h('div', { class: 'row' }, h('button', { type: 'button', class: 'link', onclick: () => tideDialog(null, { id: s.id, from: s.months.includes(today().slice(0, 7)) ? today() : `${s.months[0]}-01` }) }, s.name), h('small', null, monthSpan(s.months)), iconBtn(`Delete tides for ${s.name}`, 'trash', async () => { if (await ask(`Delete tides for ${s.name}?`, 'Delete')) { await dropTides(s.id); await tidesChanged(); } }))),
    btn('Tides near the middle of the map', () => tideDialog(visibleCentre())), aboutCard(toast),
  ];
}
const WX: [number, string][] = [[0, 'Clear'], [2, 'Part cloud'], [3, 'Cloudy'], [48, 'Fog'], [57, 'Drizzle'], [67, 'Rain'], [77, 'Snow'], [82, 'Showers'], [86, 'Snow showers'], [99, 'Thunder']];
let index: NetIndex | null = null, majorsOpen = false;
function saveMajor(m: Major) { navigator.storage?.persist?.(); runDownload({ name: m.name, bbox: m.bbox, layers: m.whole || m.prov !== 'BC' ? [] : ['bc_land'], topo: false, major: m.id, zoom: majorZoom(m) }); }
function majorPicker(): HTMLElement {
  if (!index) netIndex().then((i) => { index = i; if (S.tab === 'offline' && !S.dl) render(); }, () => {});
  const row = (m: Major) => { const zoom = majorZoom(m), net = index && netSize(index, m.bbox), have = S.regions.find((r) => r.major === m.id);
    return h('div', { class: 'major' }, h('button', { type: 'button', class: 'link', onclick: () => fit(m.bbox) }, m.name), h('small', null, net ? `~${mb(net.bytes + estimate(m.bbox, false, zoom).bytes)}` : ''),
      have ? h('small', { class: 'got' }, 'Saved') : iconBtn(`Save ${m.name}`, 'offline', async () => { const size = net ? `About ${mb(net.bytes + estimate(m.bbox, false, zoom).bytes)}. ` : ''; if (await ask(`Save ${m.name}?`, 'Save', undefined, `${size}Keep the app open until it finishes. Wi-Fi is best.`)) saveMajor(m); })); };
  return h('details', { class: 'majors', open: majorsOpen, ontoggle: (e: Event) => { majorsOpen = (e.target as HTMLDetailsElement).open; } }, h('summary', null, 'Whole regions'),
    h('p', { class: 'muted' }, 'Every road and trail for planning routes offline, with a simpler map. For the detailed map, with trail lines and contours, also save the area you are going to.'),
    (['BC', 'Alberta'] as const).map((p) => h('div', null, h('h3', null, p), MAJORS.filter((m) => m.prov === p).map(row))), index && h('p', { class: 'muted' }, `Roads and trails from OpenStreetMap, ${index.date}.`));
}
function regionCard(r: Region): HTMLElement {
  const c = r.conditions, w = c?.weather, a = c?.avalanche, expired = a && Date.parse(a.validUntil) < Date.now();
  return h('div', { class: 'card' }, h('div', { class: 'row' }, h('button', { type: 'button', class: 'link', onclick: () => fit(r.bbox) }, r.name), iconBtn(`Delete ${r.name}`, 'trash', () => removeArea(r))),
    h('p', { class: 'muted' }, `${mb(r.bytes)} · ${r.ways.toLocaleString()} roads and trails · saved ${ago(r.updated)}`), r.warnings.map((x) => h('p', { class: 'err' }, icon('warn'), x)),
    c && h('details', null, h('summary', null, `Conditions (${ago(c.fetched)})`),
      a && h('div', null, h('h3', null, 'Avalanche danger'), expired && h('p', { class: 'err' }, icon('warn'), 'This forecast has expired. Update before relying on it.'), h('table', null, h('tr', null, h('th', null, ''), a.days.map((d: any) => h('th', null, d.day))), ([['alp', 'Alpine'], ['tln', 'Treeline'], ['btl', 'Below']] as const).map(([k, n]) => h('tr', null, h('th', null, n), a.days.map((d: any) => h('td', { 'data-d': parseInt(d[k]) || 0 }, d[k] ?? 'None'))))), h('p', { class: 'muted' }, `${a.title}. Avalanche Canada, for the centre of this area.`)),
      w && h('div', null, h('h3', null, 'Weather'), h('table', null, w.time.map((t: string, i: number) => h('tr', null, h('th', null, new Date(`${t}T12:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })), h('td', null, WX.find(([k]) => w.weather_code[i] <= k)?.[1] ?? ''), h('td', null, `${Math.round(w.temperature_2m_min[i])} to ${Math.round(w.temperature_2m_max[i])}°`), h('td', null, w.snowfall_sum[i] > .5 ? `${Math.round(w.snowfall_sum[i])} cm` : `${Math.round(w.precipitation_sum[i])} mm`), h('td', null, `${Math.round(w.wind_speed_10m_max[i])} km/h`)))), h('p', { class: 'muted' }, 'Open-Meteo, for the centre of this area.'))),
    h('div', { class: 'row' }, !r.major && btn('Update conditions', () => updateConditions(r), { icon: 'refresh' }), btn('Refresh all', () => runDownload({ id: r.id, name: r.name, bbox: r.bbox, layers: r.major ? r.layers : [...new Set([...r.layers, ...S.dlLayers])], topo: r.topo, major: r.major, zoom: r.zoom }))));
}
async function saveArea() {
  const bbox = viewBox(), near = map.queryRenderedFeatures({ layers: ['place'] }).sort((a, b) => (a.properties.rank ?? 99) - (b.properties.rank ?? 99))[0], name = await ask('Name this area', 'Save', near?.properties['name:latin'] ?? near?.properties.name ?? 'My area'); if (!name) return;
  const est = await navigator.storage?.estimate?.(); if (est?.quota && est.quota - (est.usage ?? 0) < estimate(bbox, S.dlTopo).bytes * 1.200) return toast('Not enough free storage on this device for that area.');
  navigator.storage?.persist?.(); // asks the browser not to clear maps when space runs low
  runDownload({ name, bbox, layers: S.dlLayers, topo: S.dlTopo });
}
async function runDownload(spec: Parameters<typeof downloadRegion>[0]) {
  if (S.dl) return toast('Another area is still downloading.');
  if (!navigator.onLine) return toast('You are offline. Connect to download this area.');
  const abort = new AbortController(); S.dl = { p: { label: 'Starting', done: 0, total: 0 }, abort, name: spec.name }; render(); let last = 0;
  try {
    const r = await downloadRegion(spec, (p) => { const stage = p.label !== S.dl!.p.label; S.dl!.p = p; if (S.tab === 'offline' && (stage || performance.now() - last > 150 || p.done === p.total)) { last = performance.now(); render(); } }, abort.signal);
    if (!r.major) fetchWind([(r.bbox[0] + r.bbox[2]) / 2, (r.bbox[1] + r.bbox[3]) / 2]).catch(() => {}); // so there is some wind to go by offline
    toast(r.warnings.length ? `${r.name} saved, with ${r.warnings.length === 1 ? 'a problem' : 'problems'} to check.` : `${r.name} is ready to use offline.`);
  } catch (e) { toast(abort.signal.aborted ? 'Download cancelled.' : (e as Error).message); }
  S.dl = null; await regionsChanged();
}
async function regionsChanged() { S.regions = await (await db()).getAll('regions'); drawRegions(); await refreshOverlays(true); render(); if (S.plan.points.length > 1) replan(); }
async function removeArea(r: Region) { if (await ask(`Delete ${r.name}?`, 'Delete', undefined, 'This removes its offline map and routing from this device. Your saved routes and tracks stay.')) { await deleteRegion(r); await regionsChanged(); } }
async function updateConditions(r: Region) { toast('Updating conditions…'); try { await refreshConditions({ ...r, layers: [...new Set([...r.layers, ...DOWNLOADABLE.filter((o) => o.live && S.dlLayers.includes(o.id)).map((o) => o.id)])] }); await regionsChanged(); toast('Conditions updated.'); } catch (e) { toast((e as Error).message); } }

function savedTab(): Parts {
  const list = [...S.saved].sort((a, b) => b.created - a.created), points = list.filter((s) => s.kind === 'waypoint'), lines = list.filter((s) => s.kind === 'route' || s.kind === 'track'), reports = allReports(list), own = reports.filter((s) => s.report.mine), counts = tagCounts(points), live = liveFilter(points, S.wpFilter), shown = points.filter((s) => matches(s, live)), file = h('input', { type: 'file', accept: '.gpx,application/gpx+xml', multiple: true, hidden: true, onchange: (e: Event) => importFiles((e.target as HTMLInputElement).files!) });
  return [
    h('h2', null, 'Saved'), file, h('div', { class: 'row' }, btn('Import GPX', () => file.click(), { icon: 'offline' }), list.length > 0 && btn('Export all', () => download(list, 'switchback'), { icon: 'export' })),
    !list.length && h('p', { class: 'muted' }, 'Routes you save, tracks you record and waypoints show up here. Right-click or press and hold the map to drop a waypoint. Tap a trail to see how hard it is or write a trip report.'),
    points.length > 0 && h('h3', null, live.length ? `Waypoints (${shown.length} of ${points.length})` : `Waypoints (${points.length})`),
    counts.length > 0 && (counts.length > 1 || counts[0][0] !== UNTAGGED) && h('fieldset', { class: 'chips' }, h('legend', null, 'Show on the map and in this list'), h('button', { type: 'button', 'aria-pressed': String(!live.length), onclick: () => setFilter([]) }, 'All'),
      counts.map(([k, n, c]) => h('button', { type: 'button', 'aria-pressed': String(live.includes(k)), onclick: () => setFilter(live.includes(k) ? live.filter((x) => x !== k) : [...live, k]) }, `${n} (${c})`))),
    live.length > 0 && btn('Share these waypoints', () => share(shown, 'waypoints'), { icon: 'export' }),
    ...shown.map(savedCard), lines.length > 0 && h('h3', null, `Routes and tracks (${lines.length})`), ...lines.map(savedCard),
    reports.length > 0 && h('h3', null, `Trip reports (${reports.length})`), own.length > 1 && btn('Share all my reports', () => share(own, 'my trip reports'), { icon: 'export' }), ...reports.map((s) => reportCard(s, true)), backupCard(),
  ];
}
function savedCard(s: Saved): HTMLElement {
  const point = s.kind === 'waypoint', facts = [point ? wpAbout(s) || 'Waypoint' : s.kind === 'track' ? 'Track' : 'Route', new Date(s.created).toLocaleDateString()].join(' · ');
  return h('div', { class: 'card item' }, h('button', { type: 'button', class: 'link head', onclick: () => showSaved(s) },
      point ? badge(s.type) : h('span', { class: 'thumb' }, shapeThumb(s.coords, s.kind === 'track' ? '#2563c9' : '#d0156b')), h('span', null, h('b', null, s.name), h('small', null, facts))),
      s.stats && h('div', { class: 'stats' }, stat(km(s.stats.distance), 'distance'), stat(mtr(s.stats.gain), 'climb'), s.stats.time > 0 && stat(dur(s.stats.time), s.kind === 'track' ? 'total time' : 'moving')), !point && miniProfile(s.coords),
      s.note && h('p', { class: 'note' }, s.note), photoStrip(s), savedDays(s), !point && reportsLine(reportsOf(S.saved, s.id)),
      !point && h('div', { class: 'row' }, reportButtons(reportsOf(S.saved, s.id), s.name, () => newReport({ at: s.coords[0], name: s.name, item: s.id }))),
      h('div', { class: 'row' }, point && btn('Edit', () => editWaypoint(s)), !point && btn('Follow', () => startFollow(s.coords, s.stats?.time ?? 0, [], s.name), { icon: 'locate' }),
      !point && s.points && btn('Edit', () => { S.plan = { ...S.plan, profile: s.activity ?? S.plan.profile, points: structuredClone(s.points!), loop: !!s.loop, trip: s.trip ? { ...trip(), on: true, start: s.trip.start } : S.plan.trip && { ...S.plan.trip, on: false } }; S.tab = 'plan'; replan(); showSaved(s); }), h('span', { class: 'gap' }),
      iconBtn(s.visible ? 'Hide on map' : 'Show on map', s.visible ? 'eye' : 'eyeoff', () => put({ ...s, visible: !s.visible })), iconBtn(`Share ${s.name}`, 'export', () => share([s], s.name)), iconBtn(`Delete ${s.name}`, 'trash', () => removeSaved(s))));
}
const photoStrip = (s: Saved) => (s.photos?.length ? h('div', { class: 'strip' }, s.photos.map((id, i) => h('button', { type: 'button', class: 'shot', 'aria-label': `Open photo ${i + 1} of ${s.name}`, onclick: () => showPhotos(s, i) }, photoImg(id, false, '')))) : null);
function showPhotos(s: Saved, first: number) {
  const row = h('div', { class: 'gallery', tabindex: 0, 'aria-label': 'Photos' }, s.photos!.map((id, i) => photoImg(id, true, `${s.name}, photo ${i + 1}`))), d = h('dialog', { class: 'photos' }, h('form', { method: 'dialog' }, row, h('div', { class: 'row end' }, h('b', { class: 'gap' }, s.name), h('button', { class: 'pri' }, 'Close')))) as HTMLDialogElement;
  d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal(); (row.children[first] as HTMLElement)?.scrollIntoView({ inline: 'center' });
}
const badge = (type?: string) => { // the same square symbol as on the map
  const t = cleanType(type), ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICONS[t ? WP_TYPES[t].icon : 'pin']); p.setAttribute('fill-rule', 'evenodd'); s.append(p);
  return h('i', { class: 'wp', style: `--c:${t ? WP_TYPES[t].color : '#6b2f8f'}` }, s);
};
const wpAbout = (s: Saved) => [cleanType(s.type) && WP_TYPES[s.type!].name, ...(cleanTags(s.tags) ?? []).map((t) => ACTIVITIES[t])].filter(Boolean).join(' · ');
/** Asks for a waypoint's details. Resolves null on cancel. */
function waypointForm(s: Saved): Promise<Saved | null> {
  return new Promise((done) => {
    const name = h('input', { value: s.name, maxlength: 80, placeholder: 'Waypoint' }) as HTMLInputElement, note = h('textarea', { value: s.note ?? '', rows: 3, maxlength: 2000 }) as HTMLTextAreaElement;
    const pick = (type: string, group: string, value: string, on: boolean, ...kids: (Node | string)[]) => h('label', { class: 'chip' }, h('input', { type, name: group, value, checked: on }), ...kids), cur = cleanType(s.type) ?? '', tags = cleanTags(s.tags) ?? [];
    let shots: (string | Photo)[] = [...(s.photos ?? [])]; const strip = h('div', { class: 'strip' }), err = h('p', { class: 'err', role: 'alert', hidden: true }), fail = (t: string) => { err.textContent = t; err.hidden = !t; };
    const drawShots = () => strip.replaceChildren(...shots.map((p, i) => h('span', { class: 'shot' }, photoImg(p, false, `Photo ${i + 1}`), iconBtn(`Remove photo ${i + 1}`, 'close', () => { shots = shots.filter((x) => x !== p); drawShots(); }))));
    const take = async (e: Event) => { const el = e.target as HTMLInputElement; fail(''); for (const f of [...el.files!]) { if (shots.length >= MAX_PHOTOS) { fail(`A waypoint can hold ${MAX_PHOTOS} photos.`); break; } try { shots.push(await readPhoto(f)); } catch (x) { fail((x as Error).message); } } el.value = ''; drawShots(); };
    const camera = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true, onchange: take }), files = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: take }); drawShots();
    const form = h('form', { method: 'dialog' }, h('h2', null, s.name ? 'Edit waypoint' : 'New waypoint'), h('label', { class: 'field' }, 'Name', name),
      h('fieldset', { class: 'chips' }, h('legend', null, 'Type'), pick('radio', 'type', '', !cur, badge(), 'General'), Object.entries(WP_TYPES).map(([k, t]) => pick('radio', 'type', k, cur === k, badge(k), t.name))),
      h('fieldset', { class: 'chips' }, h('legend', null, 'Activities (choose any)'), Object.entries(ACTIVITIES).map(([k, n]) => pick('checkbox', 'tags', k, tags.includes(k), n))),
      h('div', { class: 'field' }, 'Photos', strip, h('div', { class: 'row' }, camera, files, navigator.maxTouchPoints > 0 && btn('Take photo', () => camera.click(), { icon: 'camera' }), btn('Add photos', () => files.click(), { icon: 'image' })), h('small', { class: 'muted' }, 'Kept on this device, and in your backups.'), err),
      h('label', { class: 'field' }, 'Notes', note), h('div', { class: 'row end' }, btn('Cancel', () => d.close('')), h('button', { class: 'pri', value: 'ok' }, 'Save'))) as HTMLFormElement;
    const d = h('dialog', { class: 'wide' }, form) as HTMLDialogElement;
    d.addEventListener('close', async () => {
      d.remove(); if (d.returnValue !== 'ok') return done(null); const f = new FormData(form), type = cleanType(f.get('type') as string), photos: string[] = [];
      for (const p of shots) try { photos.push(typeof p === 'string' ? p : await keepPhoto(p)); } catch (e) { toast((e as Error).message); }
      done({ ...s, photos: photos.length ? photos : undefined, name: name.value.trim() || (type ? WP_TYPES[type].name : 'Waypoint'), note: note.value.trim() || undefined, type, tags: cleanTags(f.getAll('tags') as string[]) });
    });
    document.body.append(d); d.showModal(); name.focus();
  });
}
/** Saves it, and drops the filter if that would hide what was just saved. */
async function putWaypoint(s: Saved) { await put(s); if (!matches(s, liveFilter(S.saved, S.wpFilter))) { await setFilter([]); toast('Showing all waypoints, so you can see this one.'); } await dropUnused(); }
async function editWaypoint(s: Saved) { const e = await waypointForm(s); if (e) await putWaypoint(e); }
async function setFilter(f: string[]) { S.wpFilter = f; await kvSet('wpFilter', f); drawSaved(); render(); }
async function put(s: Saved) { await (await db()).put('saved', { ...s, updated: Date.now() }); await savedChanged(); }
async function savedChanged() { S.saved = await (await db()).getAll('saved'); drawSaved(); render(); }
async function removeSaved(s: Saved, what = s.name) { const n = s.kind === 'report' ? 0 : reportsOf(S.saved, s.id).length; if (await ask(`Delete ${what}?`, 'Delete', undefined, n ? 'Its trip reports stay in the Saved tab.' : undefined)) { await (await db()).delete('saved', s.id); await dropUnused(); await savedChanged(); } }
// ---------- trip reports ----------
const stars = (n: number, label = `${n} of 5 stars`) => h('span', { class: 'stars', role: 'img', 'aria-label': label }, starText(Math.round(n)));
const reportsLine = (l: ReportItem[]) => (l.length ? h('p', { class: 'rated' }, stars(average(l), `${average(l).toFixed(1)} of 5 stars`), ` ${average(l).toFixed(1)} from ${l.length} ${l.length === 1 ? 'report' : 'reports'}, latest ${dayLabel(l[0].report.date)} ${l[0].report.date.slice(0, 4)}`) : null);
const reportButtons = (l: ReportItem[], name: string, add: () => unknown) => [l.length > 0 && btn(`Read ${l.length === 1 ? 'report' : `${l.length} reports`}`, () => { popup?.remove(); reportsDialog(l, name, add); }), btn('Add trip report', () => { popup?.remove(); add(); }, { icon: 'flag' })];
function reportCard(s: ReportItem, places = false, before = () => {}): HTMLElement {
  const r = s.report, go = (f: () => unknown) => () => { before(); f(); }, item = r.item && S.saved.find((x) => x.id === r.item);
  return h('div', { class: 'card item report' }, places && h('button', { type: 'button', class: 'link', onclick: go(() => showSaved(item || s)) }, h('b', null, s.name)),
    h('p', null, stars(r.stars), h('small', null, ` ${byText(r)} · ${dayLabel(r.date)} ${r.date.slice(0, 4)}`)), r.cond && h('p', null, condText(r)), s.note && h('p', { class: 'note' }, s.note),
    h('div', { class: 'row' }, r.mine && btn('Edit', go(() => editReport(s))), h('span', { class: 'gap' }), !item && places && iconBtn(s.visible ? 'Hide on map' : 'Show on map', s.visible ? 'eye' : 'eyeoff', () => put({ ...s, visible: !s.visible })),
      iconBtn(`Share report on ${s.name}`, 'export', go(() => share([s], `report on ${s.name}`))), iconBtn(`Delete report on ${s.name}`, 'trash', go(() => removeSaved(s, `the report on ${s.name}`)))));
}
function reportsDialog(l: ReportItem[], name: string, add: () => unknown) {
  const d = h('dialog', { class: 'wide' }, h('form', { method: 'dialog' }, h('h2', null, name), reportsLine(l), ...l.map((s) => reportCard(s, false, () => d.close())), h('div', { class: 'row end' }, btn('Add trip report', () => { d.close(); add(); }, { icon: 'flag' }), h('button', { class: 'pri' }, 'Close')))) as HTMLDialogElement;
  d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal();
}
/** Asks for a report's details. Resolves null on cancel. */
function reportForm(s: ReportItem, isNew: boolean): Promise<ReportItem | null> {
  return new Promise((done) => {
    const r = s.report, date = h('input', { type: 'date', value: r.date, max: today(), required: true }) as HTMLInputElement, note = h('textarea', { value: s.note ?? '', rows: 4, maxlength: 2000 }) as HTMLTextAreaElement, by = h('input', { value: r.by ?? '', maxlength: 60, autocomplete: 'nickname' }) as HTMLInputElement;
    const form = h('form', { method: 'dialog' }, h('h2', null, isNew ? 'New trip report' : 'Edit trip report'), h('p', { class: 'muted' }, s.name),
      h('fieldset', { class: 'chips rate' }, h('legend', null, 'Rating'), [1, 2, 3, 4, 5].map((n) => h('label', { class: 'chip', title: `${n} of 5 stars` }, h('input', { type: 'radio', name: 'stars', value: String(n), checked: r.stars === n, required: true, 'aria-label': `${n} of 5 stars` }), h('span', { 'aria-hidden': 'true' }, `${n} ★`)))),
      h('label', { class: 'field' }, 'Date of the trip', date),
      h('fieldset', { class: 'chips' }, h('legend', null, 'Conditions (choose any)'), Object.entries(CONDITIONS).map(([k, n]) => h('label', { class: 'chip' }, h('input', { type: 'checkbox', name: 'cond', value: k, checked: !!r.cond?.includes(k) }), n))),
      h('label', { class: 'field' }, 'Comment', note), h('label', { class: 'field' }, 'Your name, for friends you share it with (optional)', by), h('small', { class: 'muted' }, 'Stays on this device until you share it.'),
      h('div', { class: 'row end' }, btn('Cancel', () => d.close('')), h('button', { class: 'pri', value: 'ok' }, 'Save'))) as HTMLFormElement;
    const d = h('dialog', { class: 'wide' }, form) as HTMLDialogElement;
    d.addEventListener('close', () => {
      d.remove(); if (d.returnValue !== 'ok') return done(null); const f = new FormData(form), cond = f.getAll('cond') as string[], who = by.value.trim() || undefined; kvSet('reportBy', who ?? '');
      done({ ...s, note: note.value.trim() || undefined, report: { ...r, stars: Number(f.get('stars')), date: validDay(date.value) ? date.value : r.date, cond: cond.length ? cond : undefined, by: who, edited: Date.now(), mine: true } });
    });
    document.body.append(d); d.showModal(); (form.querySelector('input[name=stars]:checked') ?? form.querySelector('input') as any)?.focus();
  });
}
async function newReport(on: { at: number[]; name: string } & Pick<Report, 'way' | 'trail' | 'item'>) {
  const { at, name, ...link } = on, s = await reportForm({ id: uid(), kind: 'report', name, created: Date.now(), visible: true, coords: [at.slice(0, 2)], report: { ...link, stars: 0, date: today(), edited: 0, by: (await kvGet('reportBy', '')) || undefined } }, true);
  if (s) { await put(s); toast('Trip report saved. Share it from the Saved tab.'); }
}
async function editReport(s: ReportItem) { const e = await reportForm(s, false); if (e) { await put(e); toast('Trip report updated.'); } }
function showSaved(s: Saved) { if (s.coords.length < 2) fly(s.coords[0] as LngLat, 14); else fit(boundsOf(s.coords)); }
const asSaved = (r: RouteResult, name: string): Saved => ({ id: uid(), kind: 'route', name, created: Date.now(), visible: true, coords: r.coords, activity: S.plan.profile, points: structuredClone(S.plan.points), ...(S.plan.loop && { loop: true }), ...savedTrip(r), stats: { distance: r.distance, gain: r.gain, loss: r.loss, time: r.time } });
async function saveRoute() { const r = S.results[S.sel], name = await ask('Name this route', 'Save', `${profileById(S.plan.profile).name} ${new Date().toLocaleDateString()}`); if (name) { await put(asSaved(r, name)); toast('Route saved.'); } }
async function download(items: Saved[], name: string) { const f = gpxFile(withReports(items, S.saved).flatMap(expandTrip), name); afterSave = null; await saveBlob(f.name, f); }
// ---------- backup ----------
const PREFS = ['layers', 'topic', 'voice', 'look', 'wpFilter'];
function backupCard(): HTMLElement {
  const file = h('input', { type: 'file', hidden: true, onchange: (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) restore(f); } }), old = S.saved.some((s) => (s.updated ?? s.created) > S.backedUp);
  return h('div', { class: 'card' }, h('h3', null, 'Backup'), h('p', { class: 'muted' }, `One file with your waypoints, photos, routes, tracks and settings. Keep a copy somewhere other than this ${native ? 'phone' : 'device'}: ${native ? 'uninstalling the app' : "clearing the browser's data"} deletes everything in it. Maps are not included.`),
    S.saved.length > 0 && old && h('p', { class: 'err' }, icon('warn'), S.backedUp ? `Some things have changed since the last backup, ${ago(S.backedUp)}.` : 'Nothing is backed up yet.'), S.backedUp > 0 && !old && h('p', { class: 'muted' }, `Last backup ${ago(S.backedUp)}.`),
    file, h('div', { class: 'row' }, S.saved.length > 0 && btn('Back up', backup, { class: old ? 'pri' : '', icon: 'export' }), btn('Restore', () => file.click(), { icon: 'offline' })));
}
let backingUp = false;
async function backup() {
  if (backingUp) return; backingUp = true; toast('Preparing your backup…');
  try {
    const d = await db(), made = Date.now(), saved = await d.getAll('saved'), photos: Backup['photos'] = {}, enc = (b: ArrayBuffer) => base64(new Blob([b]));
    for (const id of new Set(saved.flatMap((s) => s.photos ?? []))) { const p = await getPhoto(id); if (p) photos[id] = [await enc(p.b), await enc(p.s)]; }
    const settings = Object.fromEntries((await Promise.all(PREFS.map(async (k) => [k, await d.get('kv', k)] as const))).filter((x) => x[1] !== undefined));
    await saveBlob(`switchback-${today()}.backup`, await pack({ app: 'switchback', v: 1, made, saved, photos, settings, areas: S.regions.map(({ name, bbox }) => ({ name, bbox })) }));
    const done = async () => { S.backedUp = made; await kvSet('backedUp', made); if (S.tab === 'saved') render(); }; if (native) afterSave = done; else { await done(); toast('Backup saved to your downloads.'); }
  } catch (e) { toast(`The backup didn't work: ${(e as Error).message}`); } finally { backingUp = false; }
}
/** Runs once Android says the file has been written. */
let afterSave: (() => unknown) | null = null;
async function restore(f: File) {
  try {
    const b = await unpack(f), d = await db(), m = merge(await d.getAll('saved'), b.saved), n = m.add.length + m.update.length, fresh = !S.saved.length, pics = Object.keys(b.photos).length;
    if (!b.saved.length) throw new Error('There is nothing in that backup.');
    if (!(await ask('Restore this backup?', 'Restore', undefined, `Made ${new Date(b.made).toLocaleDateString()}. It adds ${m.add.length} ${m.add.length === 1 ? 'item' : 'items'}, updates ${m.update.length} and leaves ${m.same} as they are.${pics ? ` Photos: ${pics}.` : ''} Nothing on this device is removed.`))) return;
    for (const s of [...m.add, ...m.update]) for (const id of s.photos ?? []) if (b.photos[id] && !(await getPhoto(id))) await keepPhoto({ b: unbase64(b.photos[id][0]), s: unbase64(b.photos[id][1]) }, id); // photos first, so an item never points at one that is missing
    const tx = d.transaction('saved', 'readwrite'); for (const s of [...m.add, ...m.update]) tx.store.put(s); await tx.done; await dropUnused();
    if (fresh) { // a new phone also gets the settings back
      const L = b.settings.layers as Partial<Layers> | undefined, look = b.settings.look; if (L && Array.isArray(L.overlays)) { S.layers = { ...S.layers, ...Object.fromEntries((['hillshade', 'contours', 'slope', 'poi'] as const).filter((k) => typeof L[k] === 'boolean').map((k) => [k, L[k]])), overlays: L.overlays.filter((x) => overlayById(x)) }; await kvSet('layers', S.layers); applyLayers(map, S.layers); refreshOverlays(); }
      if (typeof look === 'string' && ['auto', 'day', 'night', 'sun'].includes(look)) setLook(look as Look); if (TOPICS.some((t) => t.id === b.settings.topic)) { S.topic = b.settings.topic as string; await kvSet('topic', S.topic); }
    }
    await setFilter([]); await savedChanged(); if (n) fit(boundsOf([...m.add, ...m.update].flatMap((s) => s.coords)));
    toast(`Restored ${n} ${n === 1 ? 'item' : 'items'}.${fresh && b.areas.length ? ' Offline maps need downloading again.' : ''}`);
  } catch (e) { toast((e as Error).message); }
}
/** Offers every way this device can pass items on. Stays open if one fails, so another can be tried. */
function share(picked: Saved[], name: string) {
  const items = withReports(picked, S.saved), added = items.length - picked.length, reps = items.filter(isReport), only = reps.length === items.length, file = gpxFile(items.flatMap(expandTrip), name), one = items.length === 1 && items[0].coords.length < 2 ? items[0] : null, text = one && waypointText(one), err = h('p', { class: 'err', role: 'alert', hidden: true });
  const fail = (t: string) => { err.textContent = t; err.hidden = false; }, go = (label: string, ic: string, on: () => unknown, pri = false) => btn(label, on, { icon: ic, ...(pri && { class: 'pri' }) });
  const sender = (data: ShareData, why: string) => async () => { const r = await send(data); if (r === 'failed') fail(why); else if (r !== 'cancelled') d.close(); };
  const timed = items.some((s) => s.times), noted = items.some((s) => s.note && !isReport(s)), extra = [timed && 'the times you were there', noted && 'your notes', items.some((s) => s.trip?.start) && 'your trip dates', added > 0 && `your trip ${added === 1 ? 'report' : 'reports'}`, reps.some((s) => s.report.by) && (reps.length === 1 ? 'the name on the report' : 'the names on the reports')].filter(Boolean).join(' and '), sendable = canShareFile(file);
  const d = h('dialog', null, h('form', { method: 'dialog' }, h('h2', null, `Share ${name}`),
    text && canShareText() && go(only ? 'Send as a message to read' : 'Send location as a message', 'export', sender({ title: name, text }, `This browser couldn't open the share menu. Copy the ${only ? 'report' : 'location'} instead.`), !only),
    text && go(only ? 'Copy report' : 'Copy location', 'saved', async () => { try { await copyText(text); d.close(); toast(only ? 'Report copied.' : 'Location copied.'); } catch { fail(`The ${only ? 'report' : 'location'} couldn't be copied.`); } }),
    sendable && go('Send GPX file', 'export', sender({ files: [file], title: name }, "This browser won't send GPX files. Download it instead, then attach it to a message."), !text || only),
    go('Download GPX file', 'offline', () => { download(picked, name); d.close(); }, (!text || only) && !sendable),
    h('p', { class: 'muted' }, `${reps.length ? 'Friends add the reports to their own app with Import GPX on the Saved tab. ' : ''}GPX files open in most mapping apps.${extra ? ` This one includes ${extra}.` : ''}${items.some((s) => s.trip) ? ' Trips are sent as one route per day, plus your camps.' : ''}${items.some((s) => s.photos?.length) ? ' Photos are not included.' : ''}`), err,
    h('div', { class: 'row end' }, btn('Cancel', () => d.close())))) as HTMLDialogElement;
  d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal();
}
async function importFiles(files: Iterable<File>) {
  const got: Saved[] = [];
  for (const f of files) try { got.push(...parseGpx(await f.text())); } catch (e) { toast(`${f.name}: ${(e as Error).message}`); }
  if (!got.length) return; const { put: add, same } = takeIn(S.saved, got, uid), left = same ? ` ${same} trip ${same === 1 ? 'report was' : 'reports were'} already here.` : ''; if (!add.length) return toast(left.trim());
  const tx = (await db()).transaction('saved', 'readwrite'); for (const s of add) tx.store.put(s); await tx.done; await setFilter([]); await savedChanged(); fit(boundsOf(add.flatMap((s) => s.coords))); toast(`Imported ${add.length} item${add.length > 1 ? 's' : ''}.${left}`);
}

// ---------- map drawing ----------
const boundsOf = (c: number[][]): BBox => c.reduce<BBox>((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [180, 90, -180, -90]);
const pad = () => (innerWidth >= 800 ? { left: S.open ? 420 : 110, top: 90, right: 80, bottom: 60 } : { left: 40, right: 70, top: 90, bottom: covered() + 30 });
const fit = (b: BBox) => map.fitBounds(b, { padding: pad(), maxZoom: 15 }); const fly = (at: LngLat, zoom: number) => map.easeTo({ center: at, zoom: Math.max(map.getZoom(), zoom), offset: [0, -covered() / 2] });
const line = (c: number[][], properties: object): GeoJSON.Feature => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: c } });
function drawRoute() { setData(map, 'route', S.results.flatMap((r, i) => { const days = i === S.sel ? tripDays(r) : []; return days.length > 1 ? days.map((d, k) => line(r.coords.slice(d.from, d.to + 1), { sel: true, i, color: dayColor(k) })) : [line(r.coords, { sel: i === S.sel, i })]; })); }
/** Reports about a saved line are read from that line, so only the ones about mapped trails get a pin. */
function drawSaved() { const live = liveFilter(S.saved, S.wpFilter), ids = new Set(S.saved.map((s) => s.id)); setData(map, 'saved', S.saved.filter((s) => s.visible && matches(s, live) && !ids.has(s.report?.item ?? '')).map((s) => (isReport(s) ? { type: 'Feature', properties: { id: s.id, kind: s.kind, icon: 'report' }, geometry: { type: 'Point', coordinates: s.coords[0] } } : s.kind === 'waypoint' ? { type: 'Feature', properties: { id: s.id, name: s.name, kind: s.kind, ...(cleanType(s.type) && { icon: `wp-${s.type}` }) }, geometry: { type: 'Point', coordinates: s.coords[0] } } : line(s.coords, { id: s.id, name: s.name, kind: s.kind })))); }
function drawRegions() { setData(map, 'regions', S.regions.map(({ bbox: [w, s, e, n], name }) => ({ type: 'Feature', properties: { name }, geometry: { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] } }))); }
let markers: ml.Marker[] = [];
function drawPoints() {
  markers.forEach((m) => m.remove());
  markers = S.plan.points.map((p, i) => {
    const last = i === S.plan.points.length - 1, el = h('button', { type: 'button', class: `pt${sleeps(i) ? ' n' : i === 0 ? ' a' : last ? ' z' : ''}`, 'aria-label': `Route point ${i + 1}${sleeps(i) ? ', overnight stop' : ''}. Activate for options.` }, sleeps(i) ? icon('moon') : i + 1);
    const m = new ml.Marker({ element: el, draggable: true }).setLngLat(p.at).addTo(map); let moved = false;
    m.on('dragstart', () => { moved = true; }); m.on('dragend', () => { const { lng, lat } = m.getLngLat(); S.plan.points = S.plan.points.map((q, j) => (j === i ? { at: [lng, lat], straight: q.straight, night: q.night } : q)); replan(); });
    el.addEventListener('click', (e) => { e.stopPropagation(); if (moved) { moved = false; return; } pointMenu(i); });
    return m;
  });
}
/** Opens the Offline tab with the route framed, and room around it for the trails nearby. */
function frameRoute() {
  const b = boundsOf(S.plan.points.map((p) => p.at)); S.drawing = false; openTab('offline'); render();
  map.fitBounds([b[0] - .08, b[1] - .05, b[2] + .08, b[3] + .05], { padding: pad() });
}
let seq = 0;
async function replan() {
  const id = ++seq; S.tripNote = ''; kvSet('plan', S.plan); drawPoints(); S.error = ''; S.missing = false;
  if (S.plan.points.length < 2) { S.results = []; S.tides = null; S.sel = 0; S.busy = false; drawRoute(); render(); return; }
  S.busy = true; render();
  const points = S.plan.points;
  try { const r = await call('route', { points, profile: S.plan.profile, opts: S.plan.opts, loop: S.plan.loop }); if (id !== seq) return; for (const x of r) x.warnings = [...tidalCrossings(x.coords).map((c) => ({ kind: 'tide', text: tidalText(c.s), at: x.coords[c.from].slice(0, 2) as LngLat })), ...x.warnings];
    S.results = r; S.routed = points; }
  catch (e) { if (id !== seq) return; S.results = []; const bare = (e as Error).message.startsWith('No trail data'), out = bare && outsideText(S.plan.points.map((p) => p.at), S.regions.filter((r) => r.ways).map((r) => r.bbox)); S.missing = bare; S.error = out || (e as Error).message; if (!S.open) toast(S.error); }
  S.busy = false; S.sel = 0; drawRoute(); render(); loadTripTides();
  if (S.results.length) setTimeout(() => { if (id === seq) checkRoutes(id); }); // let the route show first
}

// Saved copies show first. Anything outside saved areas loads live when there is a connection.
const drawnFiles = new Set<string>(); let overlaySeq = 0; const local = new Map<string, GeoJSON.Feature[]>();
let sightStop = new AbortController(); const sightLive = new Map<string, GeoJSON.Feature[]>();
/** One sort at a time, each drawn as it comes in. What is on the map stays until something newer replaces it. */
async function drawSightings(box: BBox, live: boolean, signal: AbortSignal) {
  const draw = () => { const l = [...S.sorts.flatMap((k) => sightLive.get(k) ?? []), ...local.get('sightings')!.filter((f) => S.sorts.includes(f.properties!.sort))]; setData(map, 'sightings', [...new Map(l.reverse().map((f) => [f.properties!.id, f])).values()]); };
  if (!local.has('sightings')) local.set('sightings', await savedOverlay('sightings')); if (signal.aborted) return; draw(); if (!live) return;
  for (const k of S.sorts) try { sightLive.set(k, await sightingsIn(k, box, signal)); if (signal.aborted) return; draw(); } catch { if (signal.aborted) return; }
}
/** Shows the last known readings at once, then new ones, even inside saved areas. Every reading seen is kept for when there is no signal. */
async function drawRivers(box: BBox, live: boolean, current: () => boolean) {
  const o = overlayById('rivers')!, draw = () => setData(map, 'rivers', withPins(local.get('rivers') ?? []));
  if (!local.has('rivers')) { const l = newest([...(await savedOverlay('rivers')), ...(await kvGet<GeoJSON.Feature[]>('rivers', []))]); if (!local.has('rivers')) local.set('rivers', l); } draw(); if (!live) return;
  try { const got = await fetchOverlay(o, box, AbortSignal.timeout(30000)), all = newest([...(local.get('rivers') ?? []), ...got.features]); local.set('rivers', all); await kvSet('rivers', all); if (current()) draw(); } catch { /* keep showing what we have, with its age */ }
}
async function refreshOverlays(reload = false) {
  sightStop.abort(); sightStop = new AbortController(); const stop = sightStop.signal;
  const id = ++overlaySeq; if (reload) local.clear();
  const b = map.getBounds(), box: BBox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], z = map.getZoom();
  if (!local.has('poi')) { const saved = await savedOverlay('poi'); local.set('poi', mergePlaces(saved, await loadPlaces().catch(() => []))); const minor = (f: GeoJSON.Feature) => MINOR.includes(f.properties!.kind); setData(map, 'poi', local.get('poi')!.filter((f) => !minor(f) && f.properties!.kind !== 'peak')); setData(map, 'poi-minor', local.get('poi')!.filter(minor)); }
  await Promise.all(S.layers.overlays.map(overlayById).map(async (o) => {
    if (!o) return;
    if (o.tiles) { if (o.id === 'bc_land' && !drawnFiles.has('bc_wmu')) { drawnFiles.add('bc_wmu'); await loadBundled(overlayById('bc_wmu')!).then((f) => setData(map, 'bc_wmu', f.features), () => { drawnFiles.delete('bc_wmu'); }); } return; }
    if (o.file) { if (!drawnFiles.has(o.id)) { drawnFiles.add(o.id); await loadBundled(o).then((f) => setData(map, o.id, f.features), () => { drawnFiles.delete(o.id); toast(`${o.name} couldn't be loaded.`); }); } return; }
    if (o.id === 'sightings') return drawSightings(box, navigator.onLine && z >= o.minzoom && !S.regions.some((r) => r.layers.includes(o.id) && bboxContains(r.bbox, box)), stop);
    if (o.id === 'rivers') return drawRivers(box, navigator.onLine && z >= o.minzoom, () => id === overlaySeq);
    if (!local.has(o.id)) { local.set(o.id, await savedOverlay(o.id)); setData(map, o.id, local.get(o.id)!); }
    if (!navigator.onLine || z < o.minzoom || S.regions.some((r) => r.layers.includes(o.id) && bboxContains(r.bbox, box))) return;
    try {
      const live = await fetchOverlay(o, box, AbortSignal.timeout(20000), 3); if (id !== overlaySeq) return;
      const key = (f: GeoJSON.Feature) => f.properties!._k ?? JSON.stringify(f.properties) + JSON.stringify((f.geometry as any).coordinates).slice(0, 60), have = new Set(live.features.map(key));
      setData(map, o.id, [...live.features, ...local.get(o.id)!.filter((f) => !have.has(key(f)))]);
    } catch { /* keep showing what we have */ }
  }));
}

// ---------- map interaction ----------
const addPoint = (at: LngLat, straight = S.straight) => { S.plan.points = [...S.plan.points, { at, straight: S.plan.points.length > 0 && straight }]; replan(); };
let popup: ml.Popup | undefined;
function pop(at: LngLat, ...kids: (HTMLElement | null | false)[]) { popup?.remove(); if (phone() && S.open && S.size !== 'peek') setSize('peek'); popup = new ml.Popup({ maxWidth: '300px', focusAfterOpen: true }).setLngLat(at).setDOMContent(h('div', { class: 'pop' }, kids)).addTo(map); reveal(); }
/** Slides the map until the whole popup shows between the search bar and the panel. */
function reveal() {
  const el = popup?.getElement(); if (!el) return; const r = el.getBoundingClientRect(), wide = !phone(), top = (document.querySelector('.search')?.getBoundingClientRect().bottom ?? 0) + 8, bottom = innerHeight - covered() - 8, left = wide ? pad().left : 8, right = innerWidth - 62;
  const x = r.left < left ? r.left - left : Math.max(0, r.right - right), y = r.top < top ? r.top - top : Math.max(0, r.bottom - bottom); if (x || y) map.panBy([x, y], { duration: 250 });
}
const infoNodes = (i: Info) => [h('h3', null, i.title), ...i.rows.map((r) => h('p', { class: /^(CLOSED|OLD) /.test(r) ? 'err' : '' }, r)), i.note ? h('p', { class: 'note' }, i.note) : null, i.link && /^https?:\/\//.test(i.link) ? h('a', { href: i.link, target: '_blank', rel: 'noopener' }, 'More details') : null];
/** Draws the last two days under a gauge's readings. */
async function riverPast(n: string, box: HTMLElement) {
  const mine = popup; box.replaceChildren(h('p', { class: 'muted', role: 'status' }, 'Loading the last 2 days…')); const got = await history(n, AbortSignal.timeout(20000)).catch(() => null); if (popup !== mine) return;
  if (!got || got.past.length < 3) return void box.replaceChildren(h('p', { class: 'muted' }, 'The last 2 days could not be loaded.'));
  const lo = got.past.reduce((a, p) => (p.v < a.v ? p : a)), hi = got.past.reduce((a, p) => (p.v > a.v ? p : a)), at = (t: number) => new Date(t).toLocaleString(undefined, { weekday: 'short', hour: 'numeric' }), text = `Lowest ${amount(lo.v, got.of)}, ${at(lo.t)}. Highest ${amount(hi.v, got.of)}, ${at(hi.t)}.`;
  box.replaceChildren(h('b', null, got.of === 'flow' ? 'Flow, last 2 days' : 'Level, last 2 days'), riverChart(got.past, got.of === 'flow' ? hi.v * .1 : .2), h('div', { class: 'axis' }, h('span', null, at(got.past[0].t)), h('span', null, at(got.past[got.past.length - 1].t))), h('small', { class: 'muted' }, text)); reveal();
}
/** The usual details, then a bar for each grade and, where several areas share a spot, a link to each. */
function climbNodes(p: any): (HTMLElement | null | false)[] {
  const i = readPin(p), chart = (name: string, s: typeof i.rope) => { if (!s || s.steps.length < 2) return null; const top = Math.max(...s.steps.map((g) => g.n)); return h('table', { class: 'grades' }, h('caption', null, name), s.steps.map((g) => h('tr', null, h('th', { scope: 'row' }, g.label), h('td', null, h('i', { style: `width:${Math.max(3, Math.round((g.n / top) * 100))}%` })), h('td', null, g.n)))); };
  return [...infoNodes(overlayById('climbing')!.info(p)), chart('Climbs at each rope grade', i.rope), chart('Climbs at each boulder grade', i.boulder), chart('Climbs at each other grade', i.other),
    i.areas.length > 1 && h('details', null, h('summary', null, `${i.areas.length} areas at this spot`), h('p', { class: 'muted' }, 'OpenBeta gives them one shared location, so each may be some way from the pin.'), h('ul', { class: 'areas' }, i.areas.map((a) => h('li', null, h('a', { href: areaUrl(a.id), target: '_blank', rel: 'noopener' }, a.name), ` ${a.n}`))))];
}
function poiInfo(p: any): Info {
  const k = POI_KINDS[p.kind]; return { title: p.name || k.name, link: p.website, note: p.desc, rows: [p.name && k.name, p.has && `Also mapped here: ${p.has}`, p.ele && `${p.ele} m`, p.capacity && `Capacity ${p.capacity}`, p.fee && `Fee: ${p.fee}`, p.access && `Access: ${p.access}`, p.seasonal && `Seasonal: ${p.seasonal}`, p.kind === 'water' && (p.drinking === 'yes' ? 'Mapped as drinkable' : p.drinking === 'no' ? 'Mapped as not drinkable' : 'Treat before drinking. Sources can dry up.')].filter(Boolean) };
}
const goTo = (at: LngLat, name?: string) => h('div', { class: 'row' }, btn('Route from here', () => { popup?.remove(); S.plan.points = [{ at }, ...S.plan.points.slice(1)]; openTab('plan', 'peek'); if (S.plan.points.length < 2) S.drawing = true; replan(); }), btn('Route to here', () => { popup?.remove(); openTab('plan', 'peek'); if (!S.plan.points.length && gps.fix) S.plan.points = [{ at: gps.fix.at }]; addPoint(at, false); if (S.plan.points.length < 2) toast('Now add a starting point.'), S.drawing = true; }), S.plan.points.length > 1 && btn('Stay overnight here', () => { popup?.remove(); campHere(at, name); }, { icon: 'moon' }));
const crownInfo = async (at: LngLat) => overlayById('bc_land')!.info((await zonesAt(at, ['bc_land'])).hits[0]?.p ?? { o: 'crown' });
map.on('click', async (e) => {
  const at: LngLat = [e.lngLat.lng, e.lngLat.lat]; if (S.drawing) return addPoint(at);
  if (S.tool?.kind === 'measure') return setTool({ kind: 'measure', pts: [...S.tool.pts, at] }); if (S.tool?.kind === 'wind') return void openWind(at);
  const crowd = map.queryRenderedFeatures(e.point, { layers: ['poi-group', 'bc_rec-group', 'sightings-group', 'climbing-group', 'rivers-group', 'paddle-group'] })[0]; if (crowd) { const z = await (map.getSource(crowd.source) as ml.GeoJSONSource).getClusterExpansionZoom(crowd.properties.cluster_id).catch(() => map.getZoom() + 2); return void map.easeTo({ center: (crowd.geometry as GeoJSON.Point).coordinates as LngLat, zoom: Math.min(z + .3, 15), offset: [0, -covered() / 2] }); }
  if (S.tab === 'rules' && S.open) return void checkRules(at);
  const near = (l: string[]) => map.queryRenderedFeatures([[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]], { layers: l });
  const alt = near(['alt'])[0]; if (alt) { S.sel = alt.properties.i; drawRoute(); render(); return void loadTripTides(); }
  const f = near(CLICKABLE).sort((a, b) => CLICKABLE.indexOf(a.layer.id) - CLICKABLE.indexOf(b.layer.id))[0], under = near(TRAILS).filter((x) => x.layer.id !== 'road' || ['minor', 'service', 'tertiary'].includes(x.properties.class))[0]; if (!f && !under) return;
  if (!f) return void openTrail(at, under, []);
  const spot: LngLat = f.geometry.type === 'Point' ? (f.geometry.coordinates as LngLat) : at, s = f.source === 'saved' && S.saved.find((x) => x.id === f.properties.id);
  if (s && isReport(s)) return pop(spot, h('h3', null, s.name), h('p', null, stars(s.report.stars), ` ${byText(s.report)} · ${dayLabel(s.report.date)} ${s.report.date.slice(0, 4)}`), s.report.cond ? h('p', null, condText(s.report)) : null, s.note ? h('p', { class: 'note' }, s.note) : null, h('div', { class: 'row' }, under && btn('Trail details', () => openTrail(spot, under, [])), s.report.mine && btn('Edit', () => { popup?.remove(); editReport(s); }), btn('Share', () => { popup?.remove(); share([s], `report on ${s.name}`); }, { icon: 'export' })), goTo(spot, s.name));
  if (s) return pop(spot, h('h3', null, s.name), s.kind === 'waypoint' && wpAbout(s) ? h('p', { class: 'muted' }, wpAbout(s)) : null, s.note ? h('p', { class: 'note' }, s.note) : null, photoStrip(s), s.kind !== 'waypoint' ? reportsLine(reportsOf(S.saved, s.id)) : null, s.kind !== 'waypoint' ? h('div', { class: 'row' }, reportButtons(reportsOf(S.saved, s.id), s.name, () => newReport({ at, name: s.name, item: s.id })), under && btn('Trail details', () => openTrail(at, under, []))) : null, goTo(spot, s.kind === 'waypoint' ? s.name : undefined), s.kind === 'waypoint' ? h('div', { class: 'row' }, btn('Edit waypoint', () => { popup?.remove(); editWaypoint(s); }), btn('Share', () => { popup?.remove(); share([s], s.name); }, { icon: 'export' })) : null);
  if (f.source === 'poi' || f.source === 'poi-minor') { // symbols at a camp sit on top of each other until you zoom right in
    const others = [...new Set(near(['poi', 'poi-minor']).filter((x) => x.properties.kind !== f.properties.kind).map((x) => x.properties.name || POI_KINDS[x.properties.kind].name))];
    return pop(spot, ...infoNodes(poiInfo(f.properties)), others.length ? h('p', { class: 'muted' }, `Close by: ${others.slice(0, 5).join(', ')}`) : null, goTo(spot, f.properties.name || POI_KINDS[f.properties.kind].name));
  }
  if (f.source === 'sightings') { // people stop at the same places, so pins pile up
    const others = [...new Set(near(['sightings']).filter((x) => x.properties.id !== f.properties.id).map((x) => x.properties.name))].filter((n) => n !== f.properties.name);
    return pop(spot, ...infoNodes(overlayById('sightings')!.info(f.properties)), others.length ? h('p', { class: 'muted' }, `Also seen here: ${others.slice(0, 6).join(', ')}`) : null, goTo(spot));
  }
  if (f.source === 'rivers') { const past = h('div', { class: 'past' }); pop(spot, ...infoNodes(overlayById('rivers')!.info(f.properties)), past, goTo(spot, f.properties.name)); if (navigator.onLine) riverPast(f.properties._k, past); return; }
  if (f.source === 'paddle') { // a dam, its weir and the launch beside it often share a spot
    const title = (p: any) => overlayById('paddle')!.info(p).title, mine = title(f.properties), others = [...new Set(near(['paddle']).map((x) => title(x.properties)))].filter((n) => n !== mine);
    return pop(spot, ...infoNodes(overlayById('paddle')!.info(f.properties)), others.length ? h('p', { class: 'muted' }, `Close by: ${others.slice(0, 5).join(', ')}`) : null, goTo(spot, mine));
  }
  if (f.source === 'climbing') return pop(spot, ...climbNodes(f.properties), goTo(spot, f.properties.name));
  if (f.geometry.type === 'Point') return pop(spot, ...infoNodes(overlayById(f.source)!.info(f.properties)), goTo(spot));
  const seen = new Set<string>(), all: Info[] = []; // areas overlap, so list each one under the finger
  for (const x of [f, ...map.queryRenderedFeatures(e.point, { layers: CLICKABLE.filter((l) => l !== 'bc_land-crown' && overlayById(l)?.geom === 'fill') })]) { const i = x.layer.id === 'bc_land-crown' ? await crownInfo(at) : overlayById(x.source)!.info(x.properties); if (!seen.has(i.title) && all.length < 4) { seen.add(i.title); all.push(i); } }
  if (under) return void openTrail(at, under, all);
  pop(spot, ...all.flatMap(infoNodes), goTo(spot));
});
/** What is mapped about the trail under a tap, your reports on it, then the areas it runs through. */
async function openTrail(at: LngLat, drawn: ml.MapGeoJSONFeature, areas: Info[]) {
  const body = h('div', { class: 'tight' }, h('p', { class: 'muted', role: 'status' }, 'Looking up this trail…')), want: TrailClass = drawn.layer.id === 'path' ? 'path' : drawn.layer.id === 'track' ? 'track' : 'road'; pop(at, body, ...areas.flatMap(infoNodes), goTo(at)); const mine = popup;
  const reach = Math.max(15, (16 * 78271.5 * Math.cos((at[1] * Math.PI) / 180)) / 2 ** map.getZoom()), hit: TrailHit | null = await call('trail', { at, reach, want }).catch(() => null); if (popup !== mine || !mine?.isOpen()) return;
  // without the trail data the map itself still knows the kind and whether it is paved
  const t = hit?.tags ?? { highway: want === 'road' ? 'road' : want, ...(typeof drawn.properties.surface === 'string' && { surface: drawn.properties.surface }) }, on = { name: hit?.tags.name, ways: hit ? [hit.id, ...hit.ways] : [], at }, reports = hit ? reportsOn(S.saved, on) : [], title = trailTitle(t), type = trailType(t);
  body.replaceChildren(h('h3', null, title), ...(t.name || t.ref ? [h('p', { class: 'muted' }, type)] : []), h('dl', { class: 'facts' }, trailFacts(t).filter((x) => hit || !x.none).flatMap((x) => [h('dt', null, x.name), h('dd', { class: x.none ? 'muted' : '' }, x.value)])),
    h('small', { class: 'muted' }, hit ? 'From OpenStreetMap, for dry summer conditions. It can be wrong or out of date.' : navigator.onLine ? 'Trail grades are available in BC and Alberta, and in areas you have saved.' : "This trail's grades aren't saved on this device. Save the area before you go."), ...[reportsLine(reports)].filter((x): x is HTMLElement => !!x),
    h('div', { class: 'row' }, reportButtons(reports, title, () => newReport({ at, name: title, way: hit?.id, trail: hit?.tags.name }))));
  mine.setLngLat(at); reveal(); // the text has changed size, so let it find room again
}
async function newWaypoint(at: number[]) { const s = await waypointForm({ id: uid(), kind: 'waypoint', name: '', created: Date.now(), visible: true, coords: [at] }); if (s) await putWaypoint(s); }
async function spotMenu(at: LngLat) {
  if (S.tool) return;
  const where = `${at[1].toFixed(5)}, ${at[0].toFixed(5)}`, el = h('p', { class: 'muted' }, '…');
  pop(at, h('h3', null, where), el, goTo(at), h('div', { class: 'row' }, btn('Drop waypoint', () => { popup?.remove(); newWaypoint(at); }, { icon: 'flag' }), btn('Rules here', () => { popup?.remove(); openRules(at); }, { icon: 'rules' }), at[0] < -122 && at[1] < 56 && btn('Tides', () => { popup?.remove(); tideDialog(at); }), btn('Wind', () => { popup?.remove(); openWind(at); }, { icon: 'wind' }), btn('Measure', () => { popup?.remove(); setTool({ kind: 'measure', pts: [at] }); }, { icon: 'ruler' }), btn('Copy', () => navigator.clipboard?.writeText(where).then(() => toast('Coordinates copied.')))));
  const e = await call('elevation', { at }).catch(() => NaN); el.textContent = Number.isFinite(e) ? `${mtr(e)} elevation` : 'Elevation not available here offline';
}
map.on('contextmenu', (e) => spotMenu([e.lngLat.lng, e.lngLat.lat]));
let hold = 0; map.on('touchstart', (e) => { clearTimeout(hold); if (e.points.length === 1) hold = window.setTimeout(() => spotMenu([e.lngLat.lng, e.lngLat.lat]), 600); }); for (const t of ['touchend', 'touchmove', 'touchcancel'] as const) map.on(t, () => clearTimeout(hold));
map.on('mousemove', (e) => { if (!S.drawing && map.isStyleLoaded()) map.getCanvas().style.cursor = map.queryRenderedFeatures(e.point, { layers: ['path', 'track', 'road-dirt', ...CLICKABLE.filter((l) => !/^(bc|ab)_land/.test(l))] }).length ? 'pointer' : ''; });
map.on('dragstart', () => { S.track = false; locateB.classList.remove('on'); });
let mv = 0; map.on('moveend', () => { clearTimeout(mv); mv = window.setTimeout(() => { const c = map.getCenter(); kvSet('view', { center: [c.lng, c.lat], zoom: map.getZoom() }); refreshOverlays(); if (S.tab === 'offline' && S.open && !S.dl) render(); }, 350); });

// ---------- measuring and wind ----------
let popIn = 0;
function setTool(t: Tool | null) {
  if (t && !S.tool) { popup?.remove(); S.drawing = false; if (phone()) S.open = false; render(); } S.tool = t; mapEl.classList.toggle('drawing', S.drawing || t?.kind === 'measure'); rulerB.classList.toggle('on', t?.kind === 'measure');
  settle(); drawTool(); drawHud();
}
function drawTool() {
  const t = S.tool, pt = (c: LngLat): GeoJSON.Feature => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } }); toolBar.hidden = !t; windPin?.remove(); windPin = undefined;
  const p = t?.kind === 'measure' ? t.pts : []; setData(map, 'measure', [...(p.length > 2 ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...p, p[0]]] } } as GeoJSON.Feature] : []), ...(p.length > 1 ? [line(p, {})] : []), ...p.map(pt)]);
  if (t?.kind !== 'wind') setData(map, 'wind', []); if (!t) return toolBar.replaceChildren();
  if (t.kind === 'measure') {
    const back = p.length > 2 ? dist(p[p.length - 1], p[0]) : 0, m = lineLength(p);
    return toolBar.replaceChildren(h('div', { class: 'stats', role: 'status' }, p.length < 2 ? h('p', null, p.length ? 'Tap the next point.' : 'Tap the map to start measuring.') : [stat(km(m), 'distance'), ...(p.length > 2 ? [stat(area(ringArea(p)), 'area inside'), stat(km(m + back), 'all the way round')] : [])]), p.length > 1 ? h('small', null, 'Straight lines on a flat map. Hills and bends make the real distance longer.') : '',
      h('div', { class: 'row' }, btn('Undo', () => setTool({ kind: 'measure', pts: p.slice(0, -1) }), { icon: 'undo', disabled: !p.length }), btn('Clear', () => setTool({ kind: 'measure', pts: [] }), { icon: 'trash', disabled: !p.length }), btn('Done', () => setTool(null), { class: 'pri' })));
  }
  windPin = new ml.Marker({ color: '#9a3412' }).setLngLat(t.at).addTo(map); const hours = t.wind ? ahead(t.wind) : [], x = hours[t.i], when = h('b', null), text = h('span', null), far = t.wind ? dist(t.wind.at, t.at) : 0, age = t.wind ? Date.now() - t.wind.fetched : 0;
  const show = (i: number) => { const q = hours[i]; t.i = i; if (!q) return; when.textContent = i ? new Date(q.t).toLocaleString(undefined, { weekday: 'short', hour: 'numeric' }) : 'Now'; text.textContent = `${q.speed < 2 ? 'Calm' : `From the ${compass(q.from)}, ${Math.round(q.speed)} km/h`}, gusts ${Math.round(q.gust)}`; arrow.style.rotate = `${q.from + 180}deg`; setData(map, 'wind', q.speed < 2 ? [] : [cone(t.at, q)]); };
  const arrow = icon('arrow'); arrow.classList.add('arrow');
  toolBar.replaceChildren(...(x ? [h('div', { class: 'blow', role: 'status' }, arrow, h('div', null, when, text)), h('input', { type: 'range', min: 0, max: hours.length - 1, step: 1, value: String(t.i), 'aria-label': 'Hour', oninput: (e: Event) => show(+(e.target as HTMLInputElement).value) }),
    h('small', null, `The shaded cone is where your scent is likely to drift. This is a forecast for the wider area${far > 2000 ? `, from a spot ${km(far)} away` : ''}, checked ${ago(t.wind!.fetched)}. Valleys, slopes and time of day bend the real wind, so check it on site.`), age > 432e5 && h('p', { class: 'err' }, icon('warn'), 'This forecast is old. Connect to get a new one.')]
    : [h('p', { role: 'status', class: t.err ? 'err' : 'muted' }, t.err ? icon('warn') : null, t.err ?? 'Getting the wind forecast…')]).filter((k): k is HTMLElement => !!k), h('div', { class: 'row' }, h('small', { class: 'gap' }, 'Tap the map to move it.'), btn('Done', () => setTool(null), { class: 'pri' })));
  show(t.i);
}
let windPin: ml.Marker | undefined;
async function openWind(at: LngLat) {
  const id = ++popIn, was = S.tool?.kind === 'wind' ? S.tool : null, hour = was?.wind && ahead(was.wind)[was.i]?.t; setData(map, 'wind', []); setTool({ kind: 'wind', at, i: 0 }); if (!was) map.easeTo({ center: at, zoom: Math.max(map.getZoom(), 13), offset: [0, -90] });
  const got = await windAt(at).then((wind) => ({ wind }), (e) => ({ err: e instanceof TypeError || (e as Error).name === 'TimeoutError' ? "The weather service can't be reached. Check your connection." : (e as Error).message }));
  if (id !== popIn || S.tool?.kind !== 'wind') return; const i = 'wind' in got && hour ? Math.max(0, ahead(got.wind).findIndex((h) => h.t === hour)) : 0; setTool({ kind: 'wind', at, i, ...got });
}

// ---------- search ----------
let sq = 0;
async function search(online = false) {
  const q = searchIn.value.trim(), id = ++sq; searchOut.hidden = q.length < 2; if (q.length < 2) return;
  const hits: { name: string; kind: string; at: LngLat }[] = [], c = parseCoords(q), k = q.toLowerCase(); if (c) hits.push({ name: `${c[1].toFixed(5)}, ${c[0].toFixed(5)}`, kind: 'Coordinates', at: c });
  for (const s of S.saved) if (s.name.toLowerCase().includes(k)) hits.push({ name: s.name, kind: s.kind === 'waypoint' && wpAbout(s) ? `Your waypoint · ${wpAbout(s)}` : s.kind === 'report' ? 'Trip report' : `Saved ${s.kind}`, at: s.coords[0].slice(0, 2) as LngLat });
  for (const f of local.get('poi') ?? []) if (hits.length < 14 && f.properties!.name?.toLowerCase().includes(k)) hits.push({ name: f.properties!.name, kind: POI_KINDS[f.properties!.kind].name, at: (f.geometry as GeoJSON.Point).coordinates as LngLat });
  hits.push(...(await call('search', { q }).catch(() => []))); let note = '';
  if (online) try {
    const m = map.getCenter(), vb = [m.lng - 3, m.lat + 2, m.lng + 3, m.lat - 2].map((v) => v.toFixed(2)).join(',');
    const r = await (await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&viewbox=${vb}&q=${encodeURIComponent(q)}`)).json(); hits.unshift(...r.map((x: any) => ({ name: x.display_name, kind: 'Online · © OpenStreetMap', at: [+x.lon, +x.lat] as LngLat }))); if (!r.length) note = 'Nothing found online either.';
  } catch { note = 'Online search is not reachable.'; }
  if (id !== sq) return;
  searchOut.replaceChildren(...hits.map((r) => h('button', { type: 'button', onclick: () => { searchOut.hidden = true; fly(r.at, 13); setTimeout(() => spotMenu(r.at), 400); } }, h('span', null, r.name), h('small', null, r.kind))),
    !hits.length ? h('p', { class: 'muted' }, note || 'Nothing found on this device.') : '', !online && navigator.onLine ? btn('Search online', () => search(true), { class: 'more', icon: 'search' }) : '');
}
let st = 0; searchIn.addEventListener('input', () => { clearTimeout(st); st = window.setTimeout(() => search(), 200); }); searchIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') search(navigator.onLine); if (e.key === 'Escape') searchOut.hidden = true; }); searchIn.addEventListener('focus', () => { if (searchIn.value) searchOut.hidden = false; });
document.addEventListener('pointerdown', (e) => { if (!(e.target as Element).closest?.('.search')) searchOut.hidden = true; });

// ---------- GPS ----------
let guide: ReturnType<Follower['update']> | null = null, spoken = -1;
const say = (t: string) => { if (!S.voice) return; if (native) native.say(t); else if ('speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance(t)); };
const gps = new Gps(() => {
  const f = gps.fix!; if (!document.hidden) { setData(map, 'me', [accuracyRing(f.at, f.acc), { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: f.at } }]); if (S.track) map.easeTo({ center: f.at, zoom: Math.max(map.getZoom(), 14), duration: 500 });
  if (gps.rec) setData(map, 'rec', gps.rec.coords.length > 1 ? [line(gps.rec.coords, {})] : []); }
  if (S.follow) {
    guide = S.follow.update(f.at, f.acc); if (guide.changed) { say(S.follow.offRoute ? 'You are off the route.' : 'Back on route.'); if (S.follow.offRoute) navigator.vibrate?.([300, 150, 300]); }
    const n = guide.next; if (n && !S.follow.offRoute && n.dist !== spoken && n.dist - S.follow.along < Math.max(40, f.speed * 12)) { spoken = n.dist; say(n.text); }
  } drawHud();
}, (m) => { toast(m); locateB.classList.remove('on'); drawHud(); }, () => toast('Recording. You can turn the screen off.'), () => !!S.follow);
function locate() { S.track = !S.track || !gps.fix; locateB.classList.toggle('on', S.track); gps.start(); if (S.track && gps.fix) map.easeTo({ center: gps.fix.at, zoom: Math.max(map.getZoom(), 14) }); }
async function toggleRec() {
  if (!gps.rec) { gps.record(); S.track = true; if (innerWidth < 800 && S.open) { S.open = false; render(); } /* the panel would cover the distance and time */ locateB.classList.add('on'); if (!native) toast('Recording. Keep the screen on: browsers stop GPS when the screen locks.'); return drawHud(); }
  const name = await ask('Finish this track?', 'Save track', `Track ${new Date(gps.rec.start).toLocaleDateString()}`, 'Cancel keeps recording.'); if (!name) return;
  const r = await gps.finish(); setData(map, 'rec', []); drawHud(); settle(); if (!r || r.coords.length < 2) return toast('Too short to save: no movement was recorded.');
  await put({ id: uid(), kind: 'track', name, created: r.start, visible: true, coords: r.coords, times: r.times, stats: { distance: r.distance, ...gainLoss(r.coords.map((c) => c[2] ?? NaN), 8), time: (r.times[r.times.length - 1] - r.times[0]) / 1000 } }); toast('Track saved.');
}
function startFollow(c: number[][], time: number, cues: RouteResult['cues'], name: string) { S.follow = new Follower(c, time, cues); S.followName = name; guide = null; spoken = -1; S.drawing = false; S.track = true; locateB.classList.add('on'); if (innerWidth < 800) S.open = false; gps.start(); gps.wake(); fit(boundsOf(c)); drawHud(); render(); }
function stopFollow() { S.follow = null; guide = null; if (!gps.rec || native) gps.sleep(); drawHud(); settle(); }
/** What to go back to after the bright sun colours. */
let before: Look = 'auto';
/** Brings the small panel back on a phone once nothing else needs the space. */
function settle() { if (phone() && !S.open && !gps.rec && !S.follow && !S.tool) { openTab(S.tab, 'peek'); render(); } }
function drawHud() {
  const f = gps.fix, r = gps.rec, F = S.follow; recB.classList.toggle('on', !!r); recB.setAttribute('aria-label', r ? 'Stop recording' : 'Record a track'); hud.hidden = (!r && !F) || !!S.tool; document.body.classList.toggle('busy', !!r || !!F); if (!r && !F) S.big = false; hud.classList.toggle('big', S.big); if (hud.hidden) return hud.replaceChildren();
  hud.replaceChildren(...[F && h('div', { class: F.offRoute ? 'guide off' : 'guide' }, h('div', null, h('b', null, !f ? 'Waiting for GPS…' : F.offRoute ? `Off route by ${km(F.away)}` : guide?.next ? guide.next.text : `Following ${S.followName}`), h('small', null, f && !F.offRoute && guide?.next ? `in ${km(guide.next.dist - F.along)}` : '')),
    iconBtn(S.voice ? 'Mute voice' : 'Unmute voice', S.voice ? 'sound' : 'mute', () => { S.voice = !S.voice; kvSet('voice', S.voice); toast(S.voice ? 'Voice on' : 'Voice off'); drawHud(); }), iconBtn('Stop following', 'close', stopFollow)),
  h('div', { class: 'stats' }, F && guide && stat(km(guide.left), 'to go'), F && guide && F.time > 0 && stat(dur(guide.timeLeft), 'time left'), r && stat(km(r.distance), 'recorded'), r && stat(dur((Date.now() - r.start) / 1000), 'elapsed'), f && stat(`${(f.speed * 3.600).toFixed(1)} km/h`, 'speed'), f?.ele !== undefined && stat(mtr(f.ele), 'elevation')),
  h('div', { class: 'row' }, r && btn('Finish', toggleRec, { class: 'stop', icon: 'stop' }), f && btn('Waypoint', () => newWaypoint(f.ele === undefined ? f.at : [...f.at, f.ele]), { icon: 'flag' }), h('span', { class: 'gap' }),
    iconBtn(S.look === 'sun' ? 'Normal colours' : 'Colours for bright sun', S.look === 'sun' ? 'moon' : 'sun', () => { if (S.look === 'sun') setLook(before); else { before = S.look; setLook('sun'); } }), iconBtn(S.big ? 'Show the map' : 'Large numbers', S.big ? 'down' : 'up', () => { S.big = !S.big; drawHud(); }))].filter((x): x is HTMLElement => !!x));
}
setInterval(() => { if (gps.rec) drawHud(); }, 15000);

// ---------- start ----------
const online = () => { net.textContent = navigator.onLine ? '' : 'Offline'; net.hidden = navigator.onLine; }; addEventListener('online', () => { online(); refreshOverlays(); }); addEventListener('offline', online); online(); render();
map.once('style.load', () => { drawTheme(); applyLayers(map, S.layers); });
map.on('load', async () => { if (innerWidth < 800) mapEl.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'); applyLayers(map, S.layers); drawSaved(); drawRegions(); tidesChanged(); await refreshOverlays(); if (S.plan.points.length) replan(); if (await gps.resume()) { toast('Recording resumed.'); drawHud(); } });
// ---------- first run ----------
/** Three short steps for somebody new: what they do, where they go, and a map to take along. */
function welcome() {
  let where: Major | undefined; const body = h('div', { class: 'steps3' }), d = h('dialog', { class: 'wide welcome' }, body) as HTMLDialogElement;
  const step = (n: number, title: string, text: string, ...kids: (HTMLElement | null | false)[]) => { body.replaceChildren(h('small', null, `Step ${n} of 3`), h('h2', { tabindex: -1 }, title), h('p', { class: 'muted' }, text), ...kids.filter((k): k is HTMLElement => !!k)); body.querySelector('h2')!.focus(); };
  const one = () => step(1, 'What do you do most?', 'This sets up the map. You can switch any time in Layers.', h('div', { class: 'picks' }, MODES.map((m) => h('button', { type: 'button', onclick: () => { Object.assign(S.layers, withMode(S.layers, m)); kvSet('layers', S.layers); useMode(m); applyLayers(map, S.layers); refreshOverlays(); render(); two(); } }, icon(m.icon), h('span', null, h('b', null, m.name), h('small', null, m.about))))), h('div', { class: 'row end' }, btn('Skip', () => d.close())));
  const two = () => { const pick = h('select', { 'aria-label': 'Region' }, h('option', { value: '' }, 'Choose a region'), (['BC', 'Alberta'] as const).map((p) => h('optgroup', { label: p }, MAJORS.filter((m) => m.prov === p && !m.whole).map((m) => h('option', { value: m.id }, m.name))))) as HTMLSelectElement; if (where) pick.value = where.id;
    step(2, 'Where do you usually go?', 'The map opens there.', pick, h('div', { class: 'row end' }, btn('Back', one), btn('Next', () => { where = MAJORS.find((m) => m.id === pick.value); if (where) fit(where.bbox); three(); }, { class: 'pri' }))); };
  const three = async () => {
    const i = where && (await netIndex().catch(() => null)), size = where && i ? `about ${mb(netSize(i, where.bbox).bytes + estimate(where.bbox, false, majorZoom(where)).bytes)}` : '', later = !native && !installed() && (TRIAL || /Android|iPhone|iPad/.test(navigator.userAgent)); // the installed copy keeps its own maps on some phones
    step(3, 'Take the map with you', 'Saved areas give you the map, trails and route planning with no signal.' + (TRIAL ? '' : ' Rules and zones are already in the app.'), where && !later ? h('p', null, `Save ${where.name} now? It is ${size || 'a large download'}, so use Wi-Fi and keep the app open until it finishes.`) : h('p', null, later ? (TRIAL ? 'This trial needs a signal. The Offline tab shows how to get the Android app, or save this one.' : 'Install the app first, then save your areas in it. The Offline tab shows how.') : 'Open the Offline tab when you know where you are going.'),
      h('p', { class: 'muted' }, 'Press and hold the map any time to drop a waypoint, check the rules, measure or see the wind.'), h('div', { class: 'row end' }, btn('Back', two), where && !later && btn('Not now', () => d.close()), where && !later ? btn('Save it', () => { d.close(); openTab('offline'); saveMajor(where!); }, { class: 'pri', icon: 'offline' }) : btn('Start', () => d.close(), { class: 'pri' })));
  };
  d.addEventListener('close', () => { d.remove(); kvSet('welcomed', true); }); document.body.append(d); d.showModal(); one();
}
if (!(await kvGet('welcomed', false))) { if (S.regions.length || S.saved.length || S.plan.points.length || (await kvGet('view', null))) await kvSet('welcomed', true); else { seen = VERSION; await kvSet('seenVersion', seen); welcome(); } }
if (newer(VERSION, seen)) { drawVer(true); toast(`Updated to version ${VERSION}. Tap the version number to see what's new.`); }
// ---------- Android app ----------
if (native) {
  const open = () => { const t = native!.incoming(); if (t) importFiles([new File([t], 'That file')]); };
  onNative('file', open); map.once('load', open);
  onNative('saved', () => { toast('File saved.'); afterSave?.(); afterSave = null; }); onNative('unsaved', () => (afterSave = null, toast("The file couldn't be saved."))); onNative('noapp', () => toast('No app on this phone can open that.'));
  onNative('back', () => {
    const d = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].pop(); if (d) { d.close(); return true; }
    if (!searchOut.hidden) { searchOut.hidden = true; return true; } if (popup?.isOpen()) { popup.remove(); return true; }
    if (S.drawing) { S.drawing = false; render(); return true; } if (S.tool) { setTool(null); return true; } if (S.big) { S.big = false; drawHud(); return true; }
    if (phone() && S.open && S.size !== 'peek') { setSize('peek'); return true; } if (phone() && S.open && S.tab !== 'plan') { openTab('plan', 'peek'); render(); return true; } return false;
  });
}
if (TRIAL) trialBar(toast, () => { openTab('offline'); render(); });
startInstall(() => { if (S.tab === 'offline' || S.tab === 'plan') render(); });
