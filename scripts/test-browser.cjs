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
    await login(page, 'visitor@example.test');
    await page.getByText('Dieses Konto hat keine Berechtigung zur Rezeptverwaltung.').waitFor();
    await page.getByRole('button', { name: 'Schließen' }).click();
    await page.getByRole('button', { name: 'Abmelden' }).click();
    await login(page, 'admin@example.test');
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

async function login(page, email) {
      await page.getByRole('button', { name: 'Anmelden' }).click();
      await page.getByLabel('E-Mail').fill(email);
      await page.getByLabel('Passwort').fill('test-password');
      await page.getByRole('dialog').getByRole('button', { name: 'Anmelden' }).click();
    }

async function testQuickEdit(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 360, height: 760 } });
  const { mockSupabase } = require('./mock-supabase.cjs');
  const state = await mockSupabase(context, process.env.SUPABASE_SDK_PATH);
  try {
    const page = await context.newPage();
    const row = state.rows[0];
    Object.assign(row.recipe, { portions: '4', ingredients: ['Karotten: 2', 'Salz: nach Geschmack'] });
    const detailURL = origin + '/detail.html?id=' + row.public_id;
    await page.goto(detailURL);
    await page.locator('#portionInput').fill('6');
    assert.equal(await page.locator('#detailZutaten li').first().textContent(), 'Karotten: 3');
    assert.equal(await page.locator('#quickEdit').isVisible(), false);
    await login(page, 'admin@example.test');
    await page.locator('#quickEdit').click();
    const editor = page.getByRole('dialog', { name: 'Rezept bearbeiten' });
    const originalAmount = editor.getByLabel('Menge', { exact: true }).first();
    assert.equal(await originalAmount.inputValue(), '2');
    await editor.getByRole('button', { name: 'Menge erhöhen' }).first().click();
    assert.equal(await originalAmount.inputValue(), '3');
    assert.equal(await editor.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth + 1), true);
    assert.equal(row.recipe.ingredients[0], 'Karotten: 2');
    state.failSave = true;
    await editor.getByRole('button', { name: 'Speichern' }).click();
    await editor.getByText(/Speichern fehlgeschlagen/).waitFor();
    assert.equal(await originalAmount.inputValue(), '3');
    state.failSave = false;
    row.recipe.instructions = 'Andere Änderung.\nFertig!';
    row.version++;
    await editor.getByRole('button', { name: 'Speichern' }).click();
    await editor.getByText(/anderen Gerät geändert/).waitFor();
    await editor.getByRole('button', { name: 'Änderungen abgleichen' }).click();
    await editor.getByText(/Änderungen abgeglichen/).waitFor();
    assert.equal(await originalAmount.inputValue(), '3');
    assert.match(await editor.getByLabel('Zubereitung', { exact: true }).inputValue(), /Andere Änderung/);
    await editor.getByRole('button', { name: 'Speichern' }).click();
    await page.getByText('Rezept gespeichert.').waitFor();
    assert.equal(await page.locator('#detailZutaten li').first().textContent(), 'Karotten: 4,5');
    assert.equal(row.recipe.ingredients[0], 'Karotten: 3');
    await page.reload();
    await page.locator('#detailZutaten li').first().waitFor();
    assert.equal(await page.locator('#detailZutaten li').first().textContent(), 'Karotten: 3');
    await page.locator('#quickEdit').click();
    await originalAmount.fill('9');
    page.once('dialog', dialog => dialog.dismiss());
    await editor.getByRole('button', { name: 'Abbrechen' }).click();
    assert.equal(await editor.isVisible(), true);
    assert.equal(row.recipe.ingredients[0], 'Karotten: 3');
    console.log('Chromium: mobile quick edit, display-only scaling, draft protection, failed save, concurrent rebase and refresh passed.');
  } finally {
    await context.close();
  }
}

