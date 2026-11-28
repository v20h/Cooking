import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { adjustAmount, formatIngredient, multiplyIngredient, numericPortions, parseIngredient, quantityStep } from '../ingredients.js';
import { safeAssetURL } from '../recipe-data.js';

test('every original ingredient is lossless when opened and saved unchanged', async () => {
  const recipes = JSON.parse(await readFile(new URL('../rezepte.json', import.meta.url), 'utf8'));
  for (const recipe of recipes) for (const original of recipe.ingredients) {
    const ingredient = parseIngredient(original);
    assert.equal(formatIngredient(ingredient, ingredient), original);
  }
});

test('scales whole numbers, German decimals, fractions and ranges while leaving text amounts alone', () => {
  assert.equal(multiplyIngredient('Karotten: 2', 1.5), 'Karotten: 3');
  assert.equal(multiplyIngredient('Butter: 1,25g', 2), 'Butter: 2,5g');
  assert.equal(multiplyIngredient('Koriander: 1/2 Bund', 3), 'Koriander: 1,5 Bund');
  assert.equal(multiplyIngredient('Curry: 1 1/2 EL', 2), 'Curry: 3 EL');
  assert.equal(multiplyIngredient('Sahne: 1½dl', 2), 'Sahne: 3dl');
  assert.equal(multiplyIngredient('Paste: 1 - 2 TL', 1.5), 'Paste: 1,5–3 TL');
  assert.equal(multiplyIngredient('Öl: etwas', 2), 'Öl: etwas');
  assert.equal(multiplyIngredient('Salz: nach Geschmack', 2), 'Salz: nach Geschmack');
  assert.equal(multiplyIngredient('Pfeffer: eine Prise', 2), 'Pfeffer: eine Prise');
  assert.equal(multiplyIngredient('Brühe: 1/0', 2), 'Brühe: 1/0');
  assert.equal(adjustAmount('1,4', 1, quantityStep('1,4')), '1,5');
  assert.equal(adjustAmount('1/2', 1), null);
  assert.equal(numericPortions('3-4'), null);
});

test('accepts local asset paths and HTTP(S) URLs and rejects executable URLs and traversal', () => {
  assert.equal(safeAssetURL('Images/Hähnchen + % Sauce.png', 'image'), 'Images/H%C3%A4hnchen%20%2B%20%25%20Sauce.png');
  assert.equal(safeAssetURL('javascript:alert(1)', 'link'), '');
  assert.equal(safeAssetURL('Images/%2e%2e/private', 'image'), '');
  assert.equal(safeAssetURL('Images/%2Fprivate', 'image'), '');
  assert.equal(safeAssetURL('//example.test/image', 'image'), '');
  assert.equal(safeAssetURL('https://user@example.test/image', 'image'), '');
});
