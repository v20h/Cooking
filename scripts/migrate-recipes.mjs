import { isDeepStrictEqual, parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readAllPages, validateRecipe } from '../recipe-data.js';

const defaultSource = new URL('../rezepte.json', import.meta.url);

export function prepareMigration(source) {
  if (!Array.isArray(source)) throw new Error('The source must contain a JSON array.');
  const rows = [];
  const errors = [];
  const namesByID = new Map();
  let templates = 0;
  for (const [index, recipe] of source.entries()) {
    // The original site deliberately excluded its blank authoring template.
    if (recipe?.id === '' && recipe.name === '' && recipe.instructions === ''
      && recipe.image === 'Images/' && isDeepStrictEqual(recipe.ingredients, [''])) {
      templates++;
      if (templates > 1) errors.push('More than one blank authoring template.');
      continue;
    }
    const problems = validateRecipe(recipe, { legacy: true });
    if (problems.length) {
      errors.push('Row ' + (index + 1) + ': ' + problems.join(' '));
      continue;
    }
    const names = namesByID.get(recipe.id) ?? [];
    if (names.includes(recipe.name)) errors.push('Repeated ID and name: ' + recipe.id + ' / ' + recipe.name);
    names.push(recipe.name);
    namesByID.set(recipe.id, names);
    rows.push({
      recipe_key: 'legacy:' + (index + 1),
      sort_order: index + 1,
      legacy_name: recipe.name,
      recipe,
    });
  }
  if (!rows.length) errors.push('No recipes found.');
  if (source.length >= 1000000) errors.push('Source exceeds the reserved legacy order range.');
  return { rows, errors, templates, duplicates: [...namesByID].filter(([, names]) => names.length > 1) };
}

function compare(expected, remote) {
  const byKey = new Map(remote.map(row => [row.recipe_key, row]));
  const byOrder = new Map(remote.map(row => [row.sort_order, row]));
  const missing = [];
  const conflicts = [];
  let verified = 0;
  for (const row of expected) {
    const actual = byKey.get(row.recipe_key);
    if (!actual) {
      if (byOrder.has(row.sort_order)) conflicts.push(row.recipe_key + ' (sort order occupied)');
      else missing.push(row);
    } else if (
      actual.version !== 1 || actual.deleted_at !== null || actual.sort_order !== row.sort_order
      || actual.legacy_name !== row.legacy_name || !isDeepStrictEqual(actual.recipe, row.recipe)
    ) {
      conflicts.push(row.recipe_key + ' (' + row.recipe.id + ' / ' + row.recipe.name + ')');
    } else {
      verified++;
    }
    byKey.delete(row.recipe_key);
  }
  return { missing, conflicts, verified, extra: [...byKey.keys()] };
}

export function migrationAPI({ url, key, request = fetch }) {
  const endpoint = new URL(url);
  if (endpoint.username || endpoint.password || endpoint.pathname !== '/' || endpoint.search || endpoint.hash
    || (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(endpoint.hostname)))) {
    throw new Error('SUPABASE_URL must be the project URL.');
  }
  if (!key?.startsWith('sb_secret_')) throw new Error('Set SUPABASE_SECRET_KEY to a private sb_secret_ key.');
  const table = new URL('rest/v1/recipes', endpoint);
  async function send(params, options = {}) {
    const destination = new URL('?' + new URLSearchParams(params), table);
    const response = await request(destination, { ...options, headers: { apikey: key, ...options.headers } });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      const code = typeof error.code === 'string' && /^[a-z0-9]+$/i.test(error.code) ? ' (' + error.code + ')' : '';
      throw new Error('Supabase request failed with HTTP ' + response.status + code + '.');
    }
    return response.status === 204 || options.method === 'POST' ? null : response.json();
  }
  return {
    list: () => readAllPages(cursor => send({
      select: 'recipe_key,sort_order,legacy_name,recipe,version,deleted_at',
      limit: 100, order: 'sort_order.asc', sort_order: 'gt.' + cursor,
    }), row => row.sort_order),
    insert: rows => send({ on_conflict: 'recipe_key' }, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(rows),
    }),
  };
}

export async function migrateRows(rows, api, { verifyOnly = false } = {}) {
  let result = compare(rows, await api.list());
  if (result.conflicts.length || result.extra.length) {
    throw new Error('Existing rows differ. No rows were written. Conflicts: '
      + result.conflicts.join(', ') + '. Additional row keys: ' + result.extra.join(', ') + '.');
  }
  const pending = result.missing.length;
  if (pending && !verifyOnly) {
    // One atomic insert request. Racing inserts for the same key are ignored and checked by the readback.
    await api.insert(result.missing);
    result = compare(rows, await api.list());
  }
  if (result.missing.length || result.conflicts.length || result.extra.length || result.verified !== rows.length) {
    throw new Error('Verification failed. Expected ' + rows.length + ', matched ' + result.verified
      + ', missing ' + result.missing.length + ', changed ' + result.conflicts.length + ', additional ' + result.extra.length + '.');
  }
  return { verified: result.verified, alreadyPresent: rows.length - pending, submitted: verifyOnly ? 0 : pending };
}

async function main() {
  const { values } = parseArgs({ options: {
    'dry-run': { type: 'boolean' }, apply: { type: 'boolean' }, verify: { type: 'boolean' }, source: { type: 'string' },
  } });
  if ([values['dry-run'], values.apply, values.verify].filter(Boolean).length > 1) throw new Error('Choose one mode.');
  const raw = await readFile(values.source ? resolve(values.source) : defaultSource, 'utf8');
  const { rows, errors, templates, duplicates } = prepareMigration(JSON.parse(raw.replace(/^\uFEFF/, '')));
  console.log('Source: ' + rows.length + ' recipe rows, ' + templates + ' excluded authoring template(s), ' + errors.length + ' error(s).');
  for (const [id, names] of duplicates) console.log('Shared ID ' + id + ': ' + names.join(' | '));
  if (errors.length) throw new Error(errors.join('\n'));
  if (!values.apply && !values.verify) {
    console.log('Dry run complete. No network requests or writes.');
    return;
  }
  const api = migrationAPI({ url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SECRET_KEY });
  const result = await migrateRows(rows, api, { verifyOnly: values.verify });
  console.log('Verified ' + result.verified + ' recipes against the source, including IDs, fields and ingredient ordering. '
    + result.alreadyPresent + ' already present, ' + result.submitted + ' submitted.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
