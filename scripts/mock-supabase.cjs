const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { resolve } = require('node:path');

const origin = 'https://kcooks-test.supabase.co';
const sdkURL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.js';
const users = {
  admin: { id: '00000000-0000-4000-8000-000000000001', email: 'admin@example.test', role: 'authenticated' },
  visitor: { id: '00000000-0000-4000-8000-000000000002', email: 'visitor@example.test', role: 'authenticated' },
};

function jwt(user) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  return encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 }) + '.dGVzdA';
}

async function mockSupabase(context, sdkPath, sharedState) {
  const source = JSON.parse(await readFile(resolve(__dirname, '../rezepte.json'), 'utf8'));
  const rows = sharedState?.rows ?? source.flatMap((recipe, i) => recipe.id ? [{
    recipe_key: 'legacy:' + (i + 1), sort_order: i + 1,
    public_id: recipe.id, legacy_name: recipe.name, version: 1, deleted_at: null,
    updated_at: '2026-11-28T12:00:00Z', recipe,
  }] : []);
  const state = sharedState ?? { rows, failCatalogue: false, failSave: false, calls: [], files: new Set(), revisions: [] };
  function record(row) {
    state.revisions.push({
      recipe_key: row.recipe_key, version: row.version, was_deleted: Boolean(row.deleted_at),
      recipe: structuredClone(row.recipe), changed_at: new Date().toISOString(), changed_by: users.admin.id,
    });
    row.version++;
  }
  const fixture = await readFile(resolve(__dirname, '../Images/favicon.ico'));
  await context.route('**/supabase-config.js', route => route.fulfill({
    contentType: 'text/javascript',
    body: 'export const supabaseConfig = ' + JSON.stringify({
      enabled: true, url: origin, publishableKey: 'sb_publishable_test',
    }) + ';',
  }));
  await context.route(sdkURL, route => route.fulfill({
    path: sdkPath, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' },
  }));
  await context.route(origin + '/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    state.calls.push(url.pathname);
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    };
    const send = (status, value) => route.fulfill({ status, headers, ...(value === undefined ? {} : { json: value }) });
    if (request.method() === 'OPTIONS') return send(204);
    const authorization = request.headers().authorization;
    const admin = Boolean(authorization?.startsWith('Bearer ') && JSON.parse(Buffer.from(authorization.split('.')[1] || 'e30', 'base64url')).sub === users.admin.id);
    if (url.pathname === '/auth/v1/token') {
      const email = request.postDataJSON()?.email;
      const user = Object.values(users).find(candidate => candidate.email === email);
      if (!user) return send(400, { error: 'invalid_grant', msg: 'Invalid login credentials' });
      return send(200, { user, access_token: jwt(user), token_type: 'bearer', refresh_token: 'test-refresh', expires_in: 3600 });
    }
    if (url.pathname === '/auth/v1/logout') return send(204);
    if (url.pathname === '/rest/v1/rpc/kcooks_is_admin') return send(200, admin);
    if (url.pathname === '/storage/v1/object/sign/recipe-media' && request.method() === 'POST') {
      return send(200, request.postDataJSON().paths.map(path => ({
        path, signedURL: state.files.has(path) && (admin || rows.some(row => !row.deleted_at && row.recipe.image === 'recipe-media/' + path))
          ? '/object/sign/recipe-media/' + path + '?token=mock' : null,
      })));
    }
    if (url.pathname.startsWith('/storage/v1/object/sign/recipe-media/') && request.method() === 'GET') {
      return route.fulfill({ status: 200, headers, body: fixture, contentType: 'image/x-icon' });
    }
    if (url.pathname.startsWith('/storage/v1/object/recipe-media/') && request.method() === 'POST') {
      if (!admin) return send(403, { statusCode: '403' });
      const name = url.pathname.split('/').at(-1);
      if (state.files.has(name)) return send(409, { statusCode: '409' });
      assert.ok(request.postDataBuffer().length < 2 * 1024 * 1024);
      state.files.add(name);
      return send(200, { Key: 'recipe-media/' + name });
    }
    if (url.pathname === '/storage/v1/object/recipe-media' && request.method() === 'DELETE') {
      assert.equal(admin, true);
      const { prefixes } = request.postDataJSON();
      prefixes.forEach(name => {
        if (!rows.some(row => row.recipe.image === 'recipe-media/' + name)) state.files.delete(name);
      });
      return send(200, []);
    }
    if (url.pathname === '/rest/v1/rpc/kcooks_save_recipe') {
      if (!admin) return send(403, { code: '42501' });
      if (state.failSave) return send(400, { code: 'MOCK' });
      const { p_key, p_recipe, p_version } = request.postDataJSON();
      const row = rows.find(row => row.recipe_key === p_key);
      if (p_version === null) {
        const id = p_recipe.id || p_key;
        if (rows.some(item => item.public_id === id)) return send(409, { code: '23505' });
        const created = {
          recipe_key: p_key, sort_order: (rows.at(-1)?.sort_order || 1000000) + 1,
          public_id: id, legacy_name: null, version: 1, deleted_at: null,
          updated_at: new Date().toISOString(), recipe: { ...p_recipe, id },
        };
        rows.push(created);
        return send(200, created);
      }
      if (!row || row.deleted_at || row.version !== p_version) return send(409, { code: '40001' });
      record(row);
      row.recipe = { ...p_recipe, id: row.public_id };
      return send(200, row);
    }
    if (url.pathname === '/rest/v1/recipe_revisions') {
      if (!admin) return send(200, []);
      const key = url.searchParams.get('recipe_key')?.slice(3);
      const from = Number(url.searchParams.get('version')?.slice(3));
      return send(200, state.revisions.filter(entry => entry.recipe_key === key && entry.version > from));
    }
    if (url.pathname === '/rest/v1/rpc/kcooks_change_recipe_state') {
      if (!admin) return send(403, { code: '42501' });
      const { p_key, p_version, p_action, p_revision } = request.postDataJSON();
      const row = rows.find(item => item.recipe_key === p_key);
      if (!row || row.version !== p_version) return send(409, { code: '40001' });
      record(row);
      if (p_action === 'delete') row.deleted_at = new Date().toISOString();
      if (p_action === 'recover') row.deleted_at = null;
      if (p_action === 'restore') {
        row.recipe = structuredClone(state.revisions.find(entry => entry.recipe_key === p_key && entry.version === p_revision).recipe);
        row.deleted_at = null;
      }
      return send(200, row);
    }
    if (url.pathname === '/rest/v1/recipe_catalogue' || url.pathname === '/rest/v1/recipes') {
      const catalogue = url.pathname.endsWith('recipe_catalogue');
      if (catalogue && state.failCatalogue) return send(400, { code: 'MOCK', message: 'Catalogue temporarily unavailable' });
      const filter = url.searchParams;
      const result = rows.filter(row => {
        if ((catalogue || !admin || filter.get('deleted_at') === 'is.null') && row.deleted_at) return false;
        if (filter.get('deleted_at') === 'not.is.null' && !row.deleted_at) return false;
        return [...filter].every(([column, value]) => {
          if (value.startsWith('eq.')) return (column === 'recipe->>name' ? row.recipe.name : row[column]) === value.slice(3);
          if (value.startsWith('gt.')) return row[column] > Number(value.slice(3));
          return true;
        });
      }).slice(0, Math.min(75, Number(filter.get('limit') || 75)));
      return send(200, result);
    }
    assert.fail('Unexpected Supabase API call ' + url.pathname);
  });
  return state;
}

module.exports = { mockSupabase };
