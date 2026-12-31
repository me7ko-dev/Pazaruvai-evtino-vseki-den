const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const src = fs.readFileSync(path.join(__dirname, '../site/app.js'), 'utf8');

function cityResponse(price, date = '2026-12-30') {
  return { ok: true, json: async () => ({ date, stores: [{
    ch: 'Тест ' + price, addr: 'Тестов адрес', ll: [42, 23], it: { 1: [price, 'Хляб', 0] },
  }] }) };
}

async function start(failures) {
  const elements = new Map(), calls = new Map();
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, {
      addEventListener(type, cb) { this[type] = cb; }, insertAdjacentHTML() {}, scrollIntoView() {},
      value: id === 'radius' ? '5' : '', innerHTML: '', textContent: '',
    });
    return elements.get(id);
  };
  const ctx = vm.createContext({
    document: { getElementById: element, querySelector: element },
    navigator: {},
    localStorage: { getItem: (k) => k === 'pazar.basket' ? '[{"id":"1","qty":2}]' : null, setItem() {} },
    fetch: async (url) => {
      calls.set(url, (calls.get(url) || 0) + 1);
      if (url === 'data/meta.json') return { ok: true, json: async () => ({
        date: '2026-12-30', chains: ['Тест'], cities: [
          { name: 'A', file: 'a', ll: [42, 23], n: 1 },
          { name: 'B', file: 'b', ll: [42, 23.01], n: 1 },
        ], categories: [{ id: '1', name: 'Хляб', kw: [] }],
      }) };
      if (failures[url]?.length) return failures[url].shift()();
      return cityResponse(url.endsWith('/a.json') ? 3 : 1);
    },
  });
  vm.runInContext(src, ctx);
  await new Promise(setImmediate);
  vm.runInContext('me = { lat: 42, lon: 23, city: "a" }; updateGo()', ctx);
  return { element, calls, click: () => element('go').click(), run: (code) => vm.runInContext(code, ctx) };
}

const unavailable = () => ({ ok: false, status: 503 });
const disconnected = () => { throw new Error('offline'); };
const invalid = () => ({ ok: true, json: async () => ({ error: 'maintenance' }) });
const badJson = () => ({ ok: true, json: async () => { throw new SyntaxError('bad json'); } });

for (const [label, failure] of [
  ['HTTP 503', unavailable], ['network rejection', disconnected], ['invalid shape', invalid], ['invalid JSON', badJson],
]) {
  test(label + ': partial results remain honest and retry recovers the missing cheaper store', async () => {
    const { click, element, calls, run } = await start({ 'data/c/b.json': [failure] });
    await click();
    assert.equal(element('go').disabled, false);
    assert.equal(run('lastResults.length'), 1);
    assert.match(element('resultsNote').textContent, /непълн/i);
    assert.match(element('resultsNote').textContent, /1 от 2/);
    assert.doesNotMatch(element('resultsNote').textContent, /Цени от 30\.12\.2026/);
    assert.doesNotMatch(element('resultList').innerHTML, /class="res best"/);
    assert.equal(element('.results-head h2').textContent, 'Магазини с налични данни');
    assert.doesNotMatch(element('resultList').innerHTML, /class="rank">1</);
    await click();
    assert.equal(calls.get('data/c/a.json'), 1, 'successful city is reused');
    assert.equal(calls.get('data/c/b.json'), 2, 'failed city must retry');
    assert.equal(run('lastResults.length'), 2);
    assert.match(element('resultsNote').textContent, /Цени от 30\.12\.2026/);
    assert.match(element('resultList').innerHTML, /class="res best"/);
    assert.match(element('resultList').innerHTML, /2,00 €/);
    assert.equal(element('.results-head h2').textContent, 'Най-изгодни магазини');
  });
}

test('all cities unavailable is not a no-shops result; retry is enabled', async () => {
  const { click, element, run } = await start({
    'data/c/a.json': [unavailable], 'data/c/b.json': [disconnected],
  });
  await click();
  assert.equal(element('go').disabled, false);
  assert.match(element('resultsNote').textContent, /0 от 2/);
  assert.match(element('resultsNote').textContent, /опитай/i);
  assert.doesNotMatch(element('resultsNote').textContent, /Няма магазини с данни до/);
  assert.equal(run('lastResults.length'), 0);
  await click();
  assert.equal(run('lastResults.length'), 2);
});

test('a successful empty city dataset is not an outage', async () => {
  const { click, element, calls } = await start({
    'data/c/b.json': [() => ({ ok: true, json: async () => ({ date: '2026-12-30', stores: [] }) })],
  });
  await click();
  assert.doesNotMatch(element('resultsNote').textContent, /непълн/i);
  assert.match(element('resultList').innerHTML, /class="res best"/);
  await click();
  assert.equal(calls.get('data/c/b.json'), 1);
});

test('mixed dated city prices do not inherit metadata date or get a winner', async () => {
  const { click, element, calls } = await start({
    'data/c/b.json': [() => cityResponse(1, '2026-12-28')],
  });
  await click();
  assert.match(element('resultsNote').textContent, /различни дати/i);
  assert.match(element('resultList').innerHTML, /28\.12\.2026/);
  assert.match(element('resultList').innerHTML, /30\.12\.2026/);
  assert.doesNotMatch(element('resultList').innerHTML, /class="res best"/);
  assert.doesNotMatch(element('resultList').innerHTML, /class="rank">1</);
  await click();
  assert.equal(calls.get('data/c/b.json'), 2);
  assert.match(element('resultsNote').textContent, /Цени от 30\.12\.2026/);
  assert.match(element('resultList').innerHTML, /class="res best"/);
});
test('legacy undated city stays usable but does not claim metadata date', async () => {
  const { click, element } = await start({
    'data/c/b.json': [() => cityResponse(1, null)],
  });
  await click();
  assert.match(element('resultsNote').textContent, /неизвестна дата/i);
  assert.match(element('resultList').innerHTML, /неизвестна дата/i);
  assert.doesNotMatch(element('resultsNote').textContent, /Цени от 30\.12\.2026/);
  assert.doesNotMatch(element('resultList').innerHTML, /class="res best"/);
  assert.match(element('resultList').innerHTML, /2,00 €/);
});
test('newer city date than metadata also blocks single-date comparison', async () => {
  const { click, element } = await start({
    'data/c/b.json': [() => cityResponse(1, '2026-12-31')],
  });
  await click();
  assert.match(element('resultsNote').textContent, /различни дати/i);
  assert.match(element('resultList').innerHTML, /31\.12\.2026/);
  assert.doesNotMatch(element('resultList').innerHTML, /class="res best"/);
});

test('equal chain totals from different source dates are not grouped as identical prices', async () => {
  const { click, element } = await start({
    'data/c/b.json': [() => cityResponse(3, '2026-12-28')],
  });
  await click();
  assert.equal((element('resultList').innerHTML.match(/class="res /g) || []).length, 2);
  assert.doesNotMatch(element('resultList').innerHTML, /още 1 магазин/);
});
test('impossible source date is treated as unknown', async () => {
  const { click, element } = await start({
    'data/c/b.json': [() => cityResponse(1, '2026-02-31')],
  });
  await click();
  assert.match(element('resultsNote').textContent, /неизвестна дата/i);
  assert.doesNotMatch(element('resultList').innerHTML, /31\.02\.2026/);
  assert.doesNotMatch(element('resultList').innerHTML, /class="res best"/);
});
