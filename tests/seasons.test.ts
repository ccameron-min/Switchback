import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { covers, readSalt, type SaltFile } from '../src/salt';
import { freshDates, freshKey, freshKind, freshToday, PARKS, watersNear, type AbFish } from '../src/fresh';
import { readFresh, type FreshFile } from '../src/salt';
import { expired, freshPage, inSeason, muNumber, rangeText, saltView, seasonsFor, type SeasonFile } from '../src/seasons';

const read = <T>(f: string): T => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8'));
const ab = read<SeasonFile>('seasons_ab'), salt = read<SaltFile>('salt').areas, on = (d: string) => new Date(`${d}T12:00`);
const open = (u: number, d: string) => seasonsFor(ab, u, on(d)).filter((e) => e.open).map((e) => `${e.s}|${e.t}|${e.k}|${e.draw}`);

describe('hunting seasons', () => {
  it('handles seasons that run past New Year', () => {
    expect(inSeason([1101, 131], 1225)).toBe(true); expect(inSeason([1101, 131], 131)).toBe(true); expect(inSeason([1101, 131], 201)).toBe(false); expect(inSeason([201, 229], 228)).toBe(true);
  });
  it('matches entries read by hand from the regulation', () => {
    // Table 1E, 1C, 1A, 1D and 6
    expect(open(512, '2026-09-01')).toContain('White-tailed deer|Antlered and Antlerless|general|false');
    expect(open(512, '2026-08-31')).toContain('White-tailed deer|Antlered and Antlerless|archery|false');
    expect(open(318, '2026-09-23')).toContain('Elk|Antlered|archery|false'); expect(open(318, '2026-09-25')).not.toContain('Elk|Antlered|general|false');
    expect(open(102, '2026-11-04')).toContain('White-tailed deer|Antlered|general|false'); expect(open(102, '2026-11-09')).not.toContain('White-tailed deer|Antlered|general|false');
    expect(open(440, '2026-09-10')).toContain('Mountain goat||general|true');
    expect(open(300, '2027-01-15')).toContain('Ruffed Grouse||bird|false'); expect(open(300, '2027-01-16')).not.toContain('Ruffed Grouse||bird|false');
  });
  it('closes big game on Sundays where the law does, and leaves birds alone', () => {
    const sun = seasonsFor(ab, 110, on('2026-11-08')), bird = sun.filter((e) => e.k === 'bird' && e.open);
    expect(sun.filter((e) => e.k !== 'bird' && e.open)).toEqual([]); expect(bird.length).toBeGreaterThan(0);
    expect(seasonsFor(ab, 318, on('2026-11-08')).some((e) => e.s === 'White-tailed deer' && e.open)).toBe(true);
  });
  it('flags dates the printed guide disagrees with', () => { expect(seasonsFor(ab, 150, on('2026-12-22')).find((e) => e.differ)?.open).toBe(true); });
  it('says nothing is open once the dates run out', () => { expect(expired(ab, on('2027-07-01'))).toBe(true); expect(seasonsFor(ab, 512, on('2027-09-05')).filter((e) => e.open || e.opens !== undefined)).toEqual([]); });
});

describe('BC hunting seasons', () => {
  const bc = read<SeasonFile>('seasons_bc'), at = (mu: string, d: string) => seasonsFor(bc, muNumber(mu), on(d)).filter((e) => e.open).map((e) => `${e.s}|${e.t}|${e.k}`), left = (mu: string) => bc.changed!.filter((c) => c.u.includes(muNumber(mu))).map((c) => c.s);
  it('matches entries read by hand from the regulation', () => {
    expect(at('1-5', '2026-12-10')).toContain('Mule deer|Bucks|general'); expect(at('1-5', '2026-12-11')).not.toContain('Mule deer|Bucks|general');
    expect(at('2-16', '2026-12-20')).toContain('Mule deer|Either sex|bow'); expect(at('2-5', '2026-12-20').some((x) => x.startsWith('Mule'))).toBe(false);
    expect(at('4-25', '2026-09-05')).toContain('Elk|Bulls|bow'); expect(at('4-25', '2026-09-05')).not.toContain('Elk|Bulls with 6 points or more on one antler|general');
    expect(at('7-2', '2026-11-05')).toContain('Moose|Bulls (2 points or fewer on one antler)|general'); expect(at('8-10', '2026-09-20')).toContain('Mule deer|Bucks|youth');
    expect(at('1-1', '2027-02-10')).toContain('Canada and cackling geese||general'); expect(at('1-1', '2027-02-09')).not.toContain('Canada and cackling geese||general');
  });
  it('leaves out an animal wherever the law copy and the rulebook differ', () => {
    expect(left('3-20')).toContain('White-tailed deer'); expect(left('1-5')).toEqual([]);
    for (const c of bc.changed!) expect(bc.rows.filter((r) => r.s === c.s && r.u.some((u) => c.u.includes(u))), c.s).toEqual([]);
  });
  it('gives the smaller grouse limit on Haida Gwaii', () => { const lim = (mu: string) => seasonsFor(bc, muNumber(mu), on('2026-10-01')).find((e) => e.s === 'Ruffed grouse' && e.k === 'general')?.day; expect([lim('6-12'), lim('6-11')]).toEqual(['5', '10']); });
  it('covers the mapped units and says all year', () => {
    const ids = new Set([...readFileSync('public/data/bc_wmu.json', 'utf8').matchAll(/"WILDLIFE_MGMT_UNIT_ID":"([\d-]+)"/g)].map((m) => m[1])), has = new Set(bc.rows.flatMap((r) => r.u));
    expect([...ids].filter((m) => !has.has(muNumber(m))).sort()).toEqual(['2-1', '3-45', '5-16', '7-1']); expect(rangeText([101, 1231])).toBe('All year'); expect(expired(bc, on('2027-07-01'))).toBe(true);
  });
});

