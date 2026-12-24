import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { walks } from '../public/data/walks.js';
import { pair, plan, valid } from '../public/core/engine.js';
import { readExport, toModule } from '../tools/build-data.mjs';

const fixture = () => ({
  sites: [
    {id:'one', name:'甲', type:'纪念场馆', lng:121.1, lat:31.2, src:'amap', extra:'DROP_THIS'},
    {id:'two', name:'乙', type:'名人故居', lng:121.2, lat:31.3, src:'catalog', weak:1},
    {id:'three', name:'丙', type:'革命旧址', lng:121.2, lat:31.3, src:'catalog'},
  ],
  measured: [
    {f:'one', t:'two', mode:'步行', dur:2, dist:2, path:['DROP_THIS']},
    {f:'two', t:'one', mode:'公交', dur:240, dist:850},
  ],
  meta: {selectable:3, routeDate:'2026-12-23', openDate:'2026-12-24'},
});
const html = data =>
  '<script>throw Error("DROP_THIS")</script><script id="biz-data" type="application/json">' +
  JSON.stringify(data) + '</script>';

test('public themes and import example work without a local data module', async () => {
  assert.ok(walks.filter(w => w.kind === 'red').length >= 8);
  assert.ok(walks.some(w => w.city === '杭州'));
  assert.equal(new Set(walks.map(w => w.city + ':' + w.name)).size, walks.length);
  for (const season of ['春','夏','秋','冬']) {
    assert.ok(walks.some(w => w.city === '上海' && w.season === season));
  }
  const example = JSON.parse(await readFile(new URL('../public/data/example.json', import.meta.url)));
  for (const w of [...walks,example]) {
    assert.equal(valid(w), true, w.name);
    const points = structuredClone(w.points);
    w.must?.forEach(i => { points[i].must = true; });
    const result = plan(points, w.budget, 4.5, {}, {buffer:w.buffer ?? 0});
    assert.ok(!result.error, w.name);
    assert.ok(result.ids.length >= 2 && result.time <= w.budget, w.name);
    assert.ok((w.must ?? []).every(i => result.ids.includes(i)), w.name);
    assert.ok(result.legs.every(leg => leg.src === '估算'));
  }
});

test('private import ignores code and paths, retaining co-located places and only directed walking legs', () => {
  const dataset = readExport(html(fixture()));
  assert.equal(dataset.sites.length, 3);
  const [p, q] = dataset.sites.map(s => [s.name,s.lng,s.lat]);
  assert.deepEqual(dataset.historical[pair(p,q)], {min:1,d:2,src:'高德历史'});
  assert.equal(dataset.historical[pair(q,p)], undefined);
  assert.doesNotMatch(toModule(dataset), /DROP_THIS/);
  assert.equal(dataset.snapshot.routeDate, '2026-12-23');
});

test('invalid local data never silently creates an incomplete import', () => {
  for (const mutate of [
    d => { d.sites[0].lat = null; },
    d => { d.sites[0].id = 'two'; },
    d => { d.measured[0].f = 'missing'; },
    d => { d.measured[0].dur = -1; },
    d => { d.measured.push(d.measured[0]); },
    d => { d.meta.selectable++; },
  ]) {
    const data = fixture();
    mutate(data);
    assert.throws(() => readExport(html(data)));
  }
  assert.throws(() => readExport('<html></html>'));
});

test('optional historical walking data supports the same public planner', async t => {
  let local;
  try {
    local = await import('../public/data/local.js');
  } catch (err) {
    if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
    return t.skip('No private import in this checkout.');
  }
  const coords = new Set(local.sites.map(s => s.lng + ',' + s.lat));
  const ids = new Set(local.sites.map(s => s.id));
  assert.equal(ids.size, local.sites.length);
  for (const [key, leg] of Object.entries(local.historical)) {
    const endpoints = key.split('|');
    assert.equal(endpoints.length, 2);
    assert.ok(endpoints.every(c => coords.has(c)));
    assert.ok(leg.min > 0 && leg.d > 0 && leg.src === '高德历史');
  }
  if (local.snapshot.openDate === '2026-12-24' && local.snapshot.routeDate === '2026-12-23') {
    assert.equal(ids.size, 1200);
    assert.equal(coords.size, 1048);
    assert.equal(Object.keys(local.historical).length, 17);
    assert.equal(local.sites.filter(s => s.src === 'amap').length, 295);
    const w = walks.find(w => w.name.includes('建党初心'));
    const result = plan(w.points, w.budget, 4.5, local.historical, {buffer:w.buffer});
    assert.ok(result.legs.some(l => l.src === '高德历史'));
  }
});
