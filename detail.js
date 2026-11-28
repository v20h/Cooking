import { escapeHTML, formatTime, icon, initTheme, labels, recipeURL } from './common.js';
import { safeAssetURL } from './recipe-data.js';
import { changeRecipeState, loadRecipe, watchRecipeChanges } from './recipe-store.js';
import { initAccount, setStatus } from './account.js';
import { editorIsOpen, openRecipeEditor } from './recipe-editor.js';
import { adjustAmount, multiplyIngredient, numericPortions } from './ingredients.js';
import { imageAttributes, loadVisibleImages } from './recipe-images.js';
import { openRecipeHistory } from './recipe-management.js';

initTheme();
const account = initAccount();
document.querySelector('#brandIcon').innerHTML = icon('leaf');
const container = document.querySelector('#detailContainer');
let currentRow;
let detailRequest = 0;
let wakeLock;
let portionTarget;
let portionBase;
let displayedIngredients = [];

function ingredientText(ingredient) {
  const colon = ingredient.indexOf(':');
  return colon < 0 ? escapeHTML(ingredient)
    : `<strong>${escapeHTML(ingredient.slice(0, colon))}</strong>${escapeHTML(ingredient.slice(colon))}`;
}

function renderRecipe(recipe) {
  const keepScreenOn = wakeLock?.enabled;
  wakeLock?.stop();
  const checked = new Map();
  container.querySelectorAll('#detailZutaten input').forEach((input, index) => {
    const ingredient = displayedIngredients[index];
    const same = checked.get(ingredient) ?? [];
    same.push(input.checked);
    checked.set(ingredient, same);
  });
  displayedIngredients = recipe.ingredients;
  const base = numericPortions(recipe.portions);
  if (portionBase !== base || portionTarget === undefined) portionTarget = base;
  portionBase = base;
  document.title = `${recipe.name} · Kcooks`;
  const steps = recipe.instructions.split(/(?:\\n|\n)+/).map(step => step.trim()).filter(Boolean);
  const appURL = safeAssetURL(recipe.appLink, 'link');
  const image = imageAttributes(recipe.image);
  container.innerHTML = `
    <a class="back-link detail-back" href="index.html">${icon('back')} Zurück zur Sammlung</a>
    <article>
      <div class="detail-hero">
        ${image ? `<img id="detailImg" class="detail-photo" ${image} alt="${escapeHTML(recipe.name)}" width="900" height="900">` : '<div class="detail-photo" aria-hidden="true"></div>'}
        <div class="detail-intro"><p class="eyebrow">${escapeHTML(labels.category[recipe.category] || recipe.category)}</p><h1 id="myDetailHeading">${escapeHTML(recipe.name)}</h1>
          <p class="detail-subtitle">Ein gutes Essen beginnt mit einer guten Idee.<br>Schön, dass du diese ausprobierst.</p>
          <dl class="recipe-facts"><div><dt>Zubereitung</dt><dd>${icon('clock')}${formatTime(recipe.prepTime)}</dd></div><div><dt>Schwierigkeit</dt><dd>${escapeHTML(labels.level[recipe.level] || recipe.level || '–')}</dd></div><div><dt>Portionen</dt><dd>${escapeHTML(recipe.portions || '–')}</dd></div></dl>
          <div class="detail-actions"><a class="button primary-button" href="#preparation">Los geht’s ${icon('arrow')}</a><button class="button" id="wakeLockButton" type="button" aria-pressed="false" hidden>Display anlassen</button><button class="button" id="quickEdit" type="button" data-recipe-admin hidden>Rezept bearbeiten</button></div>
          <p class="wake-status" id="wakeStatus" role="status"></p>
          <div class="detail-management" data-recipe-admin hidden>
            <button class="text-button" id="duplicateRecipe" type="button">Rezept duplizieren</button>
            <button class="text-button" id="recipeHistory" type="button">Verlauf</button>
            <button class="text-button" id="trashRecipe" type="button">In den Papierkorb</button>
          </div>
          <p class="work-status" id="recipeActivity" role="status"></p>
        </div>
      </div>
      <div class="recipe-body">
        <section class="ingredients-panel" aria-labelledby="ingredientsTitle"><p class="eyebrow">ALLES BEREITLEGEN</p><h2 id="ingredientsTitle">Zutaten</h2><p class="section-note">Was du schon hast, kannst du abhaken.</p>
          ${portionBase ? `<div class="portion-tools">
            <label class="work-field" for="portionInput">Portionen berechnen</label>
            <div class="portion-stepper"><button class="button ingredient-icon" type="button" data-portion-step="-1" aria-label="Weniger Portionen">−</button>
              <input id="portionInput" type="text" inputmode="decimal" aria-describedby="portionNote">
              <button class="button ingredient-icon" type="button" data-portion-step="1" aria-label="Mehr Portionen">+</button></div>
            <p class="section-note" id="portionNote">Originalrezept für ${escapeHTML(recipe.portions)} Portionen</p>
          </div>` : ''}
          <ul id="detailZutaten">${recipe.ingredients.map(ingredient => `<li><label><input type="checkbox" ${checked.get(ingredient)?.shift() ? 'checked' : ''}><span>${ingredientText(ingredient)}</span></label></li>`).join('')}</ul>
        </section>
        <section class="preparation-panel" id="preparation" aria-labelledby="preparationTitle"><p class="eyebrow">SCHRITT FÜR SCHRITT</p><h2 id="preparationTitle">So wird’s lecker.</h2><ol class="instruction-list" id="detailInstructions">${steps.map(step => `<li><p>${escapeHTML(step)}</p></li>`).join('')}</ol>${appURL ? `<a class="text-link source-link" href="${escapeHTML(appURL)}" target="_blank" rel="noopener noreferrer">Zum Originalrezept ${icon('arrow')}</a>` : ''}</section>
      </div>
    </article>`;
  if (portionBase) initPortions(recipe.ingredients);
  loadVisibleImages(container);
  wakeLock = initWakeLock(keepScreenOn);
  account.update(container);
  container.querySelector('#quickEdit').addEventListener('click', () => {
    if (!account.isAdmin) return;
    openRecipeEditor(currentRow, {
      isAdmin: () => account.isAdmin, onAuthenticate: account.openLogin, onSave: showSaved,
    });
  });
  container.querySelector('#duplicateRecipe').addEventListener('click', () => {
    if (!account.isAdmin) return;
    openRecipeEditor(null, {
      copy: currentRow.recipe,
      isAdmin: () => account.isAdmin,
      onAuthenticate: account.openLogin,
      onSave(row) {
        const link = document.createElement('a');
        link.className = 'text-link';
        link.href = recipeURL(row);
        link.textContent = 'Kopie öffnen';
        container.querySelector('#recipeActivity').replaceChildren('Rezept dupliziert. ', link);
      },
    });
  });
  container.querySelector('#recipeHistory').addEventListener('click', () => {
    if (account.isAdmin) openRecipeHistory(currentRow, latest => showSaved(latest, 'Version wiederhergestellt.'));
  });
  container.querySelector('#trashRecipe').addEventListener('click', async event => {
    if (!account.isAdmin || !confirm('„' + currentRow.recipe.name + '“ in den Papierkorb verschieben?')) return;
    const button = event.currentTarget;
    const status = container.querySelector('#recipeActivity');
    button.disabled = true;
    setStatus(status, 'Rezept wird verschoben …');
    try {
      await changeRecipeState(currentRow, 'delete');
      detailRequest++;
      showMissing('Rezept in den Papierkorb verschoben.');
    } catch (error) {
      setStatus(status, error?.code === '40001' ? 'Das Rezept wurde inzwischen geändert. Lade die Seite erneut.'
        : 'Das Rezept konnte nicht in den Papierkorb verschoben werden.', true);
    } finally {
      button.disabled = false;
    }
  });
}

