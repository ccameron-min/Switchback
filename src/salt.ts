/*
 * BC saltwater limits and openings, read from the federal fisheries pages (one page per management area).
 * The same reader runs in the app, for a fresh copy when online, and in scripts/salt.mjs, for the copy shipped with the app.
 * It keeps the department's own words: nothing here decides that something is open.
 */
export interface SaltRule { s: string; /** areas it covers, as printed */ a: string; size?: string; gear: string; limit: string; status?: string }
export interface SaltLimit { s: string; a: string; type: string; text: string }
export interface SaltGroup { name: string; updated: string; rules: SaltRule[]; limits: SaltLimit[] }
export interface SaltBeach { sub: string; open: string; closed: string[] }
export interface SaltArea { title: string; fetched: string; groups: SaltGroup[]; beaches: SaltBeach[] }
export interface SaltFile { areas: Record<string, SaltArea> }

const GROUPS: Record<string, string> = { Salmon: 'Salmon', 'Finfish other than salmon': 'Other fish', 'Bivalve shellfish and snails': 'Clams, oysters and snails', Crab: 'Crab', 'Other invertebrates': 'Prawns, shrimp and others' };
const NAMED: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '-', mdash: '-', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', eacute: 'é', egrave: 'è', deg: '°' };
export const text = (x: string) => x.replace(/<li[^>]*>/g, ' • ').replace(/<br[^>]*>/g, ' ').replace(/<[^>]+>/g, '').replace(/&(#x?[\da-f]+|\w+);/gi, (m, c: string) => (c[0] === '#' ? String.fromCodePoint(/x/i.test(c) ? parseInt(c.slice(2), 16) : +c.slice(1)) : NAMED[c] ?? m)).replace(/\s+/g, ' ').replace(/\( ?([^()]*?) \)/g, '($1)').trim();
const tableRows = (t: string) => [...t.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((r) => [...r[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => c[1]));

/** Throws when a page isn't laid out as expected, so a changed page can never turn into wrong limits. */
export function readSalt(html: string, fetched: string, page: number): SaltArea {
  const body = html.replace(/<!--[\s\S]*?-->/g, ''), h1 = text(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(body)?.[1] ?? ''), title = h1.replace(/:? ?Recreational fishing limits, openings and closures(?: in )?/i, '');
  const out: SaltArea = { title, fetched, groups: [], beaches: [] }; let group: SaltGroup | undefined, beaches = false;
  if (!/^BC tidal areas? /.test(title) || title === h1 || !new RegExp(`\\b${page}\\b`).test(title.split(' - ')[0])) throw new Error(`Not the limits page for area ${page}`);
  for (const m of body.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>|<table[\s\S]*?<\/table>|Last updated:\s*(?:<[^>]+>\s*)*(\d{4}-\d\d-\d\d)/g)) {
    if (m[1] !== undefined) { const n = GROUPS[text(m[1])]; group = n ? { name: n, updated: '', rules: [], limits: [] } : undefined; if (group) out.groups.push(group); continue; }
    if (!group) continue;
    if (m[2]) { if (m[2] > group.updated) group.updated = m[2]; continue; }
    const [head, ...rows] = tableRows(m[0]), cols = head.map(text), at = (n: string) => cols.indexOf(n); let last = '';
    if (cols[0] === 'Subarea') { beaches = true; for (const r of rows) out.beaches.push({ sub: text(r[0]), open: text(r[1]).replace(/;/g, ', '), closed: text(r[2]).split('•').map((x) => x.trim()).filter(Boolean) }); continue; }
    if (cols[0] !== 'Species') continue;
    for (const r of rows) {
      if (r.length !== cols.length) throw new Error('Unexpected table row');
      const s = (last = text(r[0]) || last), a = text(r[1]); if (!s) throw new Error('A row has no species');
      if (at('Restriction details') > 0) group.limits.push({ s, a, type: text(r[2]), text: text(r[3]) });
      else if (at('Daily Limits') > 0) group.rules.push({ s, a, gear: text(r[at('Gear')]), limit: text(r[at('Daily Limits')]), ...(at('Min size') > 0 && text(r[at('Min size')]) && { size: text(r[at('Min size')]) }), ...(at('Status') > 0 && { status: text(r[at('Status')]) }) });
    }
  }
  if (out.groups.length !== 5 || !beaches || out.groups.some((g) => !g.rules.length || !g.updated)) throw new Error('Part of the page is missing');
  for (const g of out.groups) for (const r of g.rules) if (r.status && !/^(Open|Closed|Non Retention)$/.test(r.status)) throw new Error(`Unknown status ${r.status}`);
  return out;
}

/** Does "19-1 to 19-4, 19-6 and 119" cover subarea 19-3? Undefined when it names a place instead. */
export function covers(expr: string, area: number, sub?: string): boolean | undefined {
  if (/^coastwide$/i.test(expr)) return true;
  const parts = expr.split(/\s*,\s*|\s+and\s+/).filter(Boolean), n = sub ? +sub.split('-')[1] : undefined; let unsure = false;
  for (const p of parts) {
    const m = /^(\d+)(?:-(\d+))?(?:\s+to\s+(\d+)(?:-(\d+))?)?$/.exec(p); if (!m) { unsure = true; continue; }
    const [, a1, s1, a2, s2] = m;
    if (!s1) { if (area >= +a1 && area <= +(a2 ?? a1)) return true; continue; }
    if (area !== +a1 || (a2 && +a2 !== area)) continue;
    if (n === undefined) { unsure = true; continue; }
    if (n >= +s1 && n <= +(s2 ?? s1)) return true;
  }
  return unsure ? undefined : false;
}

// ---------- salmon in fresh water: one page per region ----------
export interface FreshRow { /** section heading, where the region has them */ h?: string; w: string; a: string; s: string; d: string; l: string }
export interface FreshRegion { title: string; fetched: string; updated: string; /** what applies to waters that aren't listed */ rest: string; rules: string[]; rows: FreshRow[]; notes: string[] }
export interface FreshFile { regions: Record<string, FreshRegion> }

export const freshUrl = (key: string) => `https://www.pac.dfo-mpo.gc.ca/fm-gp/rec/fresh-douce/region${key}-eng.html`;

/** Throws when a page isn't laid out as expected, so a changed page can never turn into wrong limits. */
export function readFresh(html: string, fetched: string, key: string): FreshRegion {
  const body = html.replace(/<!--[\s\S]*?-->/g, ''), main = /<main[\s\S]*?<\/main>/.exec(body)?.[0] ?? '', title = text(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(main)?.[1] ?? '').replace(/: Recreational salmon.*$/, '');
  if (!title.startsWith(`Region ${key.toUpperCase()} - `)) throw new Error(`Not the salmon page for region ${key}`);
  const updated = /dateModified">(\d{4}-\d\d-\d\d)/.exec(main)?.[1], rest = [...main.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => text(m[1])).filter((t) => /^(There is no fishing for salmon|Unless otherwise stated)/.test(t)).join(' ');
  if (!updated || !rest) throw new Error('Part of the page is missing');
  const out: FreshRegion = { title, fetched, updated, rest, rules: [], rows: [], notes: [] }, top = main.split(/<h3>\s*Related links/)[0], table = /<table[\s\S]*?<\/table>/.exec(main)?.[0];
  for (const m of table ? top.matchAll(/<li>((?:(?!<\/?li>|<ul)[\s\S])*)<\/li>/g) : []) if (text(m[1])) out.rules.push(text(m[1]));
  if (!table) { if (!/until further notice/.test(rest)) throw new Error('The table is missing'); return out; }
  let head = '', seen = false; const down: { left: number; v: string }[] = []; // cells still running down from rows above
  for (const r of table.matchAll(/<tr[\s\S]*?<\/tr>/g)) {
    const cells = [...r[0].matchAll(/<(t[dh])([^>]*)>([\s\S]*?)<\/t[dh]>/g)].map((c) => ({ th: c[1] === 'th', span: +(/colspan="(\d+)"/.exec(c[2])?.[1] ?? 1), rows: +(/rowspan="(\d+)"/.exec(c[2])?.[1] ?? 1), v: text(c[3].replace(/<a [^>]*view_notice[\s\S]*?(<\/a>|$)/g, '')) }));
    if (!cells.length) continue;
    if (cells.every((c) => c.th)) { if (cells.length === 1) { head = cells[0].v; if (/no fishing for salmon/i.test(head)) out.rest = `${out.rest.replace(/\.$/, '')}. ${head}`; } else if (cells.map((c) => c.v.toLowerCase()).join() !== 'waters,specific area,species,dates,limits/gear') throw new Error('Unexpected table heading'); else seen = true; continue; }
    const busy = down.some((d) => d?.left > 0); if (!busy && (cells[0].span >= 5 || (cells.length === 2 && cells[1].span === 4))) { out.notes.push(cells.map((c) => c.v).join(': ')); continue; }
    const v: string[] = []; let i = 0;
    for (let c = 0; c < 5; c++) {
      if (down[c]?.left > 0) { v[c] = down[c].v; down[c].left--; continue; }
      const x = cells[i++]; if (!x) throw new Error('A table row is short');
      for (let k = 0; k < x.span; k++) { v[c + k] = k ? '' : x.v; down[c + k] = { left: x.rows - 1, v: v[c + k] }; } c += x.span - 1;
    }
    if (i !== cells.length || v.length !== 5) throw new Error('A table row is too long');
    const [w, a, s, d, l] = v; if (!w || !d || !l) throw new Error(`A row for ${w || 'an unnamed water'} is incomplete`);
    out.rows.push({ ...(head && { h: head }), w, a, s: s || 'All', d, l });
  }
  if (!seen || !out.rows.length) throw new Error('The table is empty'); return out;
}