async function testFullEditor(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  const { mockSupabase } = require('./mock-supabase.cjs');
  const state = await mockSupabase(context, process.env.SUPABASE_SDK_PATH);
  try {
    const page = await context.newPage();
    await page.goto(origin);
    await login(page, 'admin@example.test');
    await page.locator('#newRecipe').click();
    const editor = page.getByRole('dialog', { name: 'Neues Rezept' });
    await editor.getByLabel('Rezeptname').fill('Karottensuppe vom Test');
    await editor.getByLabel('Kategorie').selectOption('Airfryer');
    await editor.getByLabel('Portionen', { exact: true }).fill('4');
    await editor.getByLabel('Zubereitungszeit (Minuten)').fill('35');
    await editor.getByLabel('Schwierigkeit').selectOption('easy');
    await editor.getByLabel('Küche').selectOption('indian');
    await editor.getByLabel('Gerichtstyp').selectOption('soup');
    await editor.getByLabel('Hauptgericht').check();
    await editor.getByLabel('Kochbuchseite').fill('12');
    await editor.getByLabel('Bild (URL oder vorhandener Bildpfad)').fill(state.rows[0].recipe.image);
    await editor.getByLabel('Zutat', { exact: true }).first().fill('Karotten');
    await editor.getByLabel('Menge', { exact: true }).first().fill('4');
    await editor.getByRole('button', { name: 'Zutat hinzufügen' }).click();
    await editor.getByLabel('Zutat', { exact: true }).last().fill('Salz');
    await editor.getByLabel('Menge', { exact: true }).last().fill('nach Geschmack');
    await editor.getByRole('button', { name: 'Zutat nach oben' }).last().click();
    await editor.getByLabel('Zubereitung', { exact: true }).fill('Schneiden.\nKochen.');
    await editor.getByText('Weitere Rezeptfelder (JSON)').first().click();
    await editor.getByLabel('Weitere Rezeptfelder (JSON)').fill('{"family":{"favourite":true}}');
    await editor.getByRole('button', { name: 'Speichern' }).click();
    await page.getByText(/Rezept erstellt/).waitFor();
    assert.match(state.rows.at(-1).public_id, /^[a-z0-9-]{36}$/);
    assert.deepEqual(state.rows.at(-1).recipe.ingredients, ['Salz: nach Geschmack', 'Karotten: 4']);
    await page.locator('#mySearchbar').fill('Karottensuppe vom Test');
    await page.locator('[data-category="Airfryer"]').click();
    await page.locator('#toggleFilters').click();
    await page.locator('#filterGroups input[value="indian"]').check();
    await page.locator('#randomButton').click();
    await page.getByRole('heading', { name: 'Karottensuppe vom Test' }).waitFor();
    await page.getByRole('link', { name: 'Rezept öffnen' }).click();
    await page.locator('#quickEdit').click();
    await page.getByRole('button', { name: 'Alle Rezeptfelder bearbeiten' }).click();
    await page.getByLabel('Kochbuchseite').fill('13');
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.getByText('Rezept gespeichert.').waitFor();
    assert.deepEqual(state.rows.at(-1).recipe.family, { favourite: true });
    assert.equal(state.rows.at(-1).recipe.page, 13);
    assert.equal(state.rows.at(-1).recipe.mainDish, true);
    const original = structuredClone(state.rows.at(-1));
    await page.getByRole('button', { name: 'Rezept duplizieren' }).click();
    const copy = page.getByRole('dialog', { name: 'Rezept duplizieren' });
    assert.equal(await copy.getByLabel('Rezeptname').inputValue(), original.recipe.name);
    await copy.getByLabel('Rezeptname').fill('Familienrezept');
    await copy.getByRole('button', { name: 'Speichern' }).click();
    await page.getByRole('link', { name: 'Kopie öffnen' }).waitFor();
    const cloned = state.rows.at(-1);
    assert.notEqual(cloned.public_id, original.public_id);
    assert.deepEqual(cloned.recipe, { ...original.recipe, id: cloned.public_id, name: 'Familienrezept' });
    assert.deepEqual(state.rows.at(-2), original);
    console.log('Chromium: creation, ordering, full editing, unknown fields, new-recipe search and filters passed.');
  } finally {
    await context.close();
  }
}

