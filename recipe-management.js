import { setStatus } from './account.js';
import { recipeURL } from './common.js';
import { changeRecipeState, listRevisions, listTrashedRecipes, loadAdminRecipe } from './recipe-store.js';

function control(text, handler, className = 'button') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = text;
  button.addEventListener('click', handler);
  return button;
}

export function managementDialog(title) {
  const dialog = document.createElement('dialog');
  dialog.className = 'work-dialog management-dialog';
  dialog.setAttribute('aria-labelledby', 'managementTitle');
  dialog.innerHTML = `
    <h2 id="managementTitle"></h2>
    <div class="management-content"></div>
    <p class="work-status" role="status" aria-live="polite"></p>
    <div class="work-actions management-actions"></div>`;
  dialog.querySelector('h2').textContent = title;
  // A revision can be opened from the Trash dialog.
  dialog.querySelector('h2').id = 'management-' + crypto.randomUUID();
  dialog.setAttribute('aria-labelledby', dialog.querySelector('h2').id);
  const content = dialog.querySelector('.management-content');
  const status = dialog.querySelector('[role=status]');
  const actions = dialog.querySelector('.management-actions');
  let busy = false;
  const close = control('Schließen', () => dialog.close());
  actions.append(close);
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return {
    dialog, content, status, actions,
    close: () => dialog.close(),
    get busy() { return busy; },
    setBusy(value) {
      busy = value;
      close.disabled = value;
      content.inert = value;
      content.setAttribute('aria-busy', String(value));
    },
  };
}

function dateLabel(value) {
  return new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function operationError(error, fallback) {
  if (error?.code === '40001') return 'Das Rezept wurde inzwischen geändert. Lade die aktuelle Liste und versuche es erneut.';
  if (error?.code === '42501') return 'Die Anmeldung oder Berechtigung ist abgelaufen.';
  return fallback;
}

export function openRecipeHistory(initial, onRestore) {
  const panel = managementDialog('Rezeptverlauf');
  let row = initial;
  const refresh = control('Verlauf neu laden', load, 'text-button');
  panel.actions.append(refresh);

  async function restore(revision) {
    if (panel.busy || !confirm('Diese Version wiederherstellen? Der aktuelle Stand bleibt im Verlauf erhalten.')) return;
    panel.setBusy(true);
    refresh.disabled = true;
    setStatus(panel.status, 'Version wird wiederhergestellt …');
    try {
      const updated = await changeRecipeState(row, 'restore', revision.version);
      panel.close();
      onRestore(updated);
    } catch (error) {
      setStatus(panel.status, operationError(error, 'Die Version konnte nicht wiederhergestellt werden.'), true);
    } finally {
      panel.setBusy(false);
      refresh.disabled = false;
    }
  }

  async function load() {
    if (panel.busy) return;
    panel.setBusy(true);
    refresh.disabled = true;
    setStatus(panel.status, 'Verlauf wird geladen …');
    try {
      const [latest, revisions] = await Promise.all([loadAdminRecipe(row.recipe_key), listRevisions(row.recipe_key)]);
      if (!latest) throw new Error();
      row = latest;
      panel.content.replaceChildren();
      for (const revision of revisions) {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Version ' + revision.version + ' · ' + dateLabel(revision.changed_at)
          + (revision.was_deleted ? ' · im Papierkorb' : '');
        const author = document.createElement('p');
        author.className = 'editor-note';
        author.textContent = 'Geändert von ' + (revision.changed_by ?? 'System');
        const preview = document.createElement('pre');
        preview.textContent = JSON.stringify(revision.recipe, null, 2);
        details.append(summary, author, preview, control('Diese Version wiederherstellen', () => restore(revision)));
        panel.content.append(details);
      }
      setStatus(panel.status, revisions.length ? '' : 'Für dieses Rezept gibt es noch keine früheren Versionen.');
    } catch (error) {
      setStatus(panel.status, operationError(error, 'Der Verlauf konnte nicht geladen werden.'), true);
    } finally {
      panel.setBusy(false);
      refresh.disabled = false;
    }
  }

  load();
}

export function openTrash(onRestore) {
  const panel = managementDialog('Papierkorb');
  const refresh = control('Papierkorb neu laden', () => load(), 'text-button');
  panel.actions.append(refresh);

  async function recover(row) {
    if (panel.busy) return;
    panel.setBusy(true);
    refresh.disabled = true;
    setStatus(panel.status, 'Rezept wird wiederhergestellt …');
    let updated;
    try {
      updated = await changeRecipeState(row, 'recover');
    } catch (error) {
      setStatus(panel.status, operationError(error, 'Das Rezept konnte nicht wiederhergestellt werden.'), true);
    } finally {
      panel.setBusy(false);
      refresh.disabled = false;
    }
    if (updated) restored(updated);
  }

  function restored(row) {
    onRestore(row);
    load(row);
  }

  async function load(restoredRow) {
    if (panel.busy) return;
    panel.setBusy(true);
    refresh.disabled = true;
    setStatus(panel.status, 'Papierkorb wird geladen …');
    try {
      const rows = await listTrashedRecipes();
      panel.content.replaceChildren();
      for (const row of rows) {
        const item = document.createElement('article');
        const title = document.createElement('h3');
        title.textContent = row.recipe.name;
        const date = document.createElement('p');
        date.className = 'editor-note';
        date.textContent = 'Gelöscht am ' + dateLabel(row.deleted_at);
        const actions = document.createElement('div');
        actions.className = 'work-actions';
        actions.append(control('Wiederherstellen', () => recover(row)),
          control('Verlauf ansehen', () => openRecipeHistory(row, restored), 'text-button'));
        item.append(title, date, actions);
        panel.content.append(item);
      }
      setStatus(panel.status, rows.length ? '' : 'Der Papierkorb ist leer.');
      if (restoredRow) {
        const link = document.createElement('a');
        link.className = 'text-link';
        link.href = recipeURL(restoredRow);
        link.textContent = 'Rezept öffnen';
        panel.status.replaceChildren('Rezept wiederhergestellt. ', link);
      }
    } catch (error) {
      setStatus(panel.status, operationError(error, 'Der Papierkorb konnte nicht geladen werden.'), true);
    } finally {
      panel.setBusy(false);
      refresh.disabled = false;
    }
  }

  load();
}
