import type { Saved } from './db';

/** What a waypoint marks. `sym` is the symbol name Garmin and most GPX apps know. */
export const WP_TYPES: Record<string, { name: string; icon: string; color: string; sym: string }> = {
  camp: { name: 'Camp', icon: 'tent', color: '#1d7a46', sym: 'Campground' }, water: { name: 'Water', icon: 'drop', color: '#1769aa', sym: 'Drinking Water' },
  cabin: { name: 'Cabin', icon: 'hut', color: '#7c4a21', sym: 'Lodge' }, parking: { name: 'Parking', icon: 'parking', color: '#334155', sym: 'Parking Area' },
  gate: { name: 'Gate', icon: 'gate', color: '#9a6b00', sym: 'Gate' }, hazard: { name: 'Hazard', icon: 'hazard', color: '#b91c1c', sym: 'Danger Area' },
  view: { name: 'Viewpoint', icon: 'eye', color: '#6d4aa8', sym: 'Scenic Area' }, game: { name: 'Game sign', icon: 'paw', color: '#8a3b12', sym: 'Animal Tracks' },
  stand: { name: 'Stand or blind', icon: 'aim', color: '#4d5d1a', sym: 'Tree Stand' }, fish: { name: 'Fishing spot', icon: 'fish', color: '#0e7490', sym: 'Fishing Area' },
  launch: { name: 'Boat launch', icon: 'boat', color: '#1e4fa3', sym: 'Boat Ramp' },
};
export const ACTIVITIES: Record<string, string> = {
  hike: 'Hiking and backpacking', '4x4': '4x4 and ATV', hunt: 'Hunting', fish: 'Fishing', paddle: 'Paddling and boating',
  bike: 'Biking', snowmobile: 'Snowmobiling', ski: 'Skiing and snowshoeing', travel: 'Road trips',
};
/** Filter value for waypoints with no activity. */
export const UNTAGGED = 'none';

const own = (o: object, k: unknown): k is string => typeof k === 'string' && Object.hasOwn(o, k);
export const cleanType = (t?: string | null) => (own(WP_TYPES, t) ? t : undefined);
/** Known activities only, each once. Undefined when there are none. */
export const cleanTags = (t: readonly string[] = []) => { const l = [...new Set(t)].filter((x) => own(ACTIVITIES, x)); return l.length ? l : undefined; };
export const typeFromSym = (sym?: string) => Object.keys(WP_TYPES).find((k) => WP_TYPES[k].sym.toLowerCase() === sym?.toLowerCase());

const keys = (s: Saved) => (s.tags?.length ? s.tags : [UNTAGGED]);
/** How many waypoints each activity has, in menu order. */
export function tagCounts(list: Saved[]): [string, string, number][] {
  return [...Object.entries(ACTIVITIES), [UNTAGGED, 'No activity']].map(([k, n]): [string, string, number] => [k, n, list.filter((s) => s.kind === 'waypoint' && keys(s).includes(k)).length]).filter((x) => x[2]);
}
/** The chosen filters that still match something. A filter whose last waypoint is gone must not hide the rest. */
export const liveFilter = (list: Saved[], chosen: string[]) => { const used = tagCounts(list).map((x) => x[0]); return chosen.filter((c) => used.includes(c)); };
/** Waypoints with any of the chosen activities. No choice shows all. */
export const matches = (s: Saved, live: string[]) => s.kind !== 'waypoint' || !live.length || keys(s).some((k) => live.includes(k));