function initPortions(ingredients) {
  const input = container.querySelector('#portionInput');
  const minus = container.querySelector('[data-portion-step="-1"]');
  function update() {
    const amount = numericPortions(input.value);
    input.setAttribute('aria-invalid', String(amount === null));
    if (amount === null) return;
    portionTarget = amount;
    minus.disabled = amount <= 1;
    container.querySelectorAll('#detailZutaten span').forEach((element, index) => {
      element.innerHTML = ingredientText(multiplyIngredient(ingredients[index], amount / portionBase));
    });
  }
  input.value = String(portionTarget).replace('.', ',');
  input.addEventListener('input', update);
  input.addEventListener('blur', () => {
    if (numericPortions(input.value) === null) {
      input.value = String(portionTarget).replace('.', ',');
      update();
    }
  });
  container.querySelectorAll('[data-portion-step]').forEach(button => button.addEventListener('click', () => {
    input.value = adjustAmount(String(portionTarget), Number(button.dataset.portionStep));
    update();
  }));
  update();
}

function showSaved(row, message = 'Rezept gespeichert.') {
  detailRequest++;
  currentRow = row;
  renderRecipe(row.recipe);
  setStatus(container.querySelector('#recipeActivity'), message);
}

function showMissing(message = 'Dieses Rezept finden wir leider nicht.') {
  wakeLock?.stop();
  currentRow = null;
  container.innerHTML = `<div class="empty-state"><h1>${escapeHTML(message)}</h1><a class="button" href="index.html">Zurück zur Sammlung</a></div>`;
}

