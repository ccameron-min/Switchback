import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Left out of the public trial: the two closure layers, which need BC's permission first, and files only Netlify reads. */
const NOT_IN_TRIAL = ['data/bc_noshoot.json', 'data/bc_noshoot_pins.json', '_headers', '_redirects'];
/** Land ownership (.bin) is left out: it is large, and saved with each area instead. Lists every other built file in sw.js, so one visit is enough to run the whole app offline. */
function precache(out: string, trial: boolean): Plugin {
  return {
    name: 'precache', apply: 'build',
    closeBundle() {
      if (trial) for (const f of NOT_IN_TRIAL) rmSync(join(out, f));
      const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
      const files = walk(out).filter((f) => !/\.map$|sw\.js$|\.bin$|[\\/]_[^\\/]*$/.test(f)), hash = createHash('sha256');
      const list = Object.fromEntries(files.map((f) => { const v = createHash('sha256').update(readFileSync(f)).digest('hex').slice(0, 12), p = relative(out, f).replaceAll('\\', '/').split('/').map(encodeURIComponent).join('/'); hash.update(p + v); return [p, v]; }));
      const sw = readFileSync('src/sw.js', 'utf8').replace('__FILES__', JSON.stringify(list)).replace('__VERSION__', hash.digest('hex').slice(0, 12));
      writeFileSync(join(out, 'sw.js'), sw);
    },
  };
}
const size = (d: string): number => readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(join(d, e.name)) : /\.bin$/.test(e.name) ? 0 : statSync(join(d, e.name)).size), 0);
// Same as public/_redirects does on Netlify: the fisheries pages can't be read from another site, so the app asks for them through its own address
const proxy = { '/dfo-fresh': { target: 'https://www.pac.dfo-mpo.gc.ca', changeOrigin: true, rewrite: (p: string) => p.replace(/^\/dfo-fresh/, '/fm-gp/rec/fresh-douce') }, '/dfo/': { target: 'https://www.pac.dfo-mpo.gc.ca', changeOrigin: true, rewrite: (p: string) => p.replace(/^\/dfo(?=\/)/, '/fm-gp/rec/tidal-maree') } };
export default defineConfig(({ mode }) => { const trial = mode === 'trial', out = trial ? 'dist-trial' : 'dist'; return {
  server: { proxy }, preview: { proxy },
  define: { __TRIAL__: JSON.stringify(trial), __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version), __APP_MB__: JSON.stringify(Math.round(size('public') / 1e6 + 2)) }, // the code itself is about 2 MB
  base: './',
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['maplibre-gl'] },
  build: { outDir: out, target: 'es2022', chunkSizeWarningLimit: 1500 },
  plugins: [precache(out, trial)],
}; });
