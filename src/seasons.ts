import { db } from './db';
import type { AbFish } from './fresh';
import { covers, readFresh, readSalt, type FreshFile, type FreshRegion, type SaltArea, type SaltFile, type SaltGroup, type SaltLimit, type SaltRule } from './salt';
import { dfoPage } from './zones';

/* Hunting seasons from the law itself, and BC saltwater limits from the federal pages. See the scripts folder for how each file is made. */
export interface SeasonRow { s: string; t: string; /** who may hunt: general, archery, bow, youth or youth bow; bird marks Alberta's bird seasons */ k: string; /** first and last day as month * 100 + day */ d: [number, number]; u: number[]; draw?: 1; differ?: 1; day?: string; pos?: string; lim?: string; n?: string[] }
export interface SeasonFile { law: string; /** the date the published law is current to */ current: string; checked: string; /** last day these dates are known to cover */ until: string; /** unit ranges where big game may be hunted on Sundays */ sunday?: [number, number][]; /** animals left out of some units because the law copy and the rulebook in force differ */ changed?: { s: string; u: number[] }[]; rows: SeasonRow[] }
export interface Season { s: string; t: string; k: string; dates: [number, number][]; draw: boolean; differ: boolean; day?: string; pos?: string; lim?: string; notes: string[]; open: boolean; /** would be open, but not on this weekday */ dayOff: boolean; /** days until it opens, if that falls within what the file covers */ opens?: number }

const DAY = 864e5, MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const inSeason = ([a, b]: [number, number], md: number) => (a <= b ? md >= a && md <= b : md >= a || md <= b);
export const dayText = (md: number) => (md === 229 ? 'the end of Feb' : `${MONTHS[Math.floor(md / 100) - 1]} ${md % 100}`);
export const rangeText = ([a, b]: [number, number]) => (a === 101 && b === 1231 ? 'All year' : a === b ? dayText(a) : `${dayText(a)} to ${dayText(b)}`);
const md = (d: Date) => (d.getMonth() + 1) * 100 + d.getDate(), endOf = (iso: string) => new Date(`${iso}T23:59:59`);
export const expired = (f: { until: string }, now = new Date()) => now > endOf(f.until);

/** Every season in a unit, with what is open on the given day first, then the next to open. */
export function seasonsFor(file: SeasonFile, unit: number, now = new Date()): Season[] {
  const by = new Map<string, Season>(), today = md(now), wd = now.getDay(), left = Math.floor((+endOf(file.until) - +now) / DAY);
  const sundays = !file.sunday || file.sunday.some(([a, b]) => unit >= a && unit <= b);
  for (const r of file.rows) {
    if (!r.u.includes(unit)) continue;
    const key = JSON.stringify([r.s, r.t, r.k, r.draw, r.n, r.day, r.lim, r.differ]); let e = by.get(key);
    if (!e) by.set(key, (e = { s: r.s, t: r.t, k: r.k, dates: [], draw: !!r.draw, differ: !!r.differ, day: r.day, pos: r.pos, lim: r.lim, notes: r.n ?? [], open: false, dayOff: false }));
    e.dates.push(r.d);
    const weekdays = (r.n ?? []).some((x) => /Saturdays? or Sunday|Monday to Friday/.test(x)), banned = r.k !== 'bird' && ((wd === 0 && (!sundays || weekdays)) || (wd === 6 && weekdays));
    if (inSeason(r.d, today) && left >= 0) { if (banned) e.dayOff = true; else e.open = true; continue; }
    const start = new Date(now.getFullYear(), Math.floor(r.d[0] / 100) - 1, r.d[0] % 100); if (md(now) > r.d[0]) start.setFullYear(start.getFullYear() + 1);
    const wait = Math.round((+start - +new Date(now.getFullYear(), now.getMonth(), now.getDate())) / DAY); if (wait <= left) e.opens = Math.min(e.opens ?? Infinity, wait);
  }
  for (const e of by.values()) e.dates.sort((a, b) => ((a[0] + 500) % 1200) - ((b[0] + 500) % 1200)); // July first, so a season reads fall to spring
  const order = (e: Season) => (e.open ? 0 : e.dayOff ? 1 : e.opens !== undefined ? 2 + e.opens / 400 : 4);
  return [...by.values()].sort((a, b) => order(a) - order(b) || a.s.localeCompare(b.s));
}

const files = new Map<string, Promise<unknown>>();
function bundled<T>(name: string): Promise<T> {
  let p = files.get(name); if (!p) { p = fetch(`data/${name}.json`).then((r) => { if (!r.ok) throw new Error(`${name} is missing`); return r.json(); }); p.catch(() => files.delete(name)); files.set(name, p); }
  return p as Promise<T>;
}
export const loadSeasons = (prov: 'ab' | 'bc') => bundled<SeasonFile>(`seasons_${prov}`);
/** BC management unit 7-58 is stored as 758. */
export const muNumber = (mu: string) => { const [r, n] = mu.split('-'); return +r * 100 + +n; };

