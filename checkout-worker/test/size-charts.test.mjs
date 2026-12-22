import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const { products, charts } = read('../../src/data/sizeCharts.json');
const cards = [...read('../../src/data/sinTantoRuido.json'), ...read('../src/tanda.json')];
// Sold by capacity or printed dimensions, so the option label is already the size.
const selfDescribing = new Set(['str-34', 'str-42', 'str-45']);

test('every product with sizes has a chart that covers each size on sale', () => {
  const sized = cards.filter((card) => card.variants.length > 1 && !selfDescribing.has(card.key));
  assert.ok(sized.length > 50);
  for (const card of sized) {
    const chart = charts[products[card.key]];
    assert.ok(chart, card.name + ' has no size chart');
    for (const { label } of card.variants) {
      assert.equal(chart.rows[label]?.length, chart.columns.length, card.name + ' ' + label);
    }
  }
  for (const key of ['tee', 'hoodie']) {
    assert.deepEqual(Object.keys(charts[products[key]].rows).slice(0, 6), ['S', 'M', 'L', 'XL', '2XL', '3XL']);
  }
});
