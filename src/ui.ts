type Kid = Node | string | number | false | null | undefined;
type Attrs = Record<string, any>;
/** Builds DOM nodes; text always goes in as text, so names from map data can't inject markup. */
export function h(tag: string, attrs: Attrs | null, ...kids: (Kid | Kid[])[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked') (e as any)[k] = v;
    else if (k === 'style') e.style.cssText = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false).map((x) => (x instanceof Node ? x : String(x))));
  return e;
}
const P: Record<string, string> = {
  plan: 'M5 19a2 2 0 1 0 0-.01M19 5a2 2 0 1 0 0-.01M7 19h8a4 4 0 0 0 0-8H9a3 3 0 0 1 0-6h8', layers: 'M12 3 3 8l9 5 9-5zM3 13l9 5 9-5', offline: 'M12 3v12m0 0-5-5m5 5 5-5M4 20h16',
  saved: 'M6 3h12v18l-6-4-6 4z', locate: 'M12 2v4m0 12v4M2 12h4m12 0h4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z', rec: 'M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm5 12 5 5',
  rules: 'M12 6c-2-2-5-2-9-2v14c4 0 7 0 9 2 2-2 5-2 9-2V4c-4 0-7 0-9 2zM12 6v14', close: 'M5 5l14 14M19 5 5 19', undo: 'M9 5 4 10l5 5M4 10h10a5 5 0 0 1 0 10h-3', swap: 'M7 4v16m0 0-3-3m3 3 3-3M17 20V4m0 0-3 3m3-3 3 3', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', warn: 'M12 4 2.500 20h19zM12 10v4m0 3v.01',
  ruler: 'M3 17 17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2', wind: 'M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h6', camera: 'M4 8h4l2-3h4l2 3h4v11H4zM12 10a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.500 9v.01',
  hike: 'M2 19 9 7l4 6.500L15.500 10 22 19z', truck: 'M4.500 16H3V9h9l3-4h3l3 5v6h-1.500M9.500 16h5M7 13.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5zM17 13.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z', target: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z',
  boat: 'M2.500 14h19c-1.500 3.500-5 5-9.500 5s-8-1.500-9.500-5zM8 14l7.500-10M14 3l3 2', fish: 'M3 12c4-6 10-6 14 0-4 6-10 6-14 0zM17 12l4-4v8zM7.500 11v.01', snow: 'M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9M9.500 4 12 6.500 14.500 4M9.500 20l2.500-2.500 2.500 2.500', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2.500m0 15V22M2 12h2.500m15 0H22M5 5l1.800 1.800m10.400 10.400L19 19M19 5l-1.800 1.800M6.800 17.200 5 19', up: 'M5 15l7-7 7 7', arrow: 'M12 21V4M5 11l7-7 7 7', flag: 'M6 21V4h12l-3 4 3 4H6',
  moon: 'M20 14.500A8.500 8.500 0 1 1 9.500 4a7 7 0 0 0 10.500 10.500z', refresh: 'M20 11a8 8 0 1 0-2 6M20 4v7h-7', export: 'M12 15V3m0 0L7 8m5-5 5 5M4 14v6h16v-6', eye: 'M2 12c5-8 15-8 20 0-5 8-15 8-20 0zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', eyeoff: 'M3 3l18 18M2 12c5-8 15-8 20 0', stop: 'M7 7h10v10H7z', down: 'M5 9l7 7 7-7', sound: 'M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.500 6.500a8 8 0 0 1 0 11', mute: 'M4 9v6h4l5 4V5L8 9zM16 9.500l5 5m0-5-5 5',
};
export function icon(n: string): SVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.classList.add('i');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', P[n]); s.append(p); return s;
}
export const btn = (label: string, on: (e: Event) => void, a: Attrs & { icon?: string } = {}) => { const { icon: ic, ...r } = a; return h('button', { type: 'button', onclick: on, ...r }, ic && icon(ic), label); };
export const iconBtn = (label: string, ic: string, on: (e: Event) => void, a: Attrs = {}) => h('button', { type: 'button', class: 'ib', 'aria-label': label, title: label, onclick: on, ...a }, icon(ic));
export const toggle = (label: string, about: string | null, checked: boolean, on: (v: boolean) => void, extra?: Kid) =>
  h('label', { class: 'tog' }, h('span', null, h('b', null, label), about && h('small', null, about), extra), h('input', { type: 'checkbox', role: 'switch', checked, onchange: (e: Event) => on((e.target as HTMLInputElement).checked) }));