async function testImages(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const { mockSupabase } = require('./mock-supabase.cjs');
  const state = await mockSupabase(context, process.env.SUPABASE_SDK_PATH);
  try {
    const row = state.rows[0];
    const oldImage = row.recipe.image;
    const page = await context.newPage();
    await page.goto(origin + '/detail.html?id=' + row.public_id);
    await login(page, 'admin@example.test');
    await page.locator('#quickEdit').click();
    await page.getByRole('button', { name: 'Alle Rezeptfelder bearbeiten' }).click();
    const file = page.getByLabel('Foto hochladen');
    await file.setInputFiles({ name: 'bad.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
    await page.getByText('Wähle ein Foto im JPEG-', { exact: false }).waitFor();
    await file.setInputFiles(resolve(root, oldImage));
    await page.getByText(/KB nach Komprimierung/).waitFor();
    assert.match(await page.getByAltText('Bildvorschau').getAttribute('src'), /^blob:/);
    assert.equal(state.files.size, 0);
    state.failSave = true;
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.getByText(/Speichern fehlgeschlagen/).waitFor();
    assert.equal(state.files.size, 1);
    assert.equal(row.recipe.image, oldImage);
    state.failSave = false;
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.getByText('Rezept gespeichert.').waitFor();
    assert.equal(state.files.size, 1);
    assert.match(row.recipe.image, /^recipe-media\/[a-f0-9-]+\.(?:webp|jpg)$/);
    await page.waitForFunction(() => document.querySelector('#detailImg')?.naturalWidth > 0);
    assert.match(await page.locator('#detailImg').getAttribute('src'), /\/object\/sign\/recipe-media\//);
    const publicPage = await browser.newPage();
    try {
      await mockSupabase(publicPage.context(), process.env.SUPABASE_SDK_PATH).then(publicState => {
        publicState.rows[0].recipe.image = row.recipe.image;
        publicState.files.add(row.recipe.image.split('/').at(-1));
      });
      await publicPage.goto(origin + '/detail.html?id=' + row.public_id);
      await publicPage.waitForFunction(() => document.querySelector('#detailImg')?.naturalWidth > 0);
      assert.equal(await publicPage.locator('#quickEdit').isVisible(), false);
    } finally {
      await publicPage.close();
    }
    console.log('Chromium: image type checks, compression preview, failed-save retry, replacement and public signed read passed.');
  } finally {
    await context.close();
  }
}

async function testRecovery(browser, origin) {
  const { mockSupabase } = require('./mock-supabase.cjs');
  const context = await browser.newContext();
  const guest = await browser.newContext();
  const state = await mockSupabase(context, process.env.SUPABASE_SDK_PATH);
  await mockSupabase(guest, process.env.SUPABASE_SDK_PATH, state);
  try {
    const row = state.rows[0];
    row.recipe.ingredients = ['Karotten: 2'];
    const page = await context.newPage();
    const visitor = await guest.newPage();
    const url = origin + '/detail.html?id=' + row.public_id;
    await page.goto(url);
    await login(page, 'admin@example.test');
    await page.locator('#quickEdit').click();
    await page.getByLabel('Menge', { exact: true }).fill('3');
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.getByText('Rezept gespeichert.').waitFor();
    await visitor.goto(url);
    await visitor.getByText('Karotten: 3').waitFor();
    await page.getByRole('button', { name: 'Verlauf', exact: true }).click();
    const history = page.getByRole('dialog', { name: 'Rezeptverlauf' });
    await history.getByText(/^Version 1 ·/).click();
    await history.getByText(/"Karotten: 2"/).waitFor();
    page.once('dialog', dialog => dialog.accept());
    await history.getByRole('button', { name: 'Diese Version wiederherstellen' }).click();
    await page.getByText('Version wiederhergestellt.').waitFor();
    assert.equal(row.recipe.ingredients[0], 'Karotten: 2');
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'In den Papierkorb' }).click();
    await page.getByText('Rezept in den Papierkorb verschoben.').waitFor();
    await visitor.reload();
    await visitor.getByText('Dieses Rezept finden wir leider nicht.').waitFor();
    await page.getByRole('link', { name: 'Zurück zur Sammlung' }).click();
    await page.locator('#openTrash').click();
    const trash = page.getByRole('dialog', { name: 'Papierkorb' });
    await trash.getByRole('heading', { name: row.recipe.name }).waitFor();
    await trash.getByRole('button', { name: 'Wiederherstellen', exact: true }).click();
    await trash.getByText(/Rezept wiederhergestellt/).waitFor();
    await visitor.reload();
    await visitor.getByText('Karotten: 2').waitFor();
    console.log('Chromium: revision inspection and restore, disappearance in a separate public session, and trash recovery passed.');
  } finally {
    await context.close();
    await guest.close();
  }
}

async function testTransfer(browser, origin) {
  const { readFile } = require('node:fs/promises');
  const { mockSupabase } = require('./mock-supabase.cjs');
  const context = await browser.newContext({ acceptDownloads: true });
  const state = await mockSupabase(context, process.env.SUPABASE_SDK_PATH);
  try {
    const page = await context.newPage();
    const existing = state.rows[0];
    existing.recipe.custom = { preserve: true };
    state.rows[1].deleted_at = '2026-11-28T13:00:00Z';
    await page.goto(origin);
    await page.locator('.card').first().waitFor();
    assert.equal(await page.locator('#importRecipes').isVisible(), false);
    await login(page, 'admin@example.test');
    await page.getByRole('button', { name: 'JSON importieren' }).click();
    const importer = page.getByRole('dialog', { name: 'Rezepte importieren' });
    const valid = { category: 'normal', ingredients: ['Karotten: 3'], instructions: 'Kochen.' };
    const entries = [
      { ...valid, id: existing.public_id, name: existing.recipe.name },
      { ...valid, name: 'Importierte Suppe' },
      { ...valid, id: existing.public_id, name: 'Importiertes Familienrezept' },
      { name: 'Ungültig' },
    ];
    await importer.getByLabel('JSON-Datei').setInputFiles({
      name: 'import.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(entries)),
    });
    await importer.getByText(/4 Einträge geprüft/).waitFor();
    assert.equal(await importer.getByLabel('Aktion für Rezept 1').inputValue(), 'skip');
    assert.equal(await importer.getByLabel('Aktion für Rezept 3').inputValue(), 'skip');
    assert.equal(existing.version, 1);
    await importer.getByLabel('Aktion für Rezept 1').selectOption('merge:' + existing.recipe_key);
    await importer.getByLabel('Aktion für Rezept 3').selectOption('copy');
    page.once('dialog', dialog => dialog.accept());
    await importer.getByRole('button', { name: 'Auswahl importieren' }).click();
    await importer.getByText(/3 importiert · 1 übersprungen · 0 fehlgeschlagen/).waitFor();
    assert.equal(existing.version, 2);
    assert.deepEqual(existing.recipe.custom, { preserve: true });
    assert.equal(state.rows.length, 517);
    await importer.getByRole('button', { name: 'Schließen' }).click();
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: 'JSON exportieren' }).click();
    const download = await pending;
    assert.equal(download.suggestedFilename(), 'kcooks-rezepte.json');
    const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
    assert.deepEqual(exported, state.rows.filter(row => !row.deleted_at).map(row => row.recipe));
    await page.getByText('516 Rezepte exportiert.').waitFor();
    console.log('Chromium: multi-recipe import preview, duplicate decisions, merge, invalid records and complete active JSON export passed.');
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
      if (process.env.SUPABASE_SDK_PATH) {
        await testAuth(browser, origin);
        await testQuickEdit(browser, origin);
        await testFullEditor(browser, origin);
        await testImages(browser, origin);
        await testRecovery(browser, origin);
        await testTransfer(browser, origin);
      }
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
