import { setStatus } from './account.js';
import { escapeHTML, recipeURL } from './common.js';
import { adjustAmount, formatIngredient, parseIngredient, quantityStep } from './ingredients.js';
import { recipeFields, safeAssetURL, validateRecipe } from './recipe-data.js';
import { discardImage, prepareImage, resolveImage, uploadImage } from './recipe-images.js';
import { announceRecipeChange, loadAdminRecipe, loadCatalogue, saveRecipe } from './recipe-store.js';

let openEditor;

export function editorIsOpen() { return Boolean(openEditor); }

const quickFields = ['portions', 'prepTime'];
const fullFields = Object.keys(recipeFields).filter(key => !quickFields.includes(key));
const knownFields = new Set([...Object.keys(recipeFields), 'id', 'ingredients', 'instructions']);
const rowLabels = { up: 'Zutat nach oben', down: 'Zutat nach unten', remove: 'Zutat entfernen' };

function fieldMarkup(key) {
  const field = recipeFields[key];
  if (field.boolean) return `<div class="editor-boolean">
    <label class="work-checkbox"><input name="${key}" type="checkbox">${field.label}</label>
    <button type="button" class="text-button" data-unset-boolean="${key}">Ohne Angabe</button>
  </div>`;
  if (field.choices) return `<label class="work-field">${field.label}<select name="${key}" ${field.required ? 'required' : ''}>
    <option value="">Auswählen</option>${Object.entries(field.choices).map(([value, label]) => `<option value="${escapeHTML(value)}">${escapeHTML(label)}</option>`).join('')}
  </select></label>`;
  const suggestions = field.suggestions?.map(value => `<option value="${escapeHTML(value)}"></option>`).join('');
  return `<label class="work-field">${field.label}<input name="${key}" type="${field.number ? 'number' : 'text'}"
    ${field.number ? 'min="0" step="1" inputmode="numeric"' : ''}${field.max ? ' maxlength="' + field.max + '"' : ''}
    ${field.required ? 'required' : ''}${suggestions ? 'list="editorOptions-' + key + '"' : ''}></label>
    ${suggestions ? `<datalist id="editorOptions-${key}">${suggestions}</datalist>` : ''}`;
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
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object'
    || Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length
    && keys.every(key => Object.hasOwn(right, key) && equal(left[key], right[key]));
}

