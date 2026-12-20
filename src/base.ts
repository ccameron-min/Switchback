/** Where the app is hosted. Workers have no page address of their own, so the page sends it. */
let base = typeof document === 'undefined' ? 'http://localhost/' : document.baseURI;
export const setBase = (b: string) => { base = b; };
export const appUrl = (path: string) => new URL(path, base).href;
