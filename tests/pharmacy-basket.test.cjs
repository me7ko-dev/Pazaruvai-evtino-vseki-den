const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const src = fs.readFileSync(path.join(__dirname, '../site/app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../site/index.html'), 'utf8');

async function app(saved = [], hasNote = true, options = {}) {
  const elements = new Map(), data = new Map([['pazar.basket', JSON.stringify(saved)]]);
  if (options.labels) data.set('pazar.basketLabels', JSON.stringify(options.labels));
  // Browser-like defaults for the elements used by the app.
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, {
      addEventListener(type, cb) { this[type] = cb; }, insertAdjacentHTML() {}, scrollIntoView() {}, focus() {}, value: id === 'radius' ? '5' : '', innerHTML: '', textContent: '',
    });
    return elements.get(id);
  };
  const ctx = vm.createContext({
    document: { getElementById: (id) => !hasNote && id === "pharmacyNote" ? null : element(id), querySelector: element },
    navigator: {}, localStorage: { getItem: (k) => data.get(k), setItem: (k, v) => data.set(k, v) },
    fetch: async (url) => ({ ok: !(options.failMeta && url === 'data/meta.json'), json: async () => url === 'data/meta.json' ? (options.metaOverride || {
      date: '2026-12-05', chains: [], cities: [],
      categories: options.categories || [
        { id: '1', name: 'Хляб', kw: [] }, { id: '85', name: 'Хартия', kw: [] },
        { id: '87', name: 'Обезболяващи', kw: ['аналгин'] },
        { id: '96', name: 'Аспирин', kw: ['ацетизал', 'аналгин'] },
        { id: '101', name: 'Капки за уши', kw: [] },
      ],
    }) : { date: '2026-12-05', stores: [{ ch: 'Тестов магазин', addr: 'Тестов адрес',
      it: { 1: [2, 'Хляб', 0], 96: [1, 'Проалгин', 0] } }] } }),
  });
  const run = (code) => vm.runInContext(code, ctx);
  run(src);
  await new Promise(setImmediate);
  return { run, data, element };
}

test('аптечни групи, включително двата края, не попадат в търсенето', async () => {
  const { run } = await app();
  assert.match(html, /id="pharmacyNote"[^>]*role="status"/);
  for (let id = 86; id <= 101; ++id) assert.equal(run(`isPharmacyCategory(${id})`), true);
  assert.equal(run('isPharmacyCategory(102)'), false);
  for (const q of ['аспирин', 'ацетизал', 'аналгин', 'капки']) {
    assert.equal(run(`search(${JSON.stringify(q)}).length`), 0);
  }
  assert.equal(run('search("хляб")[0].id'), '1');
  assert.equal(run('search("хартия")[0].id'), '85');
});

test('запазеното лекарство се маха, храната и количеството остават', async () => {
  const { run, data, element } = await app([{ id: '96', qty: 1 }, { id: '1', qty: 2 }]);
  assert.deepEqual(JSON.parse(data.get('pazar.basket')), [{ id: '1', qty: 2 }]);
  assert.match(element('pharmacyNote').textContent, /премахнати/);
  run('pick("96"); addToBasket("87"); addToBasket(101)');
  assert.equal(run('basket.length'), 1);
});

test('сметката игнорира аптечен ред дори да остане в паметта', async () => {
  const { run, element } = await app([{ id: '1', qty: 2 }]);
  await run('me = { city: "test" }; basket.push({ id: "96", qty: 1 }); run()');
  assert.equal(run('lastResults[0].total'), 4);
  assert.equal(run('lastResults[0].missing.length'), 0);
  assert.doesNotMatch(element('resultList').innerHTML, /аспирин|проалгин/i);
});

test('само аптечни артикули не пускат сравнение', async () => {
  const { run, element } = await app([{ id: '96', qty: 1 }]);
  assert.equal(element('go').disabled, true);
  await run('me = { city: "test" }; basket.push({ id: "96", qty: 1 }); run()');
  assert.equal(run('lastResults'), null);
});

test('новият код работи и при временно зареден стар HTML без бележката', async () => {
  const { run, data } = await app([{ id: '96', qty: 1 }, { id: '1', qty: 2 }], false);
  assert.deepEqual(JSON.parse(data.get('pazar.basket')), [{ id: '1', qty: 2 }]);
  assert.equal(run('basket.length'), 1);
});

