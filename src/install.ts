import { native } from './native';
import { PROJECT } from './project';
import { LATEST, TRIAL } from './trial';
import { btn, h, icon } from './ui';

/** Installing to the home screen, and whether the app itself is saved for offline use. */
interface InstallPrompt extends Event { prompt(): Promise<unknown> }
export const APP_MB = __APP_MB__; const KEEP = 'keepOffline';
const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1), phone = ios || /Android/.test(ua);
export const installed = () => !!native || matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
let state: 'saving' | 'ready' | 'failed' | 'none' | 'asked' = 'none', begin = () => {}, offer: InstallPrompt | null = null, waiting: ServiceWorker | null = null, changed = () => {};

export function startInstall(onChange: () => void) {
  changed = onChange; if (native) return; // the Android app holds its own files
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e as InstallPrompt; changed(); });
  addEventListener('appinstalled', () => { offer = null; changed(); });
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker, set = (s: typeof state) => { state = s; changed(); };
  if (installed()) navigator.storage?.persist?.(); // asks the browser not to clear maps and recordings when space runs low
  const watch = (w: ServiceWorker | null, update: boolean) => w?.addEventListener('statechange', () => {
    if (w.state === 'installed' && update) { waiting = w; changed(); } else if (w.state === 'activated') set('ready'); else if (w.state === 'redundant' && state === 'saving') set('failed');
  });
  const register = () => sw.register('./sw.js', { updateViaCache: 'none' }).then((r) => {
    if (r.active) { waiting = r.waiting; set('ready'); } else set('saving');
    watch(r.installing, !!r.active); r.addEventListener('updatefound', () => watch(r.installing, !!r.active));
    // an installed app can stay open for days, so look again whenever it comes back into view
    document.addEventListener('visibilitychange', () => { if (!document.hidden && navigator.onLine) r.update().catch(() => {}); });
  }).catch(() => set('failed'));
  // the trial saves itself only when asked to, or once it is on a home screen
  begin = () => { localStorage.setItem(KEEP, '1'); register(); };
  if (TRIAL && !installed() && !localStorage.getItem(KEEP)) state = 'asked'; else register();
  addEventListener('online', () => { if (state === 'failed') register(); });
}
const update = () => { navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true }); waiting?.postMessage('update'); };
export const updateCard = (busy: boolean) => waiting && h('div', { class: 'card' }, h('p', null, busy ? 'An update is ready. Finish your recording or download first.' : 'An update is ready. Your maps and routes are kept.'), !busy && btn('Update the app', update, { icon: 'refresh' }));

const status = () => state === 'ready' ? h('p', { class: 'ok' }, 'The app is saved on this device and opens with no signal.')
  : state === 'saving' ? h('p', { class: 'muted', role: 'status' }, `Saving the app for offline use (about ${APP_MB} MB). Keep it open until this finishes.`)
  : state === 'failed' ? h('p', { class: 'err' }, icon('warn'), 'The app is not saved for offline use yet. Check your connection, then close it and open it again.')
  : state === 'asked' ? h('div', null, h('p', null, `This trial needs a signal. To use it without one, save the app here first (about ${APP_MB} MB, so use Wi-Fi), then the areas you want.`), !ios && btn('Save the app for offline', begin, { icon: 'offline' }))
  : import.meta.env.PROD ? h('p', { class: 'err' }, icon('warn'), 'This browser cannot save the app for offline use. Open the link in Safari on iPhone or Chrome on Android.') : null;
/** How to install, for the Offline tab. */
export function installCard(): HTMLElement {
  if (native) return h('div', { class: 'card' }, h('p', { class: 'ok' }, 'The app and its rules are on this phone and open with no signal.'), PROJECT.source && h('a', { href: `${PROJECT.source}/releases`, target: '_blank', rel: 'noopener' }, 'Look for a newer version'));
  return h('div', { class: 'card' }, TRIAL && !ios && h('div', null, h('p', null, 'On an Android phone, the app is the better way to take maps with you. It also records with the screen off.'), h('a', { href: LATEST, target: '_blank', rel: 'noopener' }, 'Get the Android app')), status(), !installed() && phone && (!TRIAL || ios) && h('div', null, h('h3', null, 'Install on this phone'),
    offer ? btn('Install Switchback', async () => { const o = offer; offer = null; await o?.prompt(); changed(); }, { class: 'pri', icon: 'offline' })
      : h('ol', { class: 'steps' }, (ios ? ['Open this page in Safari.', 'Tap Share, then Add to Home Screen.', 'Open Switchback from your home screen and save your areas there.'] : ['Open this page in Chrome.', 'Open the menu, then tap Add to Home screen or Install app.', 'Open Switchback from your home screen.']).map((x) => h('li', null, x))),
    ios && h('p', { class: 'muted' }, 'Install before you save any maps. The installed app does not share maps or routes with Safari.')));
}
/** A pointer to the steps for somebody who has just opened the link on a phone. */
export const installHint = (open: () => void) => phone && (!TRIAL || ios) && !installed() && h('div', { class: 'card' }, h('p', null, 'Install Switchback to use it with no signal.'), btn('How to install', open, { icon: 'offline' }));
