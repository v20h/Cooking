import { access, cp, mkdir, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { supabaseConfig } from '../supabase-config.js';

const repository = fileURLToPath(new URL('../', import.meta.url));

export async function preparePages(output, config, { production = false } = {}) {
  if (production && (!config.enabled || !/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(config.url)
    || !/^sb_publishable_[a-z0-9_-]+$/i.test(config.publishableKey))) {
    throw new Error('Production packaging needs the enabled, verified Supabase configuration and a publishable key.');
  }
  await mkdir(output);
  const runtime = (await readdir(repository, { withFileTypes: true }))
    .filter(file => file.isFile() && /\.(?:html|js|css)$/.test(file.name)).map(file => file.name);
  if (!config.enabled) runtime.push('rezepte.json');
  for (const folder of ['Images', 'Videos']) {
    if (folder === 'Images' || await access(join(repository, folder)).then(() => true, () => false)) runtime.push(folder);
  }
  await Promise.all(runtime.map(name => cp(join(repository, name), join(output, name), { recursive: true })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const output = join(dirname(fileURLToPath(import.meta.url)), '..', '.pages-artifact');
  preparePages(output, supabaseConfig, { production: process.argv.includes('--production') })
    .then(() => console.log('GitHub Pages files prepared in .pages-artifact.'))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
