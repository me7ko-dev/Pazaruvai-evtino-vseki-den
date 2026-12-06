const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const src = fs.readFileSync(path.join(__dirname, '../site/app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../site/index.html'), 'utf8');

async function app(saved = [], hasNote = true) {
  const elements = new Map(), data = new Map([['pazar.basket', JSON.stringify(saved)]]);
  // Browser-like defaults for the elements used by the app.
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, {
      addEventListener() {}, insertAdjacentHTML() {}, scrollIntoView() {}, focus() {}, value: id === 'radius' ? '5' : '', innerHTML: '', textContent: '',
    });
    return elements.get(id);
  };
  const ctx = vm.createContext({
    document: { getElementById: (id) => !hasNote && id === "pharmacyNote" ? null : element(id), querySelector: element },
    navigator: {}, localStorage: { getItem: (k) => data.get(k), setItem: (k, v) => data.set(k, v) },
    fetch: async (url) => ({ ok: true, json: async () => url === 'data/meta.json' ? {
      date: '2026-12-05', chains: [], cities: [],
      categories: [
        { id: '1', name: 'Хляб', kw: [] }, { id: '85', name: 'Хартия', kw: [] },
        { id: '87', name: 'Обезболяващи', kw: ['аналгин'] },
        { id: '96', name: 'Аспирин', kw: ['ацетизал', 'аналгин'] },
        { id: '101', name: 'Капки за уши', kw: [] },
      ],
    } : { stores: [{ ch: 'Тестов магазин', addr: 'Тестов адрес',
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