test('temporarily missing groceries stay in the list and survive later edits', async () => {
  const saved = [{ id: '1', qty: 2 }, { id: '42', qty: 3 }];
  const { run, data, element } = await app(saved);
  assert.equal(run('basket.length'), 2);
  assert.match(element('basket').innerHTML, /data-id="42"/);
  assert.match(element('basket').innerHTML, /Няма данни/);
  assert.equal(element('go').disabled, true);
  // Actual click handler, not a direct storage write.
  const btn = { dataset: { act: 'plus' }, closest: () => ({ dataset: { id: '1' } }) };
  element('basket').click({ target: { closest: () => btn } });
  assert.deepEqual(JSON.parse(data.get('pazar.basket')), [{ id: '1', qty: 3 }, { id: '42', qty: 3 }]);
  await run('me = { city: "test" }; run()');
  assert.equal(run('lastResults'), null, 'a subtotal must not be presented as complete');
  const recovered = await app(JSON.parse(data.get('pazar.basket')), true, { categories: [
    { id: '1', name: 'Хляб', kw: [] }, { id: '42', name: 'Ориз', kw: [] },
  ] });
  assert.match(recovered.element('basket').innerHTML, /Ориз/);
  assert.equal(recovered.run('basket.find(b => b.id === "42").qty'), 3);
});

test('missing metadata does not hide or erase saved groceries, comparison is unavailable', async () => {
  const saved = [{ id: '1', qty: 2 }, { id: '42', qty: 3 }];
  const { run, data, element } = await app(saved, true, { failMeta: true });
  assert.equal(run('basket.length'), 2);
  assert.match(element('basket').innerHTML, /data-id="42"/);
  assert.match(element('dataDate').textContent, /не се заредиха/);
  assert.equal(element('go').disabled, true);
  const btn = { dataset: { act: 'minus' }, closest: () => ({ dataset: { id: '42' } }) };
  element('basket').click({ target: { closest: () => btn } });
  assert.deepEqual(JSON.parse(data.get('pazar.basket')), [{ id: '1', qty: 2 }, { id: '42', qty: 2 }]);
});

test('pharmacy cleanup does not delete temporarily unavailable groceries', async () => {
  const { run, data } = await app([{ id: '96', qty: 1 }, { id: '42', qty: 3 }, { id: '1', qty: 2 }]);
  assert.equal(run('basket.length'), 2);
  assert.deepEqual(JSON.parse(data.get('pazar.basket')), [{ id: '42', qty: 3 }, { id: '1', qty: 2 }]);
});

test('last known product names survive a cold offline opening; prices stay disabled', async () => {
  const online = await app([{ id: '1', qty: 2 }]);
  const labels = JSON.parse(online.data.get('pazar.basketLabels'));
  assert.equal(labels['1'], 'Хляб');
  const offline = await app([{ id: '1', qty: 2 }], true, { failMeta: true, labels });
  assert.match(offline.element('basket').innerHTML, /Хляб/);
  assert.match(offline.element('basket').innerHTML, /Няма данни/);
  assert.equal(offline.element('go').disabled, true);
});

test('removing unavailable row enables an honest complete comparison', async () => {
  const { run, data, element } = await app([{ id: '1', qty: 2 }, { id: '42', qty: 3 }]);
  run('me = { city: "test" }; updateGo()');
  assert.equal(element('go').disabled, true);
  const btn = { dataset: { act: 'del' }, closest: () => ({ dataset: { id: '42' } }) };
  element('basket').click({ target: { closest: () => btn } });
  assert.equal(element('go').disabled, false);
  assert.deepEqual(JSON.parse(data.get('pazar.basket')), [{ id: '1', qty: 2 }]);
  await run('run()');
  assert.equal(run('lastResults[0].total'), 4);
  assert.equal(run('lastResults[0].missing.length'), 0);
});

test('malformed catalog never replaces the unavailable state or erases rows', async () => {
  const saved = [{ id: '1', qty: 2 }];
  const { run, data, element } = await app(saved, true, { metaOverride: { error: 'maintenance' } });
  assert.equal(run('meta'), null);
  assert.deepEqual(JSON.parse(data.get('pazar.basket')), saved);
  assert.equal(element('go').disabled, true);
  assert.match(element('basket').innerHTML, /data-id="1"/);
});
