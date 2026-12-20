// Runs both land steps. Delete the cache folder first to read fresh parcels.
import { spawnSync } from 'node:child_process';
const dir = process.argv[2]; if (!dir) throw new Error('Give a cache folder');
for (const a of [['scripts/land-fetch.mjs', dir], ['--max-old-space-size=12000', 'scripts/land-build.mjs', dir]]) { const r = spawnSync(process.execPath, a, { stdio: 'inherit' }); if (r.status) process.exit(r.status); }