export function openRecipeEditor(row, { onSave, isAdmin, onAuthenticate, imageLibrary = loadCatalogue, copy }) {
  if (openEditor) return;
  const creating = !row;
  const key = row?.recipe_key || crypto.randomUUID();
  const { id: originalID, ...duplicate } = copy ?? {};
  let base = row?.recipe ?? (copy ? duplicate : { name: '', category: 'normal', instructions: '', ingredients: [] });
  let version = row?.version ?? null;
  let full = creating;
  let busy = false;
  const dialog = document.createElement('dialog');
  dialog.className = 'work-dialog recipe-editor';
  dialog.setAttribute('aria-labelledby', 'editorTitle');
  dialog.innerHTML = `
    <h2 id="editorTitle">${copy ? 'Rezept duplizieren' : creating ? 'Neues Rezept' : 'Rezept bearbeiten'}</h2>
    <form class="work-form">
      <fieldset class="editor-fields" aria-label="Rezept">
        ${creating ? '' : '<div class="work-actions"><p class="editor-note">Hier bearbeitest du die Originalmengen des Rezepts.</p><button type="button" class="text-button" data-full aria-expanded="false" aria-controls="fullRecipeFields">Alle Rezeptfelder bearbeiten</button></div>'}
        <fieldset id="fullRecipeFields" class="editor-grid" ${full ? '' : 'hidden'}><legend>Rezeptdetails</legend>
          ${fullFields.map(fieldMarkup).join('')}
          <div class="editor-media">
            <label class="work-field">Foto hochladen<input type="file" name="imageFile" accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif" aria-describedby="imageFileNote"></label>
            <p class="editor-note" id="imageFileNote">Das Foto wird beim Speichern komprimiert und hochgeladen.</p>
            <details data-image-library><summary>Vorhandenes Bild auswählen</summary>
              <label class="work-field"><span class="sr-only">Rezept mit vorhandenem Bild</span><select data-image-choice><option value="">Auswählen</option></select></label>
            </details>
            <img data-image-preview class="editor-photo" alt="Bildvorschau" hidden>
            <p class="work-status" role="status" data-image-status></p>
            <button class="text-button" type="button" data-clear-file hidden>Fotoauswahl entfernen</button>
          </div>
        </fieldset>
        <fieldset class="editor-grid"><legend>Rezeptangaben</legend>${quickFields.map(fieldMarkup).join('')}</fieldset>
        <fieldset><legend>Zutaten</legend>
          <ol class="ingredient-edit-list"></ol>
          <button type="button" class="button" data-add-ingredient>Zutat hinzufügen</button>
        </fieldset>
        <label class="work-field">Zubereitung<textarea name="instructions" rows="7" ${creating ? 'required' : ''}></textarea></label>
        <details data-extra-details ${full ? '' : 'hidden'}>
          <summary>Weitere Rezeptfelder (JSON)</summary>
          <label class="work-field"><span class="sr-only">Weitere Rezeptfelder (JSON)</span><textarea name="extra" rows="5" spellcheck="false"></textarea></label>
        </details>
      </fieldset>
      <div class="editor-save">
        <p class="work-status" role="status" aria-live="polite" data-save-status></p>
        <div class="work-actions" data-conflict hidden>
          ${row ? `<a class="text-link" href="${escapeHTML(recipeURL(row))}" target="_blank" rel="noopener noreferrer">Aktuelles Rezept ansehen</a>` : ''}
          <button class="button" type="button" data-reconcile>Änderungen abgleichen</button>
        </div>
        <div class="work-actions">
          <button class="button primary-button" type="submit">Speichern</button>
          <button class="button" type="button" data-cancel>Abbrechen</button>
          <button class="text-button" type="button" data-authenticate hidden>Erneut anmelden</button>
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
  const authenticate = form.querySelector('[data-authenticate]');
  const status = form.querySelector('[data-save-status]');
  const media = editorMedia(form, imageLibrary);
  let displayed;

  function fieldValue(document, key) {
    return recipeFields[key].boolean ? document[key] ?? null : String(document[key] ?? '');
  }

  function extras(document) {
    return Object.fromEntries(Object.entries(document).filter(([key]) => !knownFields.has(key)));
  }

  function populate(document) {
    displayed = Object.fromEntries(Object.keys(recipeFields).map(key => [key, fieldValue(base, key)]));
    displayed.instructions = base.instructions.replace(/\\n/g, '\n');
    for (const key of Object.keys(recipeFields)) {
      const input = form.elements.namedItem(key);
      const value = key === 'image' && media.selected && document.image === media.selected.path
        ? fieldValue(base, key) : fieldValue(document, key);
      if (recipeFields[key].boolean) {
        input.indeterminate = value === null;
        input.checked = value === true;
        input.toggleAttribute('data-explicitly-unset', Object.hasOwn(base, key) && !Object.hasOwn(document, key));
      } else {
        if (recipeFields[key].choices) {
          input.querySelector('[data-legacy-option]')?.remove();
          if (value && ![...input.options].some(option => option.value === value)) {
            const legacy = new Option(value, value);
            legacy.dataset.legacyOption = '';
            input.add(legacy);
          }
        }
        input.value = value;
      }
    }
    form.elements.instructions.value = document.instructions.replace(/\\n/g, '\n');
    form.elements.extra.value = JSON.stringify(extras(document), null, 2);
    list.replaceChildren();
    for (const text of document.ingredients) addIngredient(list, parts, text);
    if (creating && !list.children.length) addIngredient(list, parts, '', false);
    if (full) media.preview();
  }

  function draft() {
    let recipe = { ...base };
    if (full) {
      let extra;
      try { extra = JSON.parse(form.elements.extra.value || '{}'); } catch { throw new Error('Die weiteren Felder enthalten ungültiges JSON.'); }
      if (!extra || typeof extra !== 'object' || Array.isArray(extra) || Object.keys(extra).some(key => knownFields.has(key))) {
        throw new Error('Weitere Felder müssen ein JSON-Objekt ohne bereits vorhandene Formularfelder sein.');
      }
      recipe = { ...Object.fromEntries(Object.entries(base).filter(([key]) => knownFields.has(key))), ...extra };
    }
    for (const key of full ? [...quickFields, ...fullFields] : quickFields) {
      const input = form.elements.namedItem(key);
      if (recipeFields[key].boolean) {
        const value = input.indeterminate ? null : input.checked;
        if (value === displayed[key] && !input.hasAttribute('data-explicitly-unset')) continue;
        if (value === null) delete recipe[key];
        else recipe[key] = value;
        continue;
      }
      if (input.value === displayed[key]) continue;
      if (input.value === '' && !recipeFields[key].required) delete recipe[key];
      else recipe[key] = recipeFields[key].number ? input.valueAsNumber : input.value.trim();
    }
    const instructions = form.elements.instructions.value;
    if (instructions !== displayed.instructions) recipe.instructions = instructions;
    recipe.ingredients = [...list.children].flatMap(row => {
      const { original, isOriginal } = parts.get(row);
      const entries = Object.fromEntries([...row.querySelectorAll('[data-part]')].map(input => [input.dataset.part, input.value]));
      if (!entries.name.trim() && (entries.amount.trim() || entries.unit.trim())
        && (entries.name !== original.name || entries.amount !== original.amount || entries.unit !== original.unit)) {
        throw new Error('Gib für jede Mengenangabe oder Einheit auch den Namen der Zutat ein.');
      }
      const text = formatIngredient(entries, original);
      return text.trim() || (isOriginal && text === original.original) ? [text] : [];
    });
    if (media.selected) recipe.image = media.selected.path;
    return recipe;
  }

  function dirty() {
    try { return !equal(base, draft()); } catch { return true; }
  }
  function beforeLeave(event) {
    if (!busy && !media.preparing && !dirty()) return;
    event.preventDefault();
    event.returnValue = '';
  }
  function tryClose() {
    if (!busy && ((!dirty() && !media.preparing) || confirm('Ungespeicherte Änderungen verwerfen?'))) dialog.close();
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
  form.querySelector('[data-full]')?.addEventListener('click', event => {
    full = true;
    form.querySelector('#fullRecipeFields').hidden = false;
    form.querySelector('[data-extra-details]').hidden = false;
    event.currentTarget.setAttribute('aria-expanded', 'true');
    event.currentTarget.hidden = true;
    media.preview();
    form.elements.namedItem('name').focus();
  });
  form.querySelectorAll('[data-unset-boolean]').forEach(button => button.addEventListener('click', () => {
    const input = form.elements.namedItem(button.dataset.unsetBoolean);
    input.checked = false;
    input.indeterminate = true;
    input.toggleAttribute('data-explicitly-unset', true);
    input.focus();
  }));
  authenticate.addEventListener('click', () => onAuthenticate?.());
  cancel.addEventListener('click', tryClose);
  dialog.addEventListener('cancel', event => { event.preventDefault(); tryClose(); });
  dialog.addEventListener('close', () => {
    openEditor = undefined;
    window.removeEventListener('beforeunload', beforeLeave);
    media.close();
    dialog.remove();
  });

  form.querySelector('[data-reconcile]').addEventListener('click', async () => {
    if (busy || !isAdmin()) return;
    try {
      const mine = draft();
      setBusy(true);
      const latest = await loadAdminRecipe(key);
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
        if (Object.hasOwn(mine, key)) Object.defineProperty(merged, key, {
          value: mine[key], writable: true, enumerable: true, configurable: true,
        });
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
    if (media.preparing) {
      setStatus(status, 'Das Foto wird noch vorbereitet. Bitte warte einen Moment.', true);
      return;
    }
    if (!isAdmin()) {
      setStatus(status, 'Die Anmeldung ist abgelaufen. Deine Änderungen sind noch geöffnet.', true);
      authenticate.hidden = false;
      return;
    }
    let recipe;
    try { recipe = draft(); } catch (error) { setStatus(status, error.message, true); return; }
    const errors = validateRecipe(recipe, { original: base, creating });
    if (errors.length) { setStatus(status, errors.join(' '), true); return; }
    setBusy(true);
    authenticate.hidden = true;
    let uploading = Boolean(media.selected && !media.selected.uploaded);
    setStatus(status, uploading ? 'Foto wird hochgeladen …' : 'Speichert …');
    try {
      if (uploading) await uploadImage(media.selected);
      uploading = false;
      setStatus(status, 'Speichert …');
      const saved = await saveRecipe(key, recipe, version);
      media.keep();
      setBusy(false);
      dialog.close();
      announceRecipeChange(saved.recipe_key);
      onSave(saved);
    } catch (error) {
      conflict.hidden = creating || error?.code !== '40001';
      authenticate.hidden = error?.code !== '42501';
      setStatus(status, error?.code === '40001'
        ? 'Das Rezept wurde auf einem anderen Gerät geändert. Dein Entwurf ist noch geöffnet.'
        : error?.code === '42501' ? 'Deine Anmeldung oder Berechtigung ist abgelaufen.'
          : uploading ? 'Das Foto konnte nicht hochgeladen werden. Dein Entwurf bleibt geöffnet.'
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

function editorMedia(form, imageLibrary) {
  const input = form.elements.image;
  const file = form.elements.imageFile;
  const preview = form.querySelector('[data-image-preview]');
  const status = form.querySelector('[data-image-status]');
  const clear = form.querySelector('[data-clear-file]');
  const library = form.querySelector('[data-image-library]');
  const choice = form.querySelector('[data-image-choice]');
  let loadedChoices = false;
  let selected;
  let objectURL;
  let preparing = false;
  let fileRequest = 0;
  let previewRequest = 0;

  async function showPreview() {
    const request = ++previewRequest;
    const url = objectURL || await resolveImage(input.value).catch(() => '');
    if (request !== previewRequest) return;
    preview.hidden = !url;
    if (url) preview.src = url;
    else preview.removeAttribute('src');
  }

  function clearFile({ discard = true } = {}) {
    fileRequest++;
    preparing = false;
    if (discard) discardImage(selected);
    selected = undefined;
    if (objectURL) URL.revokeObjectURL(objectURL);
    objectURL = undefined;
    file.value = '';
    clear.hidden = true;
    setStatus(status);
  }

  file.addEventListener('change', async () => {
    const chosen = file.files[0];
    if (!chosen) return;
    const request = ++fileRequest;
    preparing = true;
    setStatus(status, 'Foto wird vorbereitet …');
    try {
      const image = await prepareImage(chosen);
      if (request !== fileRequest) return;
      discardImage(selected);
      if (objectURL) URL.revokeObjectURL(objectURL);
      selected = image;
      objectURL = URL.createObjectURL(image.blob);
      clear.hidden = false;
      setStatus(status, Math.ceil(image.blob.size / 1024) + ' KB nach Komprimierung');
      showPreview();
    } catch (error) {
      if (request === fileRequest) {
        file.value = '';
        setStatus(status, error.message, true);
      }
    } finally {
      if (request === fileRequest) preparing = false;
    }
  });
  clear.addEventListener('click', () => {
    clearFile();
    showPreview();
  });
  input.addEventListener('input', () => {
    clearFile();
    previewRequest++;
    if (!input.value || !safeAssetURL(input.value, 'image')) preview.hidden = true;
  });
  input.addEventListener('change', showPreview);
  preview.addEventListener('error', () => {
    if (!preview.hidden) setStatus(status, 'Das Bild kann gerade nicht als Vorschau angezeigt werden.', true);
  });

  library.addEventListener('toggle', async () => {
    if (!library.open || loadedChoices) return;
    loadedChoices = true;
    choice.disabled = true;
    try {
      const seen = new Set();
      for (const { recipe } of await imageLibrary()) {
        if (!safeAssetURL(recipe.image, 'image') || seen.has(recipe.image)) continue;
        seen.add(recipe.image);
        choice.add(new Option(recipe.name, recipe.image));
      }
      choice.options[0].textContent = seen.size ? 'Auswählen' : 'Keine vorhandenen Bilder';
    } catch {
      choice.options[0].textContent = 'Die Bildauswahl konnte nicht geladen werden.';
      loadedChoices = false;
    } finally {
      choice.disabled = false;
    }
  });
  choice.addEventListener('change', () => {
    if (!choice.value) return;
    clearFile();
    input.value = choice.value;
    showPreview();
  });

  return {
    get selected() { return selected; },
    get preparing() { return preparing; },
    preview: showPreview,
    keep: () => clearFile({ discard: false }),
    close: () => { previewRequest++; clearFile(); },
  };
}