describe('saltwater limits', () => {
  it('reads area lists', () => {
    expect(covers('19-1 to 19-4', 19, '19-3')).toBe(true); expect(covers('19-1 to 19-4', 19, '19-5')).toBe(false); expect(covers('19-1 to 19-4', 19)).toBeUndefined();
    expect(covers('9-1 to 9-4,9-10 to 9-12 and 109', 109, '109-1')).toBe(true); expect(covers('11-1,11-2 and 111', 11, '11-3')).toBe(false); expect(covers('2,102,130,142', 142)).toBe(true);
    expect(covers('Coastwide', 5)).toBe(true); expect(covers('Ogden Point', 19, '19-1')).toBeUndefined();
  });
  it('drops no species: what a subarea leaves out is listed for other subareas only', () => {
    for (const [n, a] of Object.entries(salt)) for (const g of a.groups) {
      const v = saltView(g, +n, `${n}-1`), shown = new Set([...v.open, ...v.release, ...v.closed, ...v.plain].map((x) => x.rule));
      for (const r of g.rules) expect(shown.has(r), `${n} ${r.s} ${r.a}`).toBe(covers(r.a, +n, `${n}-1`) !== false);
      expect(g.rules.filter((r) => covers(r.a, +n) === false && covers(r.a, +n + 100) === false && !(+n === 21 && covers(r.a, 22))), `${n} ${g.name}`).toEqual([]);
    }
  });
  it('splits chinook by subarea and keeps closures', () => {
    const g = salt[19].groups[0], size = (s: string) => saltView(g, 19, s).open.find((x) => x.rule.s.startsWith('Chinook'))?.rule.size;
    expect([size('19-3'), size('19-8')]).toEqual(['45cm', '62cm']);
    expect(saltView(salt[19].groups[3], 19, '19-1').places.some((l) => l.a === 'Ogden Point')).toBe(true);
  });
  it('has every area on the coast', () => { expect(Object.keys(salt).map(Number)).toEqual([...Array(21).keys()].map((i) => i + 1).concat([23, 24, 25, 26, 27, 28, 29])); });
  it('asks again when the link drops, but not for ever', async () => {
    const reply = (...codes: number[]) => { const f = vi.fn(async () => new Response('page', { status: codes.length > 1 ? codes.shift()! : codes[0] })); vi.stubGlobal('fetch', f); return f; };
    reply(502, 502, 200); expect(await freshPage(19, 8, 0)).toBe('page');
    const down = reply(502); await expect(freshPage(19, 3, 0)).rejects.toThrow('502'); expect(down).toHaveBeenCalledTimes(3);
    const gone = reply(404); await expect(freshPage(19, 3, 0)).rejects.toThrow('404'); expect(gone).toHaveBeenCalledTimes(1); vi.unstubAllGlobals();
  });
  it('refuses a page it does not understand', () => { expect(() => readSalt('<h1>Service unavailable</h1>', '2026-12-20', 19)).toThrow(); expect(() => readSalt('<h1>BC tidal area 19 - X: Recreational fishing limits, openings and closures</h1><h2>Salmon</h2>', '2026-12-20', 19)).toThrow(); });
});

