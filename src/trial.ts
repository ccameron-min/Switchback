import { feedbackDialog } from './feedback';
import { PROJECT } from './project';
import { btn, h, iconBtn } from './ui';

/**
 * The public "try it" version, built with `npm run build:trial` for GitHub Pages. It loads only what is looked at instead of
 * saving the whole app on the first visit, and leaves out BC's no-hunting and no-shooting areas until the province agrees to them.
 */
export const TRIAL = __TRIAL__;
export const LATEST = `${PROJECT.source}/releases/latest`;
const HIDE = 'trialBar', ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** Says this is a trial, with the download and feedback one tap away. Both stay in the Offline tab once the bar is closed. */
export function trialBar(toast: (t: string) => void, offline: () => void): void {
  let hidden = false; try { hidden = !!sessionStorage.getItem(HIDE); } catch { /* storage is blocked, so just show it */ } if (hidden) return;
  const bar = h('aside', { class: 'trial', 'aria-label': 'Trial version' }, h('span', null, h('b', null, 'Trial'), h('span', { class: 'long' }, ' You are trying Switchback in a browser.')),
    ios ? btn('Use it offline', offline) : h('a', { href: LATEST, target: '_blank', rel: 'noopener' }, 'Get the Android app'), btn('Send feedback', () => feedbackDialog(toast)),
    iconBtn('Close this bar', 'close', () => { try { sessionStorage.setItem(HIDE, '1'); } catch { /* it comes back next time */ } bar.remove(); document.body.classList.remove('trying'); dispatchEvent(new Event('resize')); }));
  document.body.prepend(bar); document.body.classList.add('trying');
}
