import { setStatus } from './account.js';
import { escapeHTML, recipeURL } from './common.js';
import { adjustAmount, formatIngredient, parseIngredient, quantityStep } from './ingredients.js';
import { recipeFields, validateRecipe } from './recipe-data.js';
import { announceRecipeChange, loadAdminRecipe, saveRecipe } from './recipe-store.js';

let openEditor;

export function editorIsOpen() { return Boolean(openEditor); }

const quickFields = ['portions', 'prepTime'];
const rowLabels = { up: 'Zutat nach oben', down: 'Zutat nach unten', remove: 'Zutat entfernen' };

function fieldMarkup(key) {
  const field = recipeFields[key];
  return `<label class="work-field">${field.label}<input name="${key}" type="${field.number ? 'number' : 'text'}"
    ${field.number ? 'min="0" step="1" inputmode="numeric"' : ''}${field.max ? ' maxlength="' + field.max + '"' : ''}></label>`;
}

function addIngredient(list, parts, source, isOriginal = true) {
  const original = parseIngredient(source);
  const row = document.createElement('li');
  row.className = 'ingredient-edit-row';
  row.innerHTML = `
    <label class="work-field ingredient-name">Zutat<input data-part="name"></label>
    <div class="ingredient-quantity">
      <button class="button ingredient-icon" type="button" data-step="-1" aria-label="Menge verringern">−</button>
      <label class="work-field">Menge<input data-part="amount"></label>
      <button class="button ingredient-icon" type="button" data-step="1" aria-label="Menge erhöhen">+</button>
    </div>
    <label class="work-field ingredient-unit">Einheit<input data-part="unit"></label>
    <div class="ingredient-order">
      ${Object.entries(rowLabels).map(([action, label], i) => `<button class="button ingredient-icon" type="button" data-row="${action}" aria-label="${label}" title="${label}">${['↑', '↓', '×'][i]}</button>`).join('')}
    </div>`;
  row.querySelectorAll('[data-part]').forEach(input => { input.value = original[input.dataset.part]; });
  parts.set(row, { original, isOriginal });
  list.append(row);
  updateQuantityButtons(row);
  return row;
}

function updateQuantityButtons(row) {
  const amount = row.querySelector('[data-part=amount]').value;
  row.querySelectorAll('[data-step]').forEach(button => {
    const next = adjustAmount(amount, Number(button.dataset.step), quantityStep(amount));
    button.disabled = next === null || (Number(button.dataset.step) < 0 && Number(amount.replace(',', '.')) === 0);
  });
}

function equal(left, right) {
  if (left === right) return true;
  return JSON.stringify(left) === JSON.stringify(right);
}

