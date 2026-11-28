export const storedImage = /^recipe-media\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(?:webp|jpg))$/;
const idPattern = /^[\p{L}\p{N}_-]{1,80}$/u;

export const recipeFields = {
  name: { label: 'Rezeptname', required: true, max: 250 },
  category: { label: 'Kategorie', required: true, choices: {
    normal: 'Klassisch', Thermomix: 'Thermomix', Airfryer: 'Airfryer',
  } },
  portions: { label: 'Portionen', max: 40 },
  prepTime: { label: 'Zubereitungszeit (Minuten)', number: true },
  level: { label: 'Schwierigkeit', choices: {
    easy: 'Leicht', medium: 'Mittel', hard: 'Anspruchsvoll',
  } },
  country: { label: 'Küche', choices: {
    normal: 'Klassisch', asian: 'Asiatisch', indian: 'Indisch',
    italian: 'Italienisch', mexican: 'Mexikanisch', curry: 'Curry',
  } },
  type: { label: 'Gerichtstyp', choices: {
    pasta: 'Pasta', rice: 'Reis', pizza: 'Pizza', artisanal: 'Selbstgemacht', auflauf: 'Auflauf',
    soup: 'Suppe', curry: 'Curry', mash: 'Püree', meat: 'Fleisch & Fisch', potato: 'Kartoffeln', vegetable: 'Gemüse',
  } },
  mainDish: { label: 'Hauptgericht', boolean: true },
  sideDish: { label: 'Beilage', boolean: true },
  mittwochsklassiker: { label: 'Mittwochsklassiker', boolean: true },
  afDegrees: { label: 'Airfryer-Temperatur (°C)' },
  afTime: { label: 'Airfryer-Zeit' },
  page: { label: 'Kochbuchseite', number: true },
  where: { label: 'Rezeptquelle', suggestions: ['Easy Airfryer - Jamie Oliver', 'total lecker!', 'Familienordner'] },
  appLink: { label: 'Link zum Originalrezept', asset: 'link' },
  video: { label: 'Video (URL oder relativer Pfad)', asset: 'video' },
  image: { label: 'Bild (URL oder vorhandener Bildpfad)', asset: 'image' },
};

export function safeAssetURL(value, kind) {
  if (typeof value !== 'string') return '';
  const candidate = value.trim();
  if (!candidate || /[\u0000-\u001f\u007f\\]/u.test(candidate)) return '';
  if (kind === 'image' && storedImage.test(candidate)) return candidate;
  if (/^https?:\/\//i.test(candidate)) {
    try {
      const url = new URL(candidate);
      if (!url.username && !url.password) return url.href;
    } catch { /* Invalid URL. */ }
    return '';
  }
  const folder = kind === 'image' ? 'Images/' : kind === 'video' ? 'Videos/' : '';
  if (!folder || !candidate.startsWith(folder) || candidate.length === folder.length) return '';
  const parts = candidate.split('/');
  try {
    return parts.map(part => {
      const decoded = decodeURIComponent(part.replace(/%(?![a-f\d]{2})/gi, '%25'));
      if (!decoded || decoded === '.' || decoded === '..' || /[\\/\u0000-\u001f\u007f]/u.test(decoded)) throw new Error();
      return encodeURIComponent(decoded);
    }).join('/');
  } catch {
    return '';
  }
}

export function validateRecipe(recipe, { legacy = false, importing = false, creating = false, original = {} } = {}) {
  if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe)) return ['Das Rezept muss ein JSON-Objekt sein.'];
  const errors = [];
  if ((legacy || Object.hasOwn(recipe, 'id')) && (typeof recipe.id !== 'string' || !idPattern.test(recipe.id))) {
    errors.push('Die Rezept-ID muss aus 1–80 Buchstaben, Zahlen, Bindestrichen oder Unterstrichen bestehen.');
  }
  if (typeof recipe.name !== 'string' || !recipe.name.trim() || [...recipe.name].length > 250) {
    errors.push('Gib einen Rezeptnamen mit höchstens 250 Zeichen ein.');
  }
  if (typeof recipe.category !== 'string' || (!legacy && !recipe.category.trim())) errors.push('Wähle eine Kategorie.');
  if (typeof recipe.instructions !== 'string' || (creating && !recipe.instructions.trim())) errors.push('Gib die Zubereitung ein.');
  if (!Array.isArray(recipe.ingredients) || recipe.ingredients.some(item => typeof item !== 'string')
    || (creating && !recipe.ingredients.some(item => item.trim()))) {
    errors.push('Gib Zutaten als Textzeilen ein.');
  }
  for (const [key, field] of Object.entries(recipeFields)) {
    if (!Object.hasOwn(recipe, key) || key === 'name' || key === 'category') continue;
    const value = recipe[key];
    const unchanged = value === original[key];
    const numericLegacy = (legacy || importing || unchanged) && typeof value === 'string' && /^\d+$/.test(value);
    if (field.boolean && value !== null && typeof value !== 'boolean') errors.push(field.label + ' muss true, false oder null sein.');
    if (field.number && !numericLegacy && (!Number.isSafeInteger(value) || value < 0)) {
      errors.push(field.label + ' muss eine positive ganze Zahl oder 0 sein.');
    }
    if (!field.boolean && !field.number && typeof value !== 'string'
      && !(key === 'portions' && typeof value === 'number' && Number.isFinite(value))) {
      errors.push(field.label + ' muss als Text angegeben werden.');
    }
    if (!legacy && !unchanged && field.asset && value && !(importing && key === 'video' && value === 'link')
      && !safeAssetURL(value, field.asset)) {
      errors.push(field.label + ' enthält keinen gültigen Pfad oder HTTP(S)-Link.');
    }
  }
  const document = JSON.stringify(recipe);
  if (new TextEncoder().encode(document).length > 240000) errors.push('Das Rezept ist zu groß.');
  if (document.replace(/\\\\/g, '').includes('\\u0000')) errors.push('Der Text enthält ein ungültiges Nullzeichen.');
  return errors;
}

export async function readAllPages(getPage, getCursor, start = 0) {
  const rows = [];
  let cursor = start;
  while (true) {
    const page = await getPage(cursor);
    if (!Array.isArray(page)) throw new Error('Ungültige Antwort beim Laden der Sammlung.');
    if (!page.length) return rows;
    const next = getCursor(page.at(-1));
    if (!Number.isSafeInteger(next) || next <= cursor) throw new Error('Die Rezeptseiten sind nicht korrekt sortiert.');
    rows.push(...page);
    cursor = next;
  }
}
