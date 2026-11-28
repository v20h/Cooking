import { setStatus } from './account.js';
import { validateRecipe } from './recipe-data.js';
import { managementDialog } from './recipe-management.js';
import { announceRecipeChange, listRecipeRows, loadAdminRecipe, saveRecipe } from './recipe-store.js';

const maxBytes = 5 * 1024 * 1024;
const maxRecipes = 1000;
const nameKey = name => typeof name === 'string' ? name.normalize('NFKC').trim().toLocaleLowerCase('de-DE').replace(/\s+/g, ' ') : '';

function collect(map, key, entry) {
  if (!key) return;
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(entry);
}

export function previewImport(source, existing) {
  const recipes = Array.isArray(source) ? source : [source];
  if (!recipes.length || recipes.length > maxRecipes) throw new Error('Wähle eine Datei mit 1 bis 1.000 Rezepten.');
  const fileIDs = new Map();
  const fileNames = new Map();
  const existingIDs = new Map();
  const existingNames = new Map();
  for (const row of existing) {
    collect(existingIDs, row.recipe.id, row);
    collect(existingNames, nameKey(row.recipe.name), row);
  }
  for (const [index, recipe] of recipes.entries()) {
    collect(fileIDs, recipe?.id, index);
    collect(fileNames, nameKey(recipe?.name), index);
  }
  return recipes.map((recipe, index) => {
    const errors = validateRecipe(recipe, { importing: true });
    const id = recipe?.id;
    const name = nameKey(recipe?.name);
    const byID = typeof id === 'string' ? existingIDs.get(id) ?? [] : [];
    const byName = existingNames.get(name) ?? [];
    const alerts = [];
    if ((fileIDs.get(id)?.length ?? 0) > 1) alerts.push('Diese ID kommt mehrfach in der Datei vor.');
    if ((fileNames.get(name)?.length ?? 0) > 1) alerts.push('Dieser Name kommt mehrfach in der Datei vor.');
    if (byID.length) alerts.push('Die ID ist bereits vergeben.');
    if (byName.length) alerts.push('Ein Rezept mit diesem Namen ist bereits vorhanden.');
    const conflict = alerts.length > 0;
    const matches = [...new Map([...byID, ...byName].map(row => [row.recipe_key, row])).values()];
    if (matches.some(row => row.deleted_at)) alerts.push('Ein passendes Rezept liegt im Papierkorb.');
    if (!errors.length && (!recipe.instructions.trim() || !recipe.ingredients.some(ingredient => ingredient.trim()))) {
      alerts.push('Dieses Rezept enthält leere Zutaten oder Zubereitungsschritte.');
    }
    const options = [{ value: 'skip', label: 'Überspringen' }];
    if (!errors.length) {
      if (!byID.length) options.push({ value: 'new', label: id ? 'Mit dieser ID importieren' : 'Als neues Rezept importieren' });
      if (conflict && id) options.push({ value: 'copy', label: 'Mit neuer ID importieren' });
      for (const row of matches) {
        if (!row.deleted_at) {
          options.push({ value: 'merge:' + row.recipe_key, label: 'Zusammenführen mit ' + row.recipe.name + ' (' + row.recipe.id + ')', row });
        }
      }
    }
    return { recipe, index, errors, alerts, options, choice: errors.length || conflict ? 'skip' : 'new' };
  });
}

export async function exportRecipes() {
  const rows = await listRecipeRows();
  const json = JSON.stringify(rows.map(row => row.recipe), null, 2) + '\n';
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = 'kcooks-rezepte.json';
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return rows.length;
}

async function prepareWrite(entry, option) {
  if (entry.attempt?.action === option.value) return entry.attempt;
  let attempt;
  if (option.row) {
    const target = await loadAdminRecipe(option.row.recipe_key);
    if (!target || target.deleted_at || target.version !== option.row.version) {
      throw Object.assign(new Error(), { code: '40001' });
    }
    attempt = {
      key: target.recipe_key, version: target.version,
      recipe: { ...target.recipe, ...entry.recipe, id: target.recipe.id },
    };
  } else {
    const recipe = { ...entry.recipe };
    if (option.value === 'copy') delete recipe.id;
    attempt = { key: crypto.randomUUID(), recipe, version: null };
  }
  entry.attempt = { ...attempt, action: option.value };
  return entry.attempt;
}

function writeError(error) {
  if (error?.code === '40001') return 'Das Ziel hat sich seit der Vorschau geändert. Lade die Datei erneut.';
  if (error?.code === '23505') return 'Diese ID ist inzwischen vergeben. Prüfe die Vorschau erneut.';
  if (error?.code === '42501') return 'Die Anmeldung oder Berechtigung ist abgelaufen.';
  if (error?.code === '22023') return 'Prüfe die Felder und ob das referenzierte Foto im Speicher vorhanden ist.';
  return 'Der Eintrag konnte nicht gespeichert werden. Du kannst es erneut versuchen.';
}

