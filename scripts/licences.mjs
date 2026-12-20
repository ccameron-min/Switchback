// Writes public/licences.txt: the app's own licence, then the notice of every library and font that ships inside it. Run by npm run build.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages, out = [`Switchback\nCopyright (C) 2026 Switchback contributors\n\nThis program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.\n\nThis program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. The full licence is at the end of this file.\n\nThe licence covers the code. Map, season and limit data belong to the sources named in the app, which have their own terms. Some allow non-commercial use only.`];
for (const [path, p] of Object.entries(lock)) {
  if (!path || p.dev) continue;
  const name = path.replace(/.*node_modules\//, ''), file = readdirSync(path).find((f) => /^(licen[cs]e|copying)/i.test(f));
  out.push(`${name} ${p.version} (${p.license})\n\n${file ? readFileSync(`${path}/${file}`, 'utf8').trim() : `No licence file is included in this package. Licence: ${p.license}.`}`); if (!file) console.warn('no licence file:', name);
}
out.push(`Noto Sans fonts\n\n${readFileSync('licences/OFL-1.1.txt', 'utf8').trim()}`, readFileSync('LICENSE', 'utf8').trim());
writeFileSync('public/licences.txt', out.join(`\n\n${'='.repeat(78)}\n\n`) + '\n'); console.log(`licences.txt: ${out.length} notices`);