// Keep the screen awake only when someone explicitly opts in while cooking.
function initWakeLock(keepScreenOn) {
  if (!('wakeLock' in navigator)) return undefined;
  const button = document.querySelector('#wakeLockButton');
  const status = document.querySelector('#wakeStatus');
  let lock = null;
  let enabled = Boolean(keepScreenOn);
  button.hidden = false;
  async function acquire() {
    try {
      lock = await navigator.wakeLock.request('screen');
      if (!enabled) {
        await lock.release();
        lock = null;
        return;
      }
      button.setAttribute('aria-pressed', 'true');
      status.textContent = 'Dein Display bleibt beim Kochen an.';
      lock.addEventListener('release', () => {
        lock = null;
        button.setAttribute('aria-pressed', 'false');
        status.textContent = enabled ? 'Display-Pause. Beim Zurückkehren geht es weiter.' : '';
      });
    } catch {
      enabled = false;
      button.setAttribute('aria-pressed', 'false');
      status.textContent = 'Dein Gerät kann das Display gerade nicht anlassen.';
    }
  }
  button.addEventListener('click', async () => {
    enabled = !enabled;
    button.disabled = true;
    try {
      if (enabled) await acquire();
      else if (lock) await lock.release();
      else status.textContent = '';
    } finally {
      button.disabled = false;
    }
  });
  const resume = () => {
    if (enabled && !lock && document.visibilityState === 'visible') acquire();
  };
  document.addEventListener('visibilitychange', resume);
  resume();
  return {
    get enabled() { return enabled; },
    stop() {
      enabled = false;
      document.removeEventListener('visibilitychange', resume);
      lock?.release().catch(() => {});
    },
  };
}

async function initialize() {
  const request = ++detailRequest;
  container.setAttribute('aria-busy', 'true');
  try {
    const row = await loadRecipe(new URLSearchParams(location.search));
    if (request !== detailRequest) return;
    if (!row) {
      showMissing();
      return;
    }
    if (currentRow && row.recipe_key === currentRow.recipe_key && row.version === currentRow.version) {
      loadVisibleImages(container);
      return;
    }
    currentRow = row;
    renderRecipe(row.recipe);
  } catch {
    if (request !== detailRequest) return;
    wakeLock?.stop();
    currentRow = null;
    container.innerHTML = '<div class="empty-state" role="alert"><h1>Das Rezept konnte nicht geladen werden.</h1><p>Bitte versuche es noch einmal.</p><button class="button" id="retryLoad" type="button">Erneut versuchen</button></div>';
    document.querySelector('#retryLoad').addEventListener('click', initialize);
  } finally {
    if (request === detailRequest) container.setAttribute('aria-busy', 'false');
  }
}

initialize();
watchRecipeChanges(key => {
  if (!editorIsOpen() && (!key || !currentRow || key === currentRow.recipe_key)) initialize();
});
