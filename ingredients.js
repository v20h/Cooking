const vulgar = { '¼': 1 / 4, '½': 1 / 2, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8 };
const glyphs = Object.keys(vulgar).join('');
const atom = '\\d+\\s+\\d+\\s*[/⁄]\\s*\\d+|\\d+\\s*[' + glyphs + ']|\\d+\\s*[/⁄]\\s*\\d+|\\d+(?:[.,]\\d+)?|[' + glyphs + ']';
const amountPattern = new RegExp('^(' + atom + ')(?:\\s*(?:[-–—]|bis)\\s*(' + atom + '))?', 'i');
const plain = /^\d+(?:[.,]\d+)?$/;
const formatNumber = new Intl.NumberFormat('de-DE', { useGrouping: false, maximumFractionDigits: 3 });

export function parseIngredient(original = '') {
  const colon = original.indexOf(':');
  if (colon < 0) return { original, name: original.trim(), amount: '', unit: '', gap: ' ' };
  const name = original.slice(0, colon).trim();
  const rest = original.slice(colon + 1).trim();
  const match = rest.match(amountPattern);
  if (!match || /^[\d.,/⁄]/.test(rest.slice(match[0].length))) {
    return { original, name, amount: rest, unit: '', gap: ' ' };
  }
  const suffix = rest.slice(match[0].length);
  return { original, name, amount: match[0], unit: suffix.trim(), gap: suffix.match(/^\s*/)[0] };
}

export function formatIngredient({ name, amount, unit }, before) {
  if (name === before.name && amount === before.amount && unit === before.unit) return before.original;
  const quantity = amount.trim() && unit.trim() ? amount.trim() + (before.unit ? before.gap : ' ') + unit.trim() : amount.trim() || unit.trim();
  return name.trim() + (quantity ? ': ' + quantity : '');
}

function parseNumber(text) {
  const fraction = text.match(/^(?:(\d+)\s+)?(\d+)\s*[/⁄]\s*(\d+)$/);
  if (fraction) return Number(fraction[1] || 0) + Number(fraction[2]) / Number(fraction[3]);
  const last = text.at(-1);
  if (Object.hasOwn(vulgar, last)) return Number(text.slice(0, -1).trim() || 0) + vulgar[last];
  return Number(text.replace(',', '.'));
}

export function multiplyIngredient(raw, multiplier) {
  if (!Number.isFinite(multiplier) || multiplier <= 0 || multiplier === 1) return raw;
  const parsed = parseIngredient(raw);
  const match = parsed.amount.match(amountPattern);
  if (!match || match[0] !== parsed.amount) return raw;
  const quantities = match.slice(1).filter(Boolean).map(number => parseNumber(number) * multiplier);
  if (quantities.some(number => !Number.isFinite(number))) return raw;
  const amount = quantities.map(number => formatNumber.format(number)).join('–');
  return formatIngredient({ ...parsed, amount }, parsed);
}

export function numericPortions(value) {
  const text = String(value ?? '').trim();
  return plain.test(text) && Number.isFinite(parseNumber(text)) && parseNumber(text) > 0 ? parseNumber(text) : null;
}

export function adjustAmount(value, direction, step = 1, minimum = 0) {
  if (!plain.test(value.trim())) return null;
  const amount = parseNumber(value.trim());
  if (!Number.isFinite(amount)) return null;
  return formatNumber.format(Math.max(minimum, amount + direction * step));
}

export function quantityStep(value) {
  return /[.,]/.test(value) ? 0.1 : 1;
}