export function segmented<T extends string | number>(label: string, opts: [T, string][], cur: T, on: (v: T) => void) {
  return h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label }, opts.map(([v, t]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === cur), onclick: () => on(v) }, t)));
}

export const km = (m: number) => (m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 99500 ? 1 : 0)} km`);
export const mtr = (m: number) => `${Math.round(m).toLocaleString()} m`;
export const dur = (s: number) => { const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
export const mb = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
export const ago = (t: number) => { const s = (Date.now() - t) / 1000; return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };

export const area = (m2: number) => (m2 < 1e4 ? `${Math.round(m2).toLocaleString()} m²` : m2 < 1e7 ? `${(m2 / 1e4).toFixed(m2 < 1e6 ? 1 : 0)} ha` : `${(m2 / 1e6).toFixed(1)} km²`);

let toastTimer = 0;
export function toast(text: string) {
  let t = document.querySelector<HTMLElement>('.toast'); if (!t) { t = h('div', { class: 'toast', role: 'status' }); document.body.append(t); }
  t.textContent = text; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = window.setTimeout(() => t!.classList.remove('on'), 5000);
}
/** Asks for a name, or just a yes when `value` is undefined. Resolves null on cancel. */
export function ask(title: string, ok: string, value?: string, body?: string): Promise<string | null> {
  return new Promise((done) => {
    const input = value !== undefined ? (h('input', { value, 'aria-label': title, maxlength: 80 }) as HTMLInputElement) : null;
    const d = h('dialog', null, h('form', { method: 'dialog' }, h('h2', null, title), body && h('p', null, body), input,
      h('div', { class: 'row end' }, btn('Cancel', () => d.close('')), h('button', { class: 'pri', value: 'ok' }, ok)))) as HTMLDialogElement;
    d.addEventListener('close', () => { d.remove(); done(d.returnValue === 'ok' ? (input ? input.value.trim() || value! : 'ok') : null); });
    document.body.append(d); d.showModal(); input?.select();
  });
}

const svgNode = (cls: string, box: string, inner: string) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', box); s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true'); s.innerHTML = inner; return s; }; // inner only ever holds numbers worked out here
/** The shape of a line on the ground, for a card. */
export function shapeThumb(coords: number[][], color: string): SVGElement {
  const step = Math.max(1, Math.floor(coords.length / 120)), c = coords.filter((_, i) => i % step === 0 || i === coords.length - 1), k = Math.cos((c[0][1] * Math.PI) / 180), xs = c.map((p) => p[0] * k), ys = c.map((p) => -p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, hh = Math.max(...ys) - y0, s = 48 / Math.max(w, hh, 1e-9), P = c.map((_, i) => [32 + (xs[i] - x0 - w / 2) * s, 32 + (ys[i] - y0 - hh / 2) * s].map((v) => v.toFixed(1)).join()), end = P[P.length - 1].split(',');
  return svgNode('shape', '0 0 64 64', `<polyline points="${P.join(' ')}" style="stroke:${color}"/><circle cx="${P[0].split(',')[0]}" cy="${P[0].split(',')[1]}" r="3.500" style="fill:#0d8a5f"/><circle cx="${end[0]}" cy="${end[1]}" r="3.500" style="fill:#2b1a22"/>`);
}
/** A small elevation profile with no controls. Null when the line has no heights. */
export function miniProfile(coords: number[][]): SVGElement | null {
  const e = coords.filter((c) => Number.isFinite(c[2])); if (e.length < 8) return null; const step = Math.max(1, Math.floor(e.length / 100)), v = e.filter((_, i) => i % step === 0).map((c) => c[2]), lo = Math.min(...v), span = Math.max(Math.max(...v) - lo, 40);
  const p = v.map((z, i) => `${((i / (v.length - 1)) * 200).toFixed(1)},${(29 - ((z - lo) / span) * 26).toFixed(1)}`).join(' '); const s = svgNode('mini', '0 0 200 30', `<polygon points="0,30 ${p} 200,30"/><polyline points="${p}"/>`); s.setAttribute('preserveAspectRatio', 'none'); return s;
}

/** A line through readings over time. The scale covers at least `least`, so small wobbles stay small. */
export function riverChart(l: { t: number; v: number }[], least: number): SVGElement {
  const step = Math.max(1, Math.floor(l.length / 200)), use = l.filter((_, i) => i % step === 0 || i === l.length - 1), v = use.map((p) => p.v), hi = Math.max(...v), lo = Math.min(...v), span = Math.max(hi - lo, least, 1e-6), base = (hi + lo - span) / 2, t0 = use[0].t, w = Math.max(1, use[use.length - 1].t - t0);
  const p = use.map((q) => `${(((q.t - t0) / w) * 200).toFixed(1)},${(47 - ((q.v - base) / span) * 44).toFixed(1)}`).join(' '), s = svgNode('river', '0 0 200 50', `<polygon points="0,50 ${p} 200,50"/><polyline points="${p}"/>`); s.setAttribute('preserveAspectRatio', 'none'); return s;
}
/** Elevation profile with a hover/touch/keyboard readout. */
export function elevationChart(coords: number[][], cum: number[], onHover: (i: number | null) => void, nights: number[] = []): HTMLElement {
  const idx = coords.map((_, i) => i).filter((i) => Number.isFinite(coords[i][2])); if (idx.length < 2) return h('p', { class: 'muted' }, 'No elevation data for this line. Download the area to add it.');
  const W = 320, H = 96, total = cum[cum.length - 1] || 1, es = idx.map((i) => coords[i][2]), lo = Math.min(...es), hi = Math.max(...es), span = Math.max(hi - lo, 40);
  const X = (i: number) => (cum[i] / total) * W, Y = (i: number) => H - 4 - ((coords[i][2] - lo) / span) * (H - 12);
  const step = Math.max(1, Math.floor(idx.length / 400)), use = idx.filter((_, k) => k % step === 0 || k === idx.length - 1), line = use.map((i) => `${X(i).toFixed(1)},${Y(i).toFixed(1)}`).join(' ');
  const box = h('div', { class: 'chart' }), out = h('output', null, `${mtr(lo)} to ${mtr(hi)}`);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'slider'); svg.setAttribute('tabindex', '0'); svg.setAttribute('aria-label', `Elevation profile from ${mtr(lo)} to ${mtr(hi)}`); svg.setAttribute('aria-valuemin', '0'); svg.setAttribute('aria-valuemax', '100'); svg.setAttribute('aria-valuenow', '0');
  svg.innerHTML = `<polygon points="${X(use[0])},${H} ${line} ${X(use[use.length - 1])},${H}"/><polyline points="${line}"/><line y1="0" y2="${H}" x1="-5" x2="-5"/>${nights.map((i) => `<path d="M${X(i).toFixed(1)} 0V${H}"/>`).join('')}`;
  const cursor = svg.querySelector('line')!; let frac = 0;
  const show = (f: number) => {
    frac = Math.max(0, Math.min(1, f)); const d = frac * total; let a = 0, b = use.length - 1; while (a < b) { const m = (a + b) >> 1; if (cum[use[m]] < d) a = m + 1; else b = m; }
    const i = use[a], j = use[Math.max(0, a - 3)], k = use[Math.min(use.length - 1, a + 3)], run = cum[k] - cum[j];
    cursor.setAttribute('x1', String(X(i))); cursor.setAttribute('x2', String(X(i))); const text = `${km(cum[i])} · ${mtr(coords[i][2])} · ${run ? Math.round(((coords[k][2] - coords[j][2]) / run) * 100) : 0}% grade`;
    out.textContent = text; svg.setAttribute('aria-valuenow', String(Math.round(frac * 100))); svg.setAttribute('aria-valuetext', text); onHover(i);
  };
  const clear = () => { cursor.setAttribute('x1', '-5'); cursor.setAttribute('x2', '-5'); out.textContent = `${mtr(lo)} to ${mtr(hi)}`; onHover(null); };
  svg.addEventListener('pointermove', (e) => { const r = svg.getBoundingClientRect(); show((e.clientX - r.left) / r.width); });
  svg.addEventListener('pointerleave', clear); svg.addEventListener('blur', clear);
  svg.addEventListener('keydown', (e) => { const k = e.key === 'ArrowRight' ? .02 : e.key === 'ArrowLeft' ? -.02 : 0; if (k) { e.preventDefault(); show(frac + k); } });
  box.append(out, svg, h('div', { class: 'axis' }, h('span', null, '0'), h('span', null, km(total)))); return box;
}
