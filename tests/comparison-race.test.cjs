const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const src = fs.readFileSync(path.join(__dirname, '../site/app.js'), 'utf8');

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

function cityResponse(name, ll, bread, rice) {
  return { ok: true, json: async () => ({ date: '2026-12-30', stores: [{
    ch: name, addr: 'Тестов адрес', ll, it: {
      1: [bread, 'Хляб', 0], 2: [rice, 'Ориз', 0],
    },
  }] }) };
}

async function start(responses, saved = [{ id: '1', qty: 1 }, { id: '2', qty: 1 }]) {
  const elements = new Map(), calls = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      addEventListener(type, cb) { this[type] = cb; }, insertAdjacentHTML() {}, focus() {},
      scrollIntoView() { this.scrolls = (this.scrolls || 0) + 1; },
      value: id === 'radius' ? '5' : '', innerHTML: '', textContent: '', hidden: id === 'results',
    });
    return elements.get(id);
  };
  const ctx = vm.createContext({
    document: { getElementById: element, querySelector: element },
    navigator: {},
    localStorage: { getItem: k => k === 'pazar.basket' ? JSON.stringify(saved) : null, setItem() {} },
    fetch: async url => {
      calls.set(url, (calls.get(url) || 0) + 1);
      if (url === 'data/meta.json') return { ok: true, json: async () => ({
        date: '2026-12-30', chains: ['Тест'], cities: [
          { name: 'A', file: 'a', ll: [42, 23], n: 1 },
          { name: 'B', file: 'b', ll: [43, 24], n: 1 },
          { name: 'C', file: 'c', ll: [42.25, 23], n: 1 },
        ], categories: [{ id: '1', name: 'Хляб', kw: [] }, { id: '2', name: 'Ориз', kw: [] }],
      }) };
      const response = responses[url];
      if (!response?.length) throw new Error('unexpected fetch: ' + url);
      return response.shift()();
    },
  });
  const run = code => vm.runInContext(code, ctx);
  run(src);
  await new Promise(setImmediate);
  const city = id => { element('city').value = id; return element('city').change(); };
  const radius = km => { element('radius').value = String(km); return element('radius').change(); };
  const edit = (id, act) => {
    const btn = { dataset: { act }, closest: () => ({ dataset: { id } }) };
    element('basket').click({ target: { closest: () => btn } });
  };
  city('a');
  return { element, calls, city, radius, edit, run, click: () => element('go').click() };
}

test('older city result cannot replace a completed newer selection', async () => {
  const a = deferred();
  const app = await start({
    'data/c/a.json': [() => a.promise],
    'data/c/b.json': [() => cityResponse('Нов град', [43, 24], 1, 1)],
  });
  const old = app.click();
  app.city('b');
  await app.click();
  assert.match(app.element('resultList').innerHTML, /Нов град/);
  const html = app.element('resultList').innerHTML;
  const scrolls = app.element('results').scrolls;
  a.resolve(cityResponse('Стар град', [42, 23], 3, 2));
  await old;
  assert.equal(app.element('resultList').innerHTML, html);
  assert.equal(app.element('results').scrolls, scrolls);
  assert.equal(app.run('lastResults[0].total'), 2);
});

test('older completion cannot re-enable button or show stale results during newer request', async () => {
  const a = deferred(), b = deferred();
  const app = await start({ 'data/c/a.json': [() => a.promise], 'data/c/b.json': [() => b.promise] });
  const old = app.click();
  app.city('b');
  const current = app.click();
  a.resolve(cityResponse('Стар град', [42, 23], 3, 2));
  await old;
  assert.equal(app.element('go').disabled, true);
  assert.equal(app.element('go').textContent, 'Смятам…');
  assert.equal(app.element('results').hidden, true);
  assert.equal(app.run('lastResults'), null);
  b.resolve(cityResponse('Нов град', [43, 24], 1, 1));
  await current;
  assert.equal(app.element('go').disabled, false);
  assert.match(app.element('resultList').innerHTML, /Нов град/);
});