export function openRecipeEditor(row, { onSave, isAdmin }) {
  if (openEditor) return;
  let base = row.recipe;
  let version = row.version;
  let busy = false;
  const dialog = document.createElement('dialog');
  dialog.className = 'work-dialog recipe-editor';
  dialog.setAttribute('aria-labelledby', 'editorTitle');
  dialog.innerHTML = `
    <h2 id="editorTitle">Rezept bearbeiten</h2>
    <form class="work-form">
      <fieldset class="editor-fields" aria-label="Rezept">
        <p class="editor-note">Hier bearbeitest du die Originalmengen des Rezepts.</p>
        <fieldset class="editor-grid"><legend>Rezeptangaben</legend>${quickFields.map(fieldMarkup).join('')}</fieldset>
        <fieldset><legend>Zutaten</legend>
          <ol class="ingredient-edit-list"></ol>
          <button type="button" class="button" data-add-ingredient>Zutat hinzufügen</button>
        </fieldset>
        <label class="work-field">Zubereitung<textarea name="instructions" rows="7"></textarea></label>
      </fieldset>
      <div class="editor-save">
        <p class="work-status" role="status" aria-live="polite"></p>
        <div class="work-actions" data-conflict hidden>
          <a class="text-link" href="${escapeHTML(recipeURL(row))}" target="_blank" rel="noopener noreferrer">Aktuelles Rezept ansehen</a>
          <button class="button" type="button" data-reconcile>Änderungen abgleichen</button>
        </div>
        <div class="work-actions">
          <button class="button primary-button" type="submit">Speichern</button>
          <button class="button" type="button" data-cancel>Abbrechen</button>
        </div>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  const fieldset = form.querySelector('.editor-fields');
  const list = form.querySelector('ol');
  const parts = new WeakMap();
  const submit = form.querySelector('[type=submit]');
  const cancel = form.querySelector('[data-cancel]');
  const conflict = form.querySelector('[data-conflict]');
  const status = form.querySelector('[role=status]');
  let displayed;

  function values(document) {
    return {
      portions: String(document.portions ?? ''),
      prepTime: String(document.prepTime ?? ''),
      instructions: document.instructions.replace(/\\n/g, '\n'),
    };
  }

  function populate(document) {
    displayed = values(base);
    for (const [name, value] of Object.entries(values(document))) form.elements[name].value = value;
    list.replaceChildren();
    for (const text of document.ingredients) addIngredient(list, parts, text);
  }

  function draft() {
    const recipe = { ...base };
    for (const key of quickFields) {
      const input = form.elements[key];
      if (input.value === displayed[key]) continue;
      if (input.value === '') delete recipe[key];
      else recipe[key] = recipeFields[key].number ? input.valueAsNumber : input.value.trim();
    }
    const instructions = form.elements.instructions.value;
    if (instructions !== displayed.instructions) recipe.instructions = instructions;
    recipe.ingredients = [...list.children].flatMap(row => {
      const { original, isOriginal } = parts.get(row);
      const entries = Object.fromEntries([...row.querySelectorAll('[data-part]')].map(input => [input.dataset.part, input.value]));
      const text = formatIngredient(entries, original);
      return text.trim() || (isOriginal && text === original.original) ? [text] : [];
    });
    return recipe;
  }

  function dirty() { return !equal(base, draft()); }
  function beforeLeave(event) {
    if (!busy && !dirty()) return;
    event.preventDefault();
    event.returnValue = '';
  }
  function tryClose() {
    if (!busy && (!dirty() || confirm('Ungespeicherte Änderungen verwerfen?'))) dialog.close();
  }
  function setBusy(value) {
    busy = value;
    cancel.disabled = value;
    submit.disabled = value;
    fieldset.disabled = value;
    fieldset.setAttribute('aria-busy', String(value));
    form.querySelector('[data-reconcile]').disabled = value;
  }

  list.addEventListener('input', event => {
    if (event.target.matches('[data-part=amount]')) updateQuantityButtons(event.target.closest('li'));
  });
  list.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const row = button.closest('li');
    if (button.dataset.step) {
      const amount = row.querySelector('[data-part=amount]');
      const next = adjustAmount(amount.value, Number(button.dataset.step), quantityStep(amount.value));
      if (next !== null) amount.value = next;
      updateQuantityButtons(row);
      return;
    }
    if (button.dataset.row === 'remove') {
      const neighbour = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      (neighbour?.querySelector('[data-part=name]') || form.querySelector('[data-add-ingredient]')).focus();
    }
    if (button.dataset.row === 'up' && row.previousElementSibling) list.insertBefore(row, row.previousElementSibling);
    if (button.dataset.row === 'down' && row.nextElementSibling) list.insertBefore(row.nextElementSibling, row);
    if (row.isConnected) button.focus();
  });
  form.querySelector('[data-add-ingredient]').addEventListener('click', () => {
    addIngredient(list, parts, '', false).querySelector('input').focus();
  });
  cancel.addEventListener('click', tryClose);
  dialog.addEventListener('cancel', event => { event.preventDefault(); tryClose(); });
  dialog.addEventListener('close', () => {
    openEditor = undefined;
    window.removeEventListener('beforeunload', beforeLeave);
    dialog.remove();
  });

  form.querySelector('[data-reconcile]').addEventListener('click', async () => {
    if (busy || !isAdmin()) return;
    const mine = draft();
    setBusy(true);
    try {
      const latest = await loadAdminRecipe(row.recipe_key);
      if (!latest || latest.deleted_at) {
        setStatus(status, 'Dieses Rezept liegt im Papierkorb. Stelle es wieder her, bevor du speicherst.', true);
        return;
      }
      const fields = new Set([...Object.keys(mine), ...Object.keys(base)]);
      const changes = [...fields].filter(key => !equal(mine[key], base[key]));
      const overlaps = changes.filter(key => !equal(latest.recipe[key], base[key]) && !equal(latest.recipe[key], mine[key]));
      if (overlaps.length) {
        const names = overlaps.map(key => recipeFields[key]?.label || ({ ingredients: 'Zutaten', instructions: 'Zubereitung' })[key] || key);
        if (!confirm('Auch auf einem anderen Gerät geändert: ' + names.join(', ') + '. Deine Werte für diese Felder beim nächsten Speichern übernehmen?')) return;
      }
      const merged = { ...latest.recipe };
      for (const key of changes) {
        if (Object.hasOwn(mine, key)) merged[key] = mine[key];
        else delete merged[key];
      }
      base = latest.recipe;
      version = latest.version;
      populate(merged);
      conflict.hidden = true;
      setStatus(status, 'Änderungen abgeglichen. Prüfe das Rezept und speichere erneut.');
    } catch {
      setStatus(status, 'Die aktuelle Version konnte nicht geladen werden. Dein Entwurf bleibt geöffnet.', true);
    } finally {
      setBusy(false);
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    if (!isAdmin()) {
      setStatus(status, 'Die Anmeldung ist abgelaufen. Deine Änderungen sind noch geöffnet.', true);
      return;
    }
    const recipe = draft();
    const errors = validateRecipe(recipe, { original: base });
    if (errors.length) { setStatus(status, errors.join(' '), true); return; }
    setBusy(true);
    setStatus(status, 'Speichert …');
    try {
      const saved = await saveRecipe(row.recipe_key, recipe, version);
      setBusy(false);
      dialog.close();
      announceRecipeChange(saved.recipe_key);
      onSave(saved);
    } catch (error) {
      conflict.hidden = error?.code !== '40001';
      setStatus(status, error?.code === '40001'
        ? 'Das Rezept wurde auf einem anderen Gerät geändert. Dein Entwurf ist noch geöffnet.'
        : error?.code === '42501' ? 'Deine Anmeldung oder Berechtigung ist abgelaufen.'
          : 'Speichern fehlgeschlagen. Dein Entwurf ist noch geöffnet. Bitte versuche es erneut.', true);
    } finally {
      setBusy(false);
    }
  });

  populate(base);
  openEditor = dialog;
  document.body.append(dialog);
  window.addEventListener('beforeunload', beforeLeave);
  dialog.showModal();
}
