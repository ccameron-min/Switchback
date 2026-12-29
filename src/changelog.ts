import { PROJECT, VERSION } from './project';
import { btn, h, icon } from './ui';

/*
 * What changed in each version, newest first. It ships with the app, so it reads the same with no signal, in the browser and on
 * Android. Add an entry here for every version: a test fails when the newest one isn't the version in package.json.
 */
export interface Release { v: string; /** the day it came out */ date: string; about: string; /** what is new, and a short explanation */ news: [string, string][]; /** something to be careful about */ care?: string }
export const RELEASES: Release[] = [
  { v: '0.7.1', date: '2026-12-29', about: 'Trails in BC provincial parks, and this list.', news: [
    ['BC park trails', 'About 1,400 km of trails in and around BC provincial parks that the main map lacks, mostly from federal topographic maps. They are the faint lines in the Official trails layer.'],
    ["What's new", 'The version number in the search bar opens this list. A dot on it means the app was updated.'],
  ], care: 'The park trails come from map data as old as 1951. Some will be overgrown, moved or gone, and many do not connect to a mapped road or trail.' },
  { v: '0.7.0', date: '2026-12-29', about: 'More trails, from government lists.', news: [
    ['Official trails', 'About 12,400 km of BC, Alberta and Parks Canada trails that the main map lacks. Blue ones are named for winter use.'],
    ['Routes use them', 'Where nothing better is mapped, a route can follow an official trail, and tells you how much of it that is.'],
    ['Search', 'Official trails come up by name.'],
  ], care: 'Official trails have not been confirmed on the ground. Some are faint, overgrown or closed.' },
  { v: '0.6.0', date: '2026-12-27', about: 'Paddling.', news: [
    ['Canoe and kayak routes', 'Plan along lakes and rivers with portages worked in. Routes stay out of mapped waterfalls, dams and weirs.'],
    ['Rapids, dams and launches', 'A new layer that is built in and works offline.'],
    ['River levels', 'About 870 government gauges with the level, the flow and whether it is rising or falling.'],
    ['Paddle mode', 'Turns the paddling layers on together, in Layers.'],
  ], care: "Paddling routes are for planning only. They can't see logjams, unmapped rapids, today's water level or wind." },
  { v: '0.5.0', date: '2026-12-27', about: 'Trail details, trip reports, sightings and climbing.', news: [
    ['Trail details', 'Tap a trail or road for its difficulty, visibility, surface and 4WD grade in plain words.'],
    ['Trip reports', 'Rate a trail, with the date, conditions and a comment. Reports stay on your device until you share them.'],
    ['Sightings', 'Big game, birds, fish and mushrooms, from iNaturalist.'],
    ['Climbing areas', 'The number of climbs and their grades, from OpenBeta.'],
  ] },
  { v: '0.4.1', date: '2026-12-22', about: 'Private feedback.', news: [['Send feedback', 'Opens a private form with your text filled in. It needs no account.']] },
  { v: '0.4.0', date: '2026-12-22', about: 'A new look, photos, wind, measuring and backups.', news: [
    ['New look', 'A panel you can drag, one-tap map modes, shorter answers in Rules, and night and bright sun colours.'],
    ['Photos on waypoints', 'Kept on your device.'],
    ['Hunting wind', 'Hourly direction and speed, with a cone showing where your scent is likely to drift.'],
    ['Measure', 'Distance and area on the map.'],
    ['Back up and restore', 'One file with your waypoints, photos, routes, tracks and settings.'],
  ] },
  { v: '0.3.0', date: '2026-12-20', about: 'The first Android version.', news: [
    ['Android app', 'Records your track with the screen off. The app, rules, trail network and land boundaries are built in.'],
    ['GPX files', 'Share and save them, and open them from other apps.'],
  ] },
];

/** Whether version a came after b. Anything that isn't a version counts as oldest. */
export function newer(a: string, b: string) { const n = (v: string) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : [-1, 0, 0]), x = n(a), y = n(b), i = x.findIndex((k, j) => k !== y[j]); return i >= 0 && x[i] > y[i]; }
const day = (d: string) => new Date(`${d}T12:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

/** All versions. The ones that came out since `seen` start open, or just the newest. */
export function whatsNew(seen = '') {
  const from = seen && newer(VERSION, seen) ? seen : RELEASES[1].v;
  const d = h('dialog', { class: 'wide news' }, h('form', { method: 'dialog' }, h('h2', { tabindex: -1 }, "What's new"), h('p', { class: 'muted' }, `You have version ${VERSION}${__TRIAL__ ? ', the browser trial' : ''}.`),
    ...RELEASES.map((r) => h('details', { open: newer(r.v, from) }, h('summary', null, h('b', null, r.v), h('span', null, r.about, h('small', null, day(r.date))), icon('down')),
      h('ul', null, r.news.map(([name, text]) => h('li', null, h('b', null, `${name}: `), text))), r.care && h('p', { class: 'muted' }, r.care))),
    PROJECT.source && h('p', null, h('a', { href: `${PROJECT.source}/releases`, target: '_blank', rel: 'noopener' }, 'See all versions on GitHub')),
    h('div', { class: 'row end' }, btn('Close', () => d.close(), { class: 'pri' })))) as HTMLDialogElement;
  d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal(); d.querySelector('h2')!.focus(); d.scrollTop = 0;
}
