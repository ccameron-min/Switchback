import { gainLoss, lineLength } from './geo';
import { uid, type Saved } from './db';
import { cleanReport, isReport, reportText, type ReportItem } from './reports';
import { cleanTags, cleanType, typeFromSym, WP_TYPES } from './waypoints';
const NS = 'urn:switchback:waypoint:1';
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function toGpx(items: Saved[]): string {
  const ele = (c: number[]) => (Number.isFinite(c[2]) ? `<ele>${c[2].toFixed(1)}</ele>` : '');
  // other apps read <sym>; only this one reads the extension
  const category = (s: Saved) => { const t = cleanType(s.type), g = cleanTags(s.tags); return `${t ? `<sym>${WP_TYPES[t].sym}</sym><type>${WP_TYPES[t].name}</type>` : ''}${t || g ? `<extensions><sb:waypoint${t ? ` type="${t}"` : ''}${g ? ` activities="${g.join(' ')}"` : ''}/></extensions>` : ''}`; };
  const about = (s: ReportItem) => { const r = s.report, a = (k: string, v?: string | number) => (v === undefined ? '' : ` ${k}="${esc(String(v))}"`); return `<extensions><sb:report${a('id', s.id)}${a('stars', r.stars)}${a('date', r.date)}${a('conditions', r.cond?.join(' '))}${a('by', r.by)}${a('edited', r.edited)}${a('way', r.way)}${a('trail', r.trail)}${a('item', r.item)}>${esc(s.note ?? '')}</sb:report></extensions>`; };
  const linked = new Set(items.map((s) => s.report?.item)), first = (id: string) => id.replace(/-1$/, ''); // only lines that a report points at need an id
  // the GPX schema wants waypoints before tracks
  const body = [...items].sort((a, b) => +(b.coords.length < 2) - +(a.coords.length < 2)).map((s) => {
    if (isReport(s)) return `<wpt lat="${s.coords[0][1]}" lon="${s.coords[0][0]}"><name>${esc(`Trip report: ${s.name}`)}</name><desc>${esc(reportText(s))}</desc>${about(s)}</wpt>`;
    const meta = `<name>${esc(s.name)}</name>${s.note ? `<desc>${esc(s.note)}</desc>` : ''}`;
    if (s.kind === 'waypoint') return `<wpt lat="${s.coords[0][1]}" lon="${s.coords[0][0]}">${ele(s.coords[0])}${meta}${category(s)}</wpt>`;
    // routes go out as tracks too: many GPS units recalculate a <rte> and change the line
    return `<trk>${meta}<type>${s.kind}</type>${linked.has(first(s.id)) ? `<extensions><sb:item id="${esc(first(s.id))}"/></extensions>` : ''}<trkseg>${s.coords.map((c, i) => `<trkpt lat="${c[1].toFixed(6)}" lon="${c[0].toFixed(6)}">${ele(c)}${s.times?.[i] ? `<time>${new Date(s.times[i]).toISOString()}</time>` : ''}</trkpt>`).join('')}</trkseg></trk>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Switchback" xmlns="http://www.topografix.com/GPX/1/1" xmlns:sb="${NS}">\n${body}\n</gpx>\n`;
}

export function parseGpx(xml: string): Saved[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml'), out: Saved[] = [], created = Date.now();
  const all = (n: Document | Element, tag: string) => [...n.getElementsByTagNameNS('*', tag)];
  const text = (n: Element, tag: string) => [...n.children].find((c) => c.localName === tag)?.textContent?.trim() || undefined;
  if (!all(doc, 'gpx').length || all(doc, 'parsererror').length) throw new Error('That file is not a readable GPX file.');
  const pt = (n: Element) => { const e = parseFloat(text(n, 'ele') ?? ''), c = [parseFloat(n.getAttribute('lon') ?? ''), parseFloat(n.getAttribute('lat') ?? '')]; if (Number.isFinite(e)) c.push(e); return c; };
  const ok = (c: number[]) => Math.abs(c[1]) <= 90 && Math.abs(c[0]) <= 180;
  for (const w of all(doc, 'wpt')) if (ok(pt(w))) {
    const q = w.getElementsByTagNameNS(NS, 'report')[0], g = (k: string) => q.getAttribute(k) ?? undefined, id = q && g('id'), report = q && cleanReport({ stars: Number(g('stars')), date: g('date'), cond: g('conditions')?.split(/\s+/), by: g('by'), edited: Number(g('edited') ?? NaN), way: Number(g('way') ?? NaN), trail: g('trail'), item: g('item') });
    if (report && id && /^[\w-]{1,64}$/.test(id)) { out.push({ id, kind: 'report', name: (text(w, 'name') ?? '').replace(/^Trip report: /, '').slice(0, 200) || 'Trip report', note: q.textContent?.trim().slice(0, 5000) || undefined, created, visible: true, coords: [pt(w)], report }); continue; }
    const x = w.getElementsByTagNameNS(NS, 'waypoint')[0]; out.push({ id: uid(), kind: 'waypoint', name: text(w, 'name') ?? 'Waypoint', note: text(w, 'desc') ?? text(w, 'cmt'), created, visible: true, coords: [pt(w)],
    type: cleanType(x?.getAttribute('type')) ?? typeFromSym(text(w, 'sym')), tags: cleanTags(x?.getAttribute('activities')?.split(/\s+/)) }); }
  const line = (kind: 'track' | 'route', name: string, nodes: Element[], id = uid()) => {
    const good = nodes.filter((n) => ok(pt(n))); if (good.length < 2) return;
    const coords = good.map(pt), ts = good.map((n) => Date.parse(text(n, 'time') ?? '')), timed = ts.every(Number.isFinite);
    out.push({ id, kind, name, created, visible: true, coords, times: timed ? ts : undefined,
      stats: { distance: lineLength(coords), ...gainLoss(coords.map((c) => c[2] ?? NaN)), time: timed ? (ts[ts.length - 1] - ts[0]) / 1000 : 0 } });
  };
  for (const t of all(doc, 'trk')) {
    const segs = all(t, 'trkseg'), name = text(t, 'name') ?? 'Imported track', kind = text(t, 'type') === 'route' ? 'route' : 'track', was = t.getElementsByTagNameNS(NS, 'item')[0]?.getAttribute('id');
    segs.forEach((s, i) => line(kind, segs.length > 1 ? `${name} (${i + 1})` : name, all(s, 'trkpt'), !i && was && /^[\w-]{1,64}$/.test(was) ? was : undefined));
  }
  for (const r of all(doc, 'rte')) line('route', text(r, 'name') ?? 'Imported route', all(r, 'rtept'));
  return out;
}
