import { readAllPages } from './recipe-data.js';
import { supabaseConfig } from './supabase-config.js';

const rowFields = 'recipe_key,sort_order,legacy_name,version,deleted_at,updated_at,recipe';
const pageSize = 250;
const sdkURL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.js';
const sdkIntegrity = 'sha384-A97u3Qnt9GZHURO9YJZRe7VQgGUeFzcv6I1oIGnUTxQrCxnpQMwR0/G8F2zt9abZ';
export const backendEnabled = supabaseConfig.enabled === true;
let clientPromise;

function timedFetch(input, options = {}) {
  if (!AbortSignal.timeout || !AbortSignal.any) return fetch(input, options);
  const timeout = AbortSignal.timeout(35000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  return fetch(input, { ...options, signal });
}

async function createBackend() {
  if (!backendEnabled) throw new Error('Das Online-Kochbuch ist noch nicht eingerichtet.');
  const url = new URL(supabaseConfig.url);
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash
    || (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))
    || !/^sb_publishable_[a-z0-9_-]+$/i.test(supabaseConfig.publishableKey)) {
    throw new Error('Die Supabase-Verbindung ist ungültig.');
  }
  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = sdkURL;
    script.integrity = sdkIntegrity;
    script.crossOrigin = 'anonymous';
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(new Error('Die Verbindung zum Online-Kochbuch konnte nicht gestartet werden.'));
    };
    document.head.append(script);
  });
  return window.supabase.createClient(url.origin, supabaseConfig.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    global: { fetch: timedFetch },
  });
}

export function backend() {
  clientPromise ??= createBackend().catch(error => {
    clientPromise = undefined;
    throw error;
  });
  return clientPromise;
}

export async function query(result) {
  const { data, error } = await result;
  if (error) throw error;
  return data;
}

async function legacyRecipes() {
  const response = await fetch('rezepte.json');
  if (!response.ok) throw new Error('Die Rezeptdatei konnte nicht geladen werden.');
  const data = await response.json();
  if (!Array.isArray(data)) throw new Error('Die Rezeptdatei ist ungültig.');
  return data.filter(recipe => recipe.id && recipe.name).map(recipe => ({ recipe }));
}

export async function loadCatalogue() {
  if (!backendEnabled) return legacyRecipes();
  const client = await backend();
  return readAllPages(cursor => query(client.from('recipe_catalogue').select('recipe_key,sort_order,recipe')
    .gt('sort_order', cursor).order('sort_order').limit(pageSize)), row => row.sort_order);
}

export async function loadRecipe(params) {
  const id = params.get('id');
  const name = params.get('name');
  if (!backendEnabled) {
    return (await legacyRecipes()).find(row => row.recipe.id === id && (!params.has('name') || row.recipe.name === name));
  }
  const key = params.get('key');
  const client = await backend();
  const active = () => client.from('recipes').select(rowFields).is('deleted_at', null);
  if (key) return query(active().eq('recipe_key', key).maybeSingle());
  if (!id) return null;
  const matches = () => active().eq('public_id', id).order('sort_order').limit(1);
  if (params.has('name')) {
    const legacy = await query(matches().eq('legacy_name', name).maybeSingle());
    if (legacy) return legacy;
    return query(matches().eq('recipe->>name', name).maybeSingle());
  }
  return query(matches().maybeSingle());
}

export async function loadAdminRecipe(key) {
  const client = await backend();
  return query(client.from('recipes').select(rowFields).eq('recipe_key', key).maybeSingle());
}

export async function listTrashedRecipes() {
  const client = await backend();
  return readAllPages(cursor => query(client.from('recipes')
    .select('recipe_key,sort_order,version,deleted_at,recipe')
    .not('deleted_at', 'is', null).gt('sort_order', cursor).order('sort_order').limit(pageSize)), row => row.sort_order);
}

export async function listRevisions(key) {
  const client = await backend();
  const rows = await readAllPages(cursor => query(client.from('recipe_revisions')
    .select('version,changed_at,changed_by,was_deleted,recipe').eq('recipe_key', key)
    .gt('version', cursor).order('version').limit(pageSize)), row => row.version);
  return rows.reverse();
}

export async function changeRecipeState(row, action, revision = null) {
  const client = await backend();
  const result = await query(client.rpc('kcooks_change_recipe_state', {
    p_key: row.recipe_key, p_version: row.version, p_action: action, p_revision: revision,
  }));
  const updated = Array.isArray(result) ? result[0] : result;
  if (updated?.recipe_key !== row.recipe_key) throw new Error('Ungültige Serverantwort.');
  announceRecipeChange(updated.recipe_key);
  return updated;
}

export async function saveRecipe(key, recipe, version = null, { importing = false } = {}) {
  const client = await backend();
  const result = await query(client.rpc('kcooks_save_recipe', {
    p_key: key, p_recipe: recipe, p_version: version, ...(importing ? { p_import: true } : {}),
  }));
  const row = Array.isArray(result) ? result[0] : result;
  if (row?.recipe_key !== key || !row.recipe) throw new Error('Ungültige Antwort beim Speichern.');
  return row;
}

export async function listRecipeRows({ includeTrash = false } = {}) {
  const client = await backend();
  return readAllPages(cursor => {
    const request = client.from('recipes').select(rowFields).gt('sort_order', cursor).order('sort_order').limit(pageSize);
    return query(includeTrash ? request : request.is('deleted_at', null));
  }, row => row.sort_order);
}

let changeChannel;
function channel() {
  if (!backendEnabled || !('BroadcastChannel' in window)) return null;
  changeChannel ??= new BroadcastChannel('kcooks-recipe-changes');
  return changeChannel;
}

export function announceRecipeChange(key) {
  channel()?.postMessage(key);
}

export function watchRecipeChanges(handler) {
  if (!backendEnabled) return;
  channel()?.addEventListener('message', event => handler(event.data));
  let timer;
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(() => handler(null), 70);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) refresh(); });
}
