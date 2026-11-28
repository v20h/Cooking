import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { prepareMigration } from './migrate-recipes.mjs';

const modulePath = process.argv[2];
const { PGlite } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : '@electric-sql/pglite');
const db = new PGlite();
const admin = '00000000-0000-4000-8000-000000000001';
const visitor = '00000000-0000-4000-8000-000000000002';
const key = '00000000-0000-4000-8000-000000000003';
const recipes = new URL('../rezepte.json', import.meta.url);
const migrations = new URL('../supabase/migrations/', import.meta.url);

async function value(sql, args) {
  return Object.values((await db.query(sql, args)).rows[0])[0];
}
async function as(role, user = '') {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  await db.exec('set role ' + role);
}

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;
    create schema storage;
    create table storage.buckets (
      id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
    );
    create table storage.objects (bucket_id text, name text, owner_id text, created_at timestamptz, primary key (bucket_id, name));
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon, authenticated;
    grant select, insert, update, delete on storage.objects to anon, authenticated;
  `);
  for (const name of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(name, migrations), 'utf8'));
  }
  await db.query('insert into auth.users values ($1), ($2)', [admin, visitor]);
  await db.query('insert into public.recipe_admins values ($1)', [admin]);
  const original = JSON.parse(await readFile(recipes, 'utf8'));
  const migration = prepareMigration(original);
  assert.deepEqual(migration.errors, []);
  await as('service_role');
  await db.query(`
    insert into public.recipes (recipe_key, sort_order, recipe, legacy_name)
    select recipe_key, sort_order, recipe, legacy_name
    from jsonb_to_recordset($1::jsonb) as source(recipe_key text, sort_order bigint, recipe jsonb, legacy_name text)
  `, [JSON.stringify(migration.rows)]);
  const stored = await db.query('select recipe_key, sort_order, recipe, legacy_name from public.recipes order by sort_order');
  assert.deepEqual(stored.rows, migration.rows);
  assert.equal(await value("select count(*)::int from public.recipes where public_id = '25'"), 2);

  const save = 'select (public.kcooks_save_recipe($1, $2, $3)).version';
  const change = 'select (public.kcooks_change_recipe_state($1, $2, $3, $4)).version';
  const draft = { name: 'Karottensuppe', category: 'normal', instructions: 'Kochen.', ingredients: ['Karotten: 2'] };
  await as('anon');
  assert.equal(await value('select count(*)::int from public.recipes'), 515);
  assert.equal(await value('select count(*)::int from public.recipe_catalogue'), 515);
  await assert.rejects(db.query(save, [key, draft, null]), { code: '42501' });
  await assert.rejects(db.exec("update public.recipes set deleted_at = now()"), { code: '42501' });
  await assert.rejects(db.exec('select * from public.recipe_revisions'), { code: '42501' });

  await as('authenticated', visitor);
  assert.equal(await value('select public.kcooks_is_admin()'), false);
  assert.equal(await value('select count(*)::int from public.recipe_revisions'), 0);
  await assert.rejects(db.query(save, [key, draft, null]), { code: '42501' });
  await assert.rejects(db.exec('select * from public.recipe_admins'), { code: '42501' });

  await as('authenticated', admin);
  assert.equal(await value('select public.kcooks_is_admin()'), true);
  await assert.rejects(db.query(save, [key, { ...draft, ingredients: [] }, null]), { code: '22023' });
  await assert.rejects(db.query(save, [key, { ...draft, id: '25' }, null]), { code: '23505' });
  await assert.rejects(db.query(save, [key, { ...draft, ingredients: [3, 'Karotten: 2'] }, null]), { code: '23514' });
  assert.equal(await value(save, [key, draft, null]), 1);
  assert.equal(await value(save, [key, draft, null]), 1);
  const edited = { ...draft, ingredients: ['Karotten: 3'], extra: { keep: true } };
  assert.equal(await value(save, [key, edited, 1]), 2);
  assert.equal(await value(save, [key, edited, 1]), 2);
  await assert.rejects(db.query(save, [key, draft, 1]), { code: '40001' });
  assert.equal(await value('select changed_by from public.recipe_revisions where recipe_key = $1', [key]), admin);
  assert.equal(await value(change, [key, 2, 'delete', null]), 3);

  await as('anon');
  assert.equal(await value('select count(*)::int from public.recipes where recipe_key = $1', [key]), 0);
  await as('authenticated', visitor);
  assert.equal(await value('select count(*)::int from public.recipes where recipe_key = $1', [key]), 0);
  assert.equal(await value('select count(*)::int from public.recipe_revisions'), 0);
  await assert.rejects(db.query(change, [key, 3, 'recover', null]), { code: '42501' });

  await as('authenticated', admin);
  assert.equal(await value(change, [key, 3, 'recover', null]), 4);
  assert.equal(await value(change, [key, 4, 'restore', 1]), 5);
  assert.deepEqual(await value('select recipe from public.recipes where recipe_key = $1', [key]), { ...draft, id: key });
  assert.equal(await value('select count(*)::int from public.recipe_revisions where recipe_key = $1', [key]), 4);

  const file = '00000000-0000-4000-8000-000000000004.webp';
  const spare = '00000000-0000-4000-8000-000000000005.jpg';
  const withImage = { ...draft, image: 'recipe-media/' + file };
  const insertObject = "insert into storage.objects values ('recipe-media', $1, $2, now())";
  await assert.rejects(db.query(save, [key, withImage, 5]), { code: '22023' });
  await as('authenticated', visitor);
  await assert.rejects(db.query(insertObject, [file, visitor]), { code: '42501' });
  await as('authenticated', admin);
  await assert.rejects(db.query(insertObject, ['file.svg', admin]), { code: '42501' });
  await db.query(insertObject, [file, admin]);
  await db.query(insertObject, [spare, admin]);
  await as('anon');
  assert.equal(await value('select count(*)::int from storage.objects'), 0);
  await as('authenticated', admin);
  assert.equal(await value(save, [key, withImage, 5]), 6);
  await as('anon');
  assert.equal(await value('select name from storage.objects'), file);
  await as('authenticated', admin);
  assert.equal(await value(change, [key, 6, 'delete', null]), 7);
  await as('anon');
  assert.equal(await value('select count(*)::int from storage.objects'), 0);
  await as('authenticated', admin);
  assert.equal(await value(change, [key, 7, 'restore', 5]), 8);
  const removeObject = 'delete from storage.objects where name = $1';
  assert.equal((await db.query(removeObject, [file])).affectedRows, 0);
  assert.equal((await db.query(removeObject, [spare])).affectedRows, 1);
  const importSave = 'select (public.kcooks_save_recipe($1, $2, null, true)).version';
  const sparse = { ...draft, name: 'Legacy recipe', ingredients: [], instructions: '' };
  const importedKey = '00000000-0000-4000-8000-000000000006';
  await as('authenticated', visitor);
  await assert.rejects(db.query(importSave, [importedKey, sparse]), { code: '42501' });
  await as('authenticated', admin);
  assert.equal(await value(importSave, [importedKey, sparse]), 1);
  assert.ok(await value('select sort_order from public.recipes where recipe_key = $1', [importedKey]) >= 1000000);
  console.log('PostgreSQL: original collection, RLS, versioned writes, revision recovery and protected storage metadata passed.');
} finally {
  await db.close();
}
