import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const project = URL.parse(process.env.SUPABASE_URL ?? '');
const key = process.env.SUPABASE_PUBLISHABLE_KEY;
const email = process.env.SUPABASE_TEST_EMAIL;
const password = process.env.SUPABASE_TEST_PASSWORD;
if (!project || project.protocol !== 'https:' || project.pathname !== '/' || project.username || project.password
  || project.search || project.hash || !project.hostname.endsWith('.supabase.co')
  || !key?.startsWith('sb_publishable_') || !email || !password) {
  throw new Error('Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_TEST_EMAIL and SUPABASE_TEST_PASSWORD.');
}

async function request(path, { token, body } = {}) {
  const response = await fetch(new URL(path, project), {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      apikey: key,
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15000),
  });
  return { status: response.status, data: await response.json().catch(() => undefined) };
}

async function assertAccess(role, token) {
  const opts = { token };
  const active = await request('/rest/v1/recipe_catalogue?select=recipe_key&limit=1', opts);
  assert.equal(active.status, 200, role + ': active catalogue read');
  assert.equal(active.data.length, 1, role + ': expected a migrated collection');

  const trashed = await request('/rest/v1/recipes?select=recipe_key&deleted_at=not.is.null&limit=1', opts);
  assert.equal(trashed.status, 200, role + ': recipe read');
  assert.equal(trashed.data.length, 0, role + ': deleted recipes must be hidden');

  const revisions = await request('/rest/v1/recipe_revisions?select=version&limit=1', opts);
  if (token) {
    assert.equal(revisions.status, 200, role + ': revision RLS check');
    assert.equal(revisions.data.length, 0, role + ': revisions must be hidden');
  } else {
    assert.ok([401, 403].includes(revisions.status), role + ': revision table must be denied');
  }

  // These rows and targets cannot be saved even if a permission is misconfigured.
  const table = await request('/rest/v1/recipes', { ...opts, body: { recipe_key: null, recipe: {} } });
  assert.ok([401, 403].includes(table.status) && table.data?.code === '42501', role + ': direct recipe write must be denied');
  for (const [rpc, body] of [
    ['kcooks_save_recipe', { p_key: randomUUID(), p_recipe: {}, p_version: 1 }],
    ['kcooks_change_recipe_state', { p_key: randomUUID(), p_version: 1, p_action: 'delete', p_revision: null }],
  ]) {
    const result = await request('/rest/v1/rpc/' + rpc, { ...opts, body });
    assert.ok(([401, 403].includes(result.status) && result.data?.code === '42501')
      || (!token && result.status === 404 && result.data?.code === 'PGRST202'), role + ': ' + rpc + ' must be denied');
  }
  console.log(role + ': active reads allowed, restricted reads and writes denied.');
}

try {
  await assertAccess('Unauthenticated', undefined);
  const login = await request('/auth/v1/token?grant_type=password', { body: { email, password } });
  assert.equal(login.status, 200, 'The non-administrator test account could not sign in.');
  const token = login.data?.access_token;
  assert.equal(typeof token, 'string', 'Supabase Auth did not return an access token.');
  try {
    const allowed = await request('/rest/v1/rpc/kcooks_is_admin', { token, body: {} });
    assert.equal(allowed.status, 200, 'The administrator check failed.');
    assert.equal(allowed.data, false, 'Use an account with no recipe_admins entry.');
    await assertAccess('Authenticated non-administrator', token);
  } finally {
    await request('/auth/v1/logout?scope=local', { token, body: {} }).catch(() => {});
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
