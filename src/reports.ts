import type { Saved } from './db';
import { sameTrail } from './trail';
import type { LngLat } from './geo';

/*
 * Trip reports are saved items of their own, so they can be shared, backed up and deleted like the rest. They stay on the device until
 * their owner shares them. One that comes in from somebody else keeps its id, so getting it twice never makes a copy.
 */
export interface Report {
  stars: number; /** day of the trip, YYYY-MM-DD */ date: string; /** keys of CONDITIONS */ cond?: string[]; by?: string; /** written on this device */ mine?: boolean; /** last change by its writer */ edited: number;
  /** what it is about: a mapped trail, by OpenStreetMap number and name, or a saved route or track */ way?: number; trail?: string; item?: string;
}
export type ReportItem = Saved & { report: Report };
export const CONDITIONS: Record<string, string> = {
  good: 'Good shape', dry: 'Dry', mud: 'Muddy', snow: 'Snow or ice', trees: 'Fallen trees', overgrown: 'Overgrown', washout: 'Washed out', water: 'High water crossing', rough: 'Rough for vehicles', gate: 'Gated or closed', bugs: 'Lots of bugs', busy: 'Busy',
};
export const isReport = (s: Saved): s is ReportItem => s.kind === 'report' && !!s.report;
export const starText = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);
export const condText = (r: Report) => (r.cond ?? []).map((c) => CONDITIONS[c]).join(', ');
export const validDay = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;

const words = (v: unknown, max: number) => (typeof v === 'string' && v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max)) || undefined;
/** Reports come from other people's files, so nothing is kept that isn't expected. */
export function cleanReport(x: any): Report | undefined {
  if (!x || !Number.isInteger(x.stars) || x.stars < 1 || x.stars > 5 || !validDay(x.date)) return undefined;
  const cond = Array.isArray(x.cond) ? [...new Set<string>(x.cond)].filter((c) => typeof c === 'string' && Object.hasOwn(CONDITIONS, c)) : [];
  const r: Report = { stars: x.stars, date: x.date, edited: Number.isFinite(x.edited) ? Math.min(x.edited, Date.now()) : 0 }, by = words(x.by, 60), trail = words(x.trail, 200);
  if (cond.length) r.cond = cond; if (by) r.by = by; if (trail) r.trail = trail; if (x.mine === true) r.mine = true;
  if (Number.isSafeInteger(x.way) && x.way > 0) r.way = x.way; if (typeof x.item === 'string' && /^[\w-]{1,64}$/.test(x.item)) r.item = x.item;
  return r;
}
const newest = (a: ReportItem, b: ReportItem) => b.report.date.localeCompare(a.report.date) || b.report.edited - a.report.edited;
export const allReports = (list: Saved[]) => list.filter(isReport).sort(newest);
export const reportsOf = (list: Saved[], item: string) => allReports(list).filter((s) => s.report.item === item);
export const reportsOn = (list: Saved[], hit: { name?: string; ways: number[]; at: LngLat }) => allReports(list).filter((s) => !s.report.item && sameTrail(hit, s.report, s.coords[0]));
export const average = (l: ReportItem[]) => l.reduce((a, s) => a + s.report.stars, 0) / l.length;
export const byText = (r: Report) => (r.mine ? 'You' : r.by ?? 'Someone else');
/** Rating, conditions and comment, for a message or for apps that don't know about reports. */
export const reportText = (s: ReportItem) => [`${starText(s.report.stars)} ${s.report.stars} of 5, ${s.report.date}${s.report.by ? `, by ${s.report.by}` : ''}`, condText(s.report), s.note].filter(Boolean).join('\n');

/**
 * What an import adds. Items get new ids, as always, and reports about them follow. A report that is already here is only replaced by
 * a later version, and never when it was written on this device.
 */
export function takeIn(have: Saved[], got: Saved[], fresh: () => string) {
  const ids = new Map<string, string>(), here = new Map(have.map((s) => [s.id, s])), put = new Map<string, Saved>(); let same = 0;
  for (const s of got) if (!isReport(s)) { const id = fresh(), was = s.id.replace(/-1$/, ''); ids.set(was, ids.get(was) ?? id); put.set(id, { ...s, id }); } // a trip goes out as days, and its reports belong to the first
  for (const s of got) if (isReport(s)) {
    const old = here.get(s.id), was = s.report.item; if (old && (!isReport(old) || old.report.mine || old.report.edited >= s.report.edited)) { same++; continue; }
    const item = (old && isReport(old) && old.report.item) || (was && ids.get(was)) || undefined, { mine: _, ...r } = s.report; put.set(s.id, { ...s, visible: old?.visible ?? true, created: old?.created ?? s.created, report: { ...r, item } });
  }
  return { put: [...put.values()], same };
}
/** Items plus your own reports about them. Other people's reports are theirs to pass on, so those only go out when picked on their own. */
export const withReports = (items: Saved[], all: Saved[]) => [...items, ...items.flatMap((i) => reportsOf(all, i.id).filter((r) => r.report.mine && !items.includes(r)))];