describe('freshwater fishing', () => {
  const fresh = read<FreshFile>('fresh').regions, ab = read<AbFish>('fish_ab'), keep = (k: string, d: string) => freshToday(fresh[k], on(d)).filter((w) => w.keep.length).map((w) => w.w);
  it('sends each management unit to its salmon page', () => { expect([freshKey('1', '1-5'), freshKey('5', '5-8'), freshKey('5', '5-12'), freshKey('7A', '7-10'), freshKey('5'), freshKey()]).toEqual(['1', '5b', '5a', '7', undefined, undefined]); });
  it('reads dates and limits in the words the department uses', () => {
    expect([freshDates('Sept 1 to Dec 31'), freshDates('July 1 to Mar 31'), freshDates('Apr 1 until further notice'), freshDates('To be determined')]).toEqual([[901, 1231], [701, 331], [401, 331], undefined]);
    expect(['4 hatchery-marked per day', '4 per day, none over 50 cm', '2 per day, hatchery marked only', 'No fishinf for chinook', '0 per day', 'Non-retention', 'Open for salmon catch and release', 'Bait ban', 'Fly-fishing only'].map(freshKind)).toEqual(['keep', 'keep', 'keep', 'closed', 'closed', 'release', 'release', 'rule', 'rule']);
    for (const r of Object.values(fresh)) for (const x of r.rows) expect(freshDates(x.d) || x.d === 'To be determined', `${r.title} ${x.w} ${x.d}`).toBeTruthy();
  });
  it('matches entries read by hand from the pages', () => {
    const cow = (d: string) => freshToday(fresh['1'], on(d)).find((w) => w.w === 'Cowichan River')!, names = (l: { s: string; a: string }[]) => l.map((x) => `${x.s} ${x.a.slice(0, 12)}`);
    expect(names(cow('2026-12-20').keep)).toEqual(['Coho from 66 Mile', 'Chum from 66 Mile', 'Coho from the whi', 'Chum from the whi']); expect(names(cow('2026-11-10').keep)).toEqual(['Coho from 66 Mile', 'Chum from 66 Mile']); expect(names(cow('2026-11-10').closed)).toEqual(['All from the whi']);
    const skeena = freshToday(fresh['6'], on('2026-02-01')).find((w) => /section "B\(i\)"/.test(w.w))!; expect(skeena.keep).toEqual([]); expect(skeena.closed.map((x) => x.l)).toContain('No fishing for salmon');
    for (const r of Object.values(fresh)) for (const w of freshToday(r, on('2026-09-10'))) expect([...w.keep, ...w.release, ...w.closed, ...w.rule].some((x) => /determined/i.test(x.l + x.d))).toBe(false);
    expect(keep('1', '2026-12-20')).not.toContain('Comox Lake'); expect(keep('4', '2026-08-01')).toEqual([]); expect(fresh['4'].rest).toMatch(/no fishing for salmon/);
    expect(fresh['6'].rest).toMatch(/F\. Fraser River Watershed - There is no fishing for salmon/); expect(fresh['6'].rows.filter((x) => /section "C"/.test(x.w)).map((x) => x.s)).toEqual(['Coho', 'Coho', expect.any(String)]);
  });
  it('refuses a page that has changed shape', () => {
    const page = (t: string) => `<main><h1>Region 3 - Thompson-Nicola: Recreational salmon fishing</h1><p>There is no fishing for salmon in Region 3 except here.</p>${t}<time property="dateModified">2026-08-14</time></main>`, head = '<tr><th>Waters</th><th>Specific area</th><th>Species</th><th>Dates</th><th>Limits/Gear</th></tr>';
    expect(readFresh(page(`<table>${head}<tr><td rowspan="2">A River</td><td></td><td>Coho</td><td>Sep 1 to Oct 1</td><td>1 per day</td></tr><tr><td></td><td>Pink</td><td>Sep 1 to Oct 1</td><td>2 per day</td></tr></table>`), '2026-12-20', '3').rows.map((x) => x.w + x.s)).toEqual(['A RiverCoho', 'A RiverPink']);
    for (const bad of ['', '<table><tr><th>Waters</th><th>Limits</th></tr></table>', `<table>${head}<tr><td>A River</td><td></td><td>Coho</td></tr></table>`]) expect(() => readFresh(page(bad), '2026-12-20', '3')).toThrow();
    expect(() => readFresh(page(''), '2026-12-20', '2')).toThrow();
  });
  it('finds Alberta waters with their own rules, and holds no limits copied from the guide', () => {
    const near = watersNear(ab, [-114.47, 49.63]); expect(near[0].w).toMatchObject({ z: 'ES1' }); expect(near.map((x) => x.w.n)).toContain('Crowsnest River'); expect(watersNear(ab, [-123, 49])).toEqual([]);
    expect(new Set(ab.waters.flatMap((w) => Object.keys(w)))).toEqual(new Set(['n', 'z', 'p', 'a'])); expect(ab.waters.every((w) => w.p >= 32 && w.p <= 92)).toBe(true);
  });
  it('has a park entry for every mapped national park', () => {
    for (const [, id] of readFileSync('public/data/natparks.json', 'utf8').matchAll(/"adminAreaId":"(\w+)"/g)) expect(PARKS[id], id).toBeTruthy();
    const open = (id: string, md: number) => PARKS[id].rows!.filter((r) => r.d.some((d) => inSeason(d, md))).length; expect([open('BANF', 1220), open('JASP', 1220), open('WATE', 1220), open('BANF', 715)]).toEqual([1, 3, 0, 6]); expect(PARKS.YOHO.shut).toMatch(/closed to fishing/);
  });
});
