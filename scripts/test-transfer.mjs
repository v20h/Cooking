import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { previewImport } from '../recipe-transfer.js';

const valid = { category: 'normal', ingredients: ['Karotten: 3'], instructions: 'Kochen.' };
test('import defaults to no write for conflicts and reports malformed recipes', () => {
  const existing = [
    { recipe_key: 'legacy:1', recipe: { ...valid, id: '1', name: 'Suppe' } },
    { recipe_key: 'legacy:2', recipe: { ...valid, id: '1', name: 'Auflauf' }, deleted_at: '2026-11-28' },
  ];
  const entries = previewImport([
    { ...valid, id: '1', name: 'Auflauf' },
    { ...valid, id: '1', name: 'Waffeln' },
    { ...valid, name: ' sUppe ' },
    { ...valid, name: 'Salat' },
    { ...valid, name: '', image: 'javascript:alert(1)' },
  ], existing);
  assert.deepEqual(entries.map(entry => entry.choice), ['skip', 'skip', 'skip', 'new', 'skip']);
  assert.deepEqual(entries[0].options.map(option => option.value), ['skip', 'copy', 'merge:legacy:1']);
  assert.match(entries[0].alerts.join(' '), /Papierkorb/);
  assert.equal(entries[4].errors.length, 2);
  assert.equal(previewImport({ ...valid, name: 'Einzelrezept' }, [])[0].choice, 'new');
});

test('the entire existing active JSON is structurally importable', async () => {
  const source = JSON.parse(await readFile(new URL('../rezepte.json', import.meta.url), 'utf8')).filter(recipe => recipe.id);
  const entries = previewImport(source, []);
  assert.equal(entries.length, 515);
  assert.deepEqual(entries.filter(entry => entry.errors.length).map(entry => entry.errors), []);
});
