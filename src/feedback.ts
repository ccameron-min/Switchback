import { whatsNew } from './changelog';
import { installed } from './install';
import { db, kvGet, kvSet } from './db';
import { PROJECT, VERSION } from './project';
import { copyText, canShareText, send } from './share';
import { btn, h } from './ui';

/*
 * Bug reports and suggestions. Nothing is sent by the app itself: each button hands the text to something the person controls,
 * and the form shows all of it first. Never add a location, route, waypoint or saved area name here.
 */
export type Kind = 'bug' | 'idea' | 'data';
export const KINDS: Record<Kind, [string, string, string]> = {
  bug: ['Something is broken', 'Bug', 'What did you do, what happened, and what did you expect?'],
  idea: ['I have a suggestion', 'Suggestion', 'What would you like the app to do?'],
  data: ['A map or rule is wrong', 'Wrong information', 'What is wrong, and where can the right answer be found? Name the place if you are happy to share it.'],
};
export interface Draft { kind: Kind; text: string; device: boolean }
const deviceInfo = () => [`Browser: ${navigator.userAgent}`, `Screen: ${innerWidth} × ${innerHeight}`, `Installed: ${installed() ? 'yes' : 'no'}`];
/** The whole report, exactly as it is shown and sent. */
export const report = (d: Draft, info: string[] = deviceInfo()) => [d.text.trim(), '', `App version: ${VERSION}${__TRIAL__ ? ' (browser trial)' : ''}`, ...(d.device ? info : [])].join('\n');
export const subject = (d: Draft) => { const first = d.text.trim().split('\n')[0]; return `${KINDS[d.kind][1]}: ${first.length > 70 ? `${first.slice(0, 69)}…` : first}`; };
export const issueUrl = (page: string, d: Draft, info?: string[]) => `${page}?title=${encodeURIComponent(subject(d))}&body=${encodeURIComponent(report(d, info))}`;
/** Google Forms refuses much longer links. */
const LONGEST = 8000;
export const formUrl = (link: string, text: string) => link.replace('{report}', () => encodeURIComponent(text));
export const mailUrl = (to: string, d: Draft, info?: string[]) => `mailto:${to}?subject=${encodeURIComponent(`Switchback ${subject(d)}`)}&body=${encodeURIComponent(report(d, info))}`;

export async function feedbackDialog(toast: (t: string) => void, kind?: Kind) {
  const old = await kvGet<Draft | null>('feedback', null), d: Draft = old ?? { kind: kind ?? 'bug', text: '', device: true }; if (!old?.text && kind) d.kind = kind;
  const keep = () => { kvSet('feedback', d).catch(() => {}); }, err = h('p', { class: 'err', role: 'alert', hidden: true }), fail = (t: string) => { err.textContent = t; err.hidden = false; };
  const box = h('textarea', { rows: 5, maxlength: 2000, 'aria-label': 'Your feedback' }) as HTMLTextAreaElement, preview = h('pre', { class: 'report' }); box.value = d.text;
  const show = () => { box.placeholder = KINDS[d.kind][2]; preview.textContent = `${subject(d)}\n\n${report(d)}`; };
  box.addEventListener('input', () => { d.text = box.value; err.hidden = true; show(); keep(); });
  const pick = h('select', { 'aria-label': 'Type of feedback', onchange: (e: Event) => { d.kind = (e.target as HTMLSelectElement).value as Kind; show(); keep(); } }, Object.entries(KINDS).map(([k, [name]]) => h('option', { value: k, selected: k === d.kind }, name)));
  const done = async (note: string) => { await (await db()).delete('kv', 'feedback'); dialog.close(); toast(note); };
  /** The draft is kept when another app takes over, because there is no telling whether it was sent. */
  const ready = (then: () => unknown) => () => (d.text.trim() ? then() : (fail('Write something first.'), box.focus()));
  const out = (url: string) => { if (!navigator.onLine) return fail('You are offline. Your feedback is kept here, so open this again when you have a signal.'); window.open(url, '_blank', 'noopener'); };
  const direct = !!(PROJECT.form || PROJECT.issues || PROJECT.email), main = (is: boolean) => (is ? { class: 'pri' } : {});
  const copy = btn('Copy', ready(async () => { try { await copyText(preview.textContent!); await done('Feedback copied. Paste it into a message.'); } catch { fail("The text couldn't be copied."); } }), { icon: 'saved' });
  const dialog = h('dialog', { class: 'wide' }, h('form', { method: 'dialog' }, h('h2', null, 'Send feedback'), pick, box,
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d.device, onchange: (e: Event) => { d.device = (e.target as HTMLInputElement).checked; show(); keep(); } }), ' Include browser and screen size, which helps with bugs'),
    h('details', null, h('summary', null, 'See exactly what is sent'), preview),
    h('p', { class: 'muted' }, 'Your location, routes and waypoints are never added.', PROJECT.form && ` The feedback form is private and needs no account. It opens on ${new URL(PROJECT.form).hostname} with your text filled in, so check it and press Submit there.`, PROJECT.issues && (PROJECT.form ? ' GitHub posts are public and need a free account.' : ' Reports on the issue page are public.'), !direct && ' There is no public issue page yet, so send this to whoever shared the app with you.'), err,
    PROJECT.form && btn('Open the feedback form', ready(() => { const u = formUrl(PROJECT.form, preview.textContent!); if (u.length > LONGEST) fail('That is too long to fill in the form. Shorten it, or send it in two parts.'); else out(u); }), { class: 'pri', icon: 'export' }),
    PROJECT.issues && btn(PROJECT.form ? 'Post on GitHub instead' : 'Open on the issue page', ready(() => out(issueUrl(PROJECT.issues, d))), { icon: 'export', ...main(!PROJECT.form) }),
    PROJECT.email && btn('Send by email', ready(() => { location.href = mailUrl(PROJECT.email, d); }), { icon: 'export', ...main(!PROJECT.form && !PROJECT.issues) }),
    canShareText() && btn('Send as a message', ready(async () => { const r = await send({ title: subject(d), text: preview.textContent! }); if (r === 'sent') await done('Thanks for the feedback.'); else if (r === 'failed') fail("This browser couldn't open the share menu. Copy the text instead."); }), { icon: 'export', ...main(!direct) }),
    copy, h('div', { class: 'row end' }, btn('Close', () => dialog.close())))) as HTMLDialogElement;
  dialog.addEventListener('close', () => dialog.remove()); show(); document.body.append(dialog); dialog.showModal(); box.focus();
}
export const aboutCard = (toast: (t: string) => void) => h('div', { class: 'card' }, h('h3', null, 'About and feedback'),
  h('p', { class: 'muted' }, `Switchback ${VERSION}. Free software under the GNU GPL, version 3 or later, with no warranty. Map and rule data have their own terms.`),
  btn("What's new", () => whatsNew()), btn('Send feedback', () => feedbackDialog(toast), { icon: 'export' }),
  h('p', null, PROJECT.source && [h('a', { href: PROJECT.source, target: '_blank', rel: 'noopener' }, 'Source code'), ' · '], h('a', { href: 'licences.txt', target: '_blank' }, 'Licences')));
