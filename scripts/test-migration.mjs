import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { migrateRows, migrationAPI, prepareMigration } from './migrate-recipes.mjs';

const original = JSON.parse(await readFile(new URL('../rezepte.json', import.meta.url), 'utf8'));
const migration = prepareMigration(original);

test('preserves all recipes and distinguishes source ID collisions', () => {
  assert.equal(migration.templates, 1);
  assert.deepEqual(migration.errors, []);
  assert.deepEqual(migration.duplicates.map(([id]) => id), ['25', '53', '365']);
  assert.deepEqual(migration.rows.map(row => row.recipe), original.filter(recipe => recipe.id));
  assert.equal(new Set(migration.rows.map(row => row.recipe_key)).size, 515);
  assert.equal(prepareMigration([original[1], original[1], {}]).errors.length, 2);
});

test('migration respects server page caps, verifies every field, and never overwrites edited data', async () => {
  const expected = migration.rows.slice(0, 27);
  const remote = [];
  let writes = 0;
  const api = migrationAPI({
    url: 'https://migration.test',
    key: 'sb_secret_example',
    request: async (url, options) => {
      assert.equal(url.pathname, '/rest/v1/recipes');
      assert.equal(options.headers.apikey, 'sb_secret_example');
      if (options.method === 'POST') {
        writes++;
        assert.equal(url.searchParams.get('on_conflict'), 'recipe_key');
        assert.match(options.headers.Prefer, /ignore-duplicates/);
        for (const row of JSON.parse(options.body)) remote.push({ ...row, version: 1, deleted_at: null });
        return new Response(null, { status: 201 });
      }
      const cursor = Number(url.searchParams.get('sort_order').slice(3));
      return Response.json(remote.filter(row => row.sort_order > cursor).slice(0, 7));
    },
  });
  await assert.rejects(migrateRows(expected, api, { verifyOnly: true }), /missing 27/);
  assert.equal(writes, 0);
  assert.deepEqual(await migrateRows(expected, api), { verified: 27, alreadyPresent: 0, submitted: 27 });
  assert.deepEqual(await migrateRows(expected, api), { verified: 27, alreadyPresent: 27, submitted: 0 });
  assert.equal(writes, 1);
  remote[1].recipe.ingredients.reverse();
  await assert.rejects(migrateRows(expected, api), /Existing rows differ/);
  assert.equal(writes, 1);
});