// ---------- saltwater ----------
const FRESH = 3 * 36e5; interface Kept { at: number; area: SaltArea }
/** Netlify's link to the fisheries site drops more than half of requests at random, within a second, so ask again a few times. */
export const freshPage = (page: number, tries?: number, wait?: number) => fromDfo(`dfo/a-s${page}-eng.html`, tries, wait);
async function fromDfo(path: string, tries = 8, wait = 1500): Promise<string> {
  if (__TRIAL__) throw new Error('The trial is on a host that cannot pass requests on, so it shows the copy it came with');
  for (let i = 1; ; i++) {
    const r = await fetch(path, { signal: AbortSignal.timeout(25000) }); if (r.ok) return r.text();
    if (r.status < 500 || i >= tries) throw new Error(String(r.status)); await new Promise((f) => setTimeout(f, wait));
  }
}
/** The newest copy of an area's limits: from the government page when online, otherwise the last one seen here or the one that came with the app. */
export async function loadSalt(tidal: number, onNewer?: (a: SaltArea) => void): Promise<SaltArea | null> {
  const page = dfoPage(tidal), key = `salt:${page}`, d = await db(), kept = (await d.get('kv', key)) as Kept | undefined;
  const ours = (await bundled<SaltFile>('salt').catch((): SaltFile => ({ areas: {} }))).areas[page], have = kept && (!ours || kept.area.fetched >= ours.fetched) ? kept.area : ours ?? null;
  if (navigator.onLine && !(kept && Date.now() - kept.at < FRESH)) {
    const live = freshPage(page).then(async (t) => { const area = readSalt(t, new Date().toLocaleDateString('en-CA'), page); await d.put('kv', { at: Date.now(), area } satisfies Kept, key); return area; });
    if (!have) return live.catch(() => null);
    live.then((a) => onNewer?.(a), () => {}); // the copy we have stays, with its date
  }
  return have;
}
export const loadAbFish = () => bundled<AbFish>('fish_ab');
/** BC freshwater salmon limits for a region, kept and refreshed the same way. */
export async function loadFresh(page: string, onNewer?: (r: FreshRegion) => void): Promise<FreshRegion | null> {
  const key = `fresh:${page}`, d = await db(), kept = (await d.get('kv', key)) as { at: number; region: FreshRegion } | undefined;
  const ours = (await bundled<FreshFile>('fresh').catch((): FreshFile => ({ regions: {} }))).regions[page], have = kept && (!ours || kept.region.fetched >= ours.fetched) ? kept.region : ours ?? null;
  if (navigator.onLine && !(kept && Date.now() - kept.at < FRESH)) {
    const live = fromDfo(`dfo-fresh/region${page}-eng.html`).then(async (t) => { const region = readFresh(t, new Date().toLocaleDateString('en-CA'), page); await d.put('kv', { at: Date.now(), region }, key); return region; });
    if (!have) return live.catch(() => null);
    live.then((r) => onNewer?.(r), () => {});
  }
  return have;
}
export interface SaltLine { rule: SaltRule; closures: SaltLimit[]; limits: SaltLimit[] }
export interface SaltView { name: string; updated: string; open: SaltLine[]; release: SaltLine[]; closed: SaltLine[]; /** bivalves have no open or closed status of their own */ plain: SaltLine[]; /** rules for the whole group */ shared: SaltLimit[]; /** closures at named places that aren't on the map */ places: SaltLimit[] }
export function saltView(g: SaltGroup, tidal: number, sub?: string): SaltView {
  const here = (a: string) => covers(a, tidal, sub), names = new Set(g.rules.map((r) => r.s));
  const limits = g.limits.filter((l) => here(l.a) !== false), v: SaltView = { name: g.name, updated: g.updated, open: [], release: [], closed: [], plain: [], shared: [], places: [] };
  for (const l of limits) if (l.type === 'Closed' && here(l.a) === undefined) v.places.push(l); else if (!names.has(l.s)) v.shared.push(l);
  for (const rule of g.rules) {
    if (here(rule.a) === false) continue;
    const mine = limits.filter((l) => l.s === rule.s && !v.places.includes(l)), shut = (l: SaltLimit) => l.type === 'Closed';
    (rule.status === 'Open' ? v.open : rule.status === 'Closed' ? v.closed : rule.status ? v.release : v.plain).push({ rule, closures: mine.filter(shut), limits: mine.filter((l) => !shut(l)) });
  }
  return v;
}
