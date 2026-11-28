const assert = require('node:assert/strict');
const { createReadStream } = require('node:fs');
const { stat } = require('node:fs/promises');
const { createServer } = require('node:http');
const { extname, resolve, sep } = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = resolve(__dirname, '..');
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
};
const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    assert.ok(file.startsWith(root + sep));
    const firstFolder = file.slice(root.length + 1).split(sep)[0];
    assert.ok(!firstFolder.startsWith('.') && !['scripts', 'supabase', 'node_modules'].includes(firstFolder));
    assert.ok((await stat(file)).isFile());
    res.writeHead(200, { 'Content-Type': types[extname(file).toLowerCase()] || 'application/octet-stream' });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404).end();
  }
});

async function testPublic(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  await page.goto(origin);
  await page.locator('.card').first().waitFor();
  assert.equal(await page.locator('.card').count(), 9);
  assert.match(await page.locator('#recipeTotal').textContent(), /515/);
  const first = await page.locator('.card').first().getAttribute('href');
  await page.locator('#nextPage').click();
  assert.match(await page.locator('#pageLabel').textContent(), /Seite 2 /);
  assert.notEqual(await page.locator('.card').first().getAttribute('href'), first);
  await page.locator('#themeToggle').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await page.locator('#mySearchbar').fill('Ravioli-Lasagne');
  await page.getByRole('heading', { name: 'Ravioli-Lasagne mit Hackfleisch' }).waitFor();
  await page.locator('.card').first().click();
  await page.getByRole('heading', { name: 'Ravioli-Lasagne mit Hackfleisch' }).waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  assert.equal(await page.locator('#detailImg').evaluate(img => img.complete && img.naturalWidth > 0), true);
  await page.locator('#detailZutaten input').first().check();
  await page.goto(origin + '/detail.html?id=25');
  await page.getByRole('heading', { name: 'Kartoffel-Hackfleisch-Auflauf mit Röstzwiebelkruste' }).waitFor();
  await page.goto(origin);
  await page.locator('[data-category="Airfryer"]').click();
  const cards = page.locator('.card');
  await cards.first().waitFor();
  assert.equal(await page.locator('.card .recipeCategory').first().textContent(), 'Airfryer');
  await page.locator('#toggleFilters').click();
  await page.locator('#filterGroups input[value="easy"]').check();
  await page.locator('#randomButton').click();
  assert.ok(await cards.count() <= 3);
  assert.equal(await page.locator('#pagination').isVisible(), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  await page.close();
}

async function testAuth(browser, origin) {
  const context = await browser.newContext();
  const { mockSupabase } = require('./mock-supabase.cjs');
  const state = await mockSupabase(context, process.env.SUPABASE_SDK_PATH);
  try {
    const page = await context.newPage();
    await page.goto(origin);
    await page.locator('.card').first().waitFor();
    assert.match(await page.locator('#recipeTotal').textContent(), /515/);
    assert.ok(state.calls.filter(path => path === '/rest/v1/recipe_catalogue').length >= 8);
    assert.match(await page.locator('.card').first().getAttribute('href'), /key=legacy/);
    await page.goto(origin + '/detail.html?id=25&name=Ravioli-Lasagne+mit+Hackfleisch');
    await page.getByRole('heading', { name: 'Ravioli-Lasagne mit Hackfleisch' }).waitFor();
    async function login(email) {
      await page.getByRole('button', { name: 'Anmelden' }).click();
      await page.getByLabel('E-Mail').fill(email);
      await page.getByLabel('Passwort').fill('test-password');
      await page.getByRole('dialog').getByRole('button', { name: 'Anmelden' }).click();
    }
    await login('visitor@example.test');
    await page.getByText('Dieses Konto hat keine Berechtigung zur Rezeptverwaltung.').waitFor();
    await page.getByRole('button', { name: 'Schließen' }).click();
    await page.getByRole('button', { name: 'Abmelden' }).click();
    await login('admin@example.test');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.reload();
    await page.getByRole('button', { name: 'Abmelden' }).waitFor();
    await page.getByRole('button', { name: 'Abmelden' }).click();
    await page.getByRole('button', { name: 'Anmelden' }).waitFor();
    state.failCatalogue = true;
    await page.goto(origin);
    await page.getByRole('button', { name: 'Erneut versuchen' }).waitFor();
    assert.equal(await page.locator('.card').count(), 0);
    state.failCatalogue = false;
    await page.getByRole('button', { name: 'Erneut versuchen' }).click();
    await page.locator('.card').first().waitFor();
    console.log('Chromium with mocked Supabase HTTP: server-capped pages, aliases, sign-in, allowlist, session retention, logout and retry passed.');
  } finally {
    await context.close();
  }
}

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
    try {
      await testPublic(browser, origin);
      if (process.env.SUPABASE_SDK_PATH) await testAuth(browser, origin);
      console.log('Chromium: 515 recipes, images, duplicate URLs, pagination, search, filters, random, and mobile dark mode passed.');
    } finally {
      await browser.close();
    }
  } finally {
    server.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