export function openImport({ isAdmin, onImport }) {
  const panel = managementDialog('Rezepte importieren');
  panel.content.innerHTML = `
    <label class="work-field">JSON-Datei<input type="file" accept=".json,application/json"></label>
    <p class="editor-note">Ein Rezeptobjekt oder eine Liste. Beim Zusammenführen ersetzen die Dateiwerte nur die enthaltenen Felder.</p>
    <section class="import-preview" aria-label="Importvorschau"></section>`;
  const fileInput = panel.content.querySelector('input');
  const preview = panel.content.querySelector('.import-preview');
  const importButton = document.createElement('button');
  importButton.className = 'button primary-button';
  importButton.type = 'button';
  importButton.textContent = 'Auswahl importieren';
  importButton.disabled = true;
  panel.actions.prepend(importButton);
  let entries = [];

  function updateButton() {
    importButton.disabled = panel.busy || !entries.some(entry => !entry.saved && entry.choice !== 'skip');
  }

  function showPreview() {
    preview.replaceChildren();
    for (const entry of entries) {
      const item = document.createElement('article');
      const title = document.createElement('h3');
      title.textContent = (entry.index + 1) + '. ' + (typeof entry.recipe?.name === 'string' ? entry.recipe.name : 'Unbekanntes Rezept');
      item.append(title);
      for (const message of [...entry.errors, ...entry.alerts]) {
        const note = document.createElement('p');
        note.className = 'editor-note';
        note.textContent = message;
        item.append(note);
      }
      if (!entry.errors.length) {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Rezeptdaten ansehen';
        const data = document.createElement('pre');
        data.textContent = JSON.stringify(entry.recipe, null, 2);
        details.append(summary, data);
        const label = document.createElement('label');
        label.className = 'work-field';
        label.textContent = 'Aktion';
        const select = document.createElement('select');
        select.setAttribute('aria-label', 'Aktion für Rezept ' + (entry.index + 1));
        for (const option of entry.options) select.add(new Option(option.label, option.value));
        select.value = entry.choice;
        select.disabled = entry.saved === true;
        select.addEventListener('change', () => { entry.choice = select.value; updateButton(); });
        label.append(select);
        item.append(details, label);
      }
      if (entry.feedback) {
        const feedback = document.createElement('p');
        feedback.className = 'work-status';
        setStatus(feedback, entry.feedback, !entry.saved);
        item.append(feedback);
      }
      preview.append(item);
    }
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    entries = [];
    preview.replaceChildren();
    panel.setBusy(true);
    updateButton();
    setStatus(panel.status, 'Importvorschau wird erstellt …');
    try {
      if (file.size > maxBytes) throw new Error('Die JSON-Datei darf höchstens 5 MB groß sein.');
      let source;
      try { source = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); } catch {
        throw new Error('Die Datei enthält ungültiges JSON.');
      }
      const existing = await listRecipeRows({ includeTrash: true });
      entries = previewImport(source, existing);
      showPreview();
      setStatus(panel.status, entries.length + ' Einträge geprüft · '
        + entries.filter(entry => entry.errors.length).length + ' ungültig · '
        + entries.filter(entry => !entry.errors.length && entry.choice === 'skip').length + ' Duplikathinweise.');
    } catch (error) {
      setStatus(panel.status, error instanceof Error ? error.message : 'Die Sammlung für den Vergleich konnte nicht geladen werden.', true);
      fileInput.value = '';
    } finally {
      panel.setBusy(false);
      updateButton();
    }
  });

  importButton.addEventListener('click', async () => {
    if (panel.busy) return;
    if (!isAdmin()) { setStatus(panel.status, 'Melde dich erneut an, um Rezepte zu importieren.', true); return; }
    const writes = entries.filter(entry => !entry.saved && entry.choice !== 'skip');
    const selections = writes.map(entry => ({ entry, option: entry.options.find(option => option.value === entry.choice) }));
    const targetKeys = selections.flatMap(({ entry, option }) => option.row ? ['row:' + option.row.recipe_key]
      : option.value === 'new' && entry.recipe.id ? ['id:' + entry.recipe.id] : []);
    if (new Set(targetKeys).size !== targetKeys.length) {
      setStatus(panel.status, 'Wähle pro Zielrezept oder vorhandener Import-ID höchstens einen Eintrag.', true);
      return;
    }
    const merges = selections.filter(({ option }) => option.row).length;
    if (merges && !confirm(merges + ' vorhandene Rezepte mit den Dateiwerten zusammenführen? Der vorherige Stand bleibt im Verlauf erhalten.')) return;
    panel.setBusy(true);
    updateButton();
    let count = 0;
    let failed = 0;
    try {
      for (const { entry, option } of selections) {
        setStatus(panel.status, 'Import läuft · ' + (count + failed + 1) + ' von ' + selections.length);
        try {
          const { key, recipe, version } = await prepareWrite(entry, option);
          const row = await saveRecipe(key, recipe, version, { importing: true });
          entry.saved = true;
          entry.feedback = 'Importiert · ID ' + row.recipe.id;
          count++;
        } catch (error) {
          entry.feedback = writeError(error);
          failed++;
          if (error?.code === '42501') break;
        }
      }
    } finally {
      if (count) {
        announceRecipeChange(null);
        onImport();
      }
      showPreview();
      const imported = entries.filter(entry => entry.saved).length;
      const skipped = entries.filter(entry => !entry.saved && entry.choice === 'skip').length;
      setStatus(panel.status, imported + ' importiert · ' + skipped + ' übersprungen · ' + failed + ' fehlgeschlagen'
        + (count + failed < selections.length ? ' · ' + (selections.length - count - failed) + ' ausstehend' : '') + '.', failed > 0);
      panel.setBusy(false);
      updateButton();
    }
  });
}