test('basket membership and quantity edits invalidate pending calculation', async () => {
  const a = deferred();
  const app = await start({ 'data/c/a.json': [() => a.promise] });
  const old = app.click();
  app.edit('1', 'plus');
  app.edit('2', 'del');
  app.edit('1', 'plus');
  app.edit('1', 'plus');
  a.resolve(cityResponse('Магазин', [42, 23], 3.5, 1.5));
  await old;
  assert.equal(app.element('results').hidden, true);
  assert.equal(app.run('lastResults'), null);
  assert.equal(app.element('go').disabled, false);
  await app.click();
  assert.equal(app.run('lastResults[0].total'), 14);
  assert.equal(app.run('lastResults[0].lines.length'), 1);
  assert.equal(app.element('results').hidden, false);
});

test('finished result is invalidated on basket or location edit', async () => {
  const app = await start({
    'data/c/a.json': [() => cityResponse('A', [42, 23], 2, 1)],
    'data/c/b.json': [() => cityResponse('B', [43, 24], 1, 1)],
  });
  await app.click();
  app.edit('1', 'plus');
  assert.equal(app.element('results').hidden, true);
  assert.equal(app.run('lastResults'), null);
  await app.click();
  assert.equal(app.run('lastResults[0].total'), 5);
  app.city('b');
  assert.equal(app.element('results').hidden, true);
  assert.equal(app.run('lastResults'), null);
  await app.click();
  assert.equal(app.run('lastResults[0].total'), 3);
});

test('radius change while running starts current comparison and stale completion stays hidden', async () => {
  const a = deferred(), c = deferred();
  const app = await start({ 'data/c/a.json': [() => a.promise], 'data/c/c.json': [() => c.promise] });
  const old = app.click();
  const current = app.radius(40);
  a.resolve(cityResponse('A', [42, 23], 2, 1));
  await old;
  assert.equal(app.element('go').disabled, true);
  assert.equal(app.element('results').hidden, true);
  assert.equal(app.calls.get('data/c/c.json'), 1);
  c.resolve(cityResponse('C', [42.25, 23], 1, 1));
  await current;
  assert.equal(app.element('go').disabled, false);
  assert.equal(app.run('lastResults.length'), 2);
  assert.match(app.element('resultsNote').textContent, /40 км/);
  assert.match(app.element('resultList').innerHTML, /2,00 €/);
});

test('failed current request can retry even after stale successful result resolves', async () => {
  const a = deferred();
  const app = await start({
    'data/c/a.json': [() => a.promise],
    'data/c/b.json': [() => ({ ok: false, status: 503 }), () => cityResponse('B', [43, 24], 1, 1)],
  });
  const old = app.click();
  app.city('b');
  await app.click();
  assert.match(app.element('resultsNote').textContent, /0 от 1/);
  a.resolve(cityResponse('A', [42, 23], 2, 1));
  await old;
  assert.match(app.element('resultsNote').textContent, /0 от 1/);
  assert.equal(app.element('go').disabled, false);
  await app.click();
  assert.equal(app.calls.get('data/c/b.json'), 2);
  assert.equal(app.run('lastResults[0].total'), 2);
});

test('changing radius after finished result still automatically compares again', async () => {
  const app = await start({
    'data/c/a.json': [() => cityResponse('A', [42, 23], 2, 1)],
    'data/c/c.json': [() => cityResponse('C', [42.25, 23], 1, 1)],
  });
  await app.click();
  assert.equal(app.run('lastResults.length'), 1);
  await app.radius(40);
  assert.equal(app.run('lastResults.length'), 2);
  assert.equal(app.calls.get('data/c/a.json'), 1);
  assert.match(app.element('resultsNote').textContent, /40 км/);
  assert.equal(app.element('results').hidden, false);
  assert.equal(app.element('go').disabled, false);
});
