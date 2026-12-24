import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { buildOffline } from '../tools/build-offline.mjs';
import { catalogMatches } from '../public/ui/catalog.js';
import { valid } from '../public/core/engine.js';
import { createBookmarks } from '../public/ui/places.js';
import { walks } from '../public/data/walks.js';

class Element {
  style = { setProperty() {} };
  classList = { toggle() {} };
  children = [];
  value = '';
  textContent = '';
  append(...elements) {
    this.children.push(...elements);
  }
  replaceChildren(...elements) {
    this.children = elements;
  }
  setAttribute() {}
  checkValidity() {
    return true;
  }
  showModal() {
    this.open = true;
  }
}

function launch(html, search = '', fetch) {
  const els = Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map((m) => [m[1], new Element()]));
  els.category.parentElement = new Element();
  els.syncLeg = new Element();
  els.fix = new Element();
  els.actual = new Element();
  const handlers = {};
  const window = {
    URL,
    URLSearchParams,
    location: { protocol: fetch ? 'https:' : 'file:', search },
    innerWidth: 1300,
    fetch,
    AbortSignal,
    setTimeout: (resolve) => resolve(),
    document: {
      getElementById: (id) => els[id],
      querySelectorAll: () => [],
      createElement: () => new Element(),
      createElementNS: () => new Element(),
      createDocumentFragment: () => new Element(),
      body: new Element(),
      addEventListener: (name, cb) => {
        handlers[name] = cb;
      },
    },
  };
  for (const [, code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    runInNewContext(code, window, { timeout: 3000 });
  }
  return { els, click: (dataset) => handlers.click({ target: { closest: () => ({ dataset }) } }) };
}

test('public bundle executes with minimal DOM and supports red, seasonal and free planning', async () => {
  const bundle = await buildOffline();
  assert.doesNotMatch(bundle, /local\.js|export const |type="module"|const historical = \{"/);
  const { els: e, click } = launch(bundle);
  assert.match(e.location.textContent, /四季街区/);
  assert.match(e.map.src, /^https:\/\/www\.amap\.com\/ssr\/embed\/dir/);
  assert.match(e.nav.href, /^https:\/\/uri\.amap\.com\/navigation/);
  e.words.value = '秋天想看梧桐，带爸妈慢走两小时';
  e.ask.onsubmit({ preventDefault() {} });
  assert.match(e.title.textContent, /衡山路/);
  assert.match(e.stats.innerHTML, /94<\/strong> 分钟/);
  e.budget.value = '70';
  e.budget.onchange();
  assert.match(e.stats.innerHTML, /61<\/strong> 分钟/);
  e.review.onclick();
  assert.match(e.dc.textContent, /共 61 分钟/);
  assert.equal(e.dc.children.at(-1).textContent, '复制带队单');
  click({ kind: 'red' });
  assert.match(e.location.textContent, /上海红途/);
  e.clear.onclick();
  assert.equal(e.save.disabled, true);
  e.overview.onclick();
  assert.ok(e.atlas.open);
  e.zoomIn.onclick();
  assert.ok(e.plot.children.length);
  e.fit.onclick();
  e.useFilters.onclick();
  e.atlasSearch.value = '武康';
  e.atlasSearch.oninput();
  e.atlasList.children[0].children[0].children.at(-1).children[1].onclick();
  assert.match(e.count.textContent, /1 \/ 8/);
  assert.match(e.timeline.innerHTML, /武康/);
  e.reset.onclick();
  assert.ok(!e.save.disabled);
  assert.match(launch(bundle, '?kind=walk').els.location.textContent, /四季街区/);
});

test('catalog retains distinct entries sharing a coordinate, hides closed results, respects initial filters', () => {
  const a = { name: '甲校', lng: 121.42, lat: 31.3, src: 'catalog', type: '校园' };
  const sites = [a, { ...a, name: '乙校' }, { ...a, name: '暂停点', lng: 121.3, st: '暂停开放' }];
  const walk = { city: '上海', points: [['暂停点', 121.3, 31.3, 20, '主题']] };
  const args = {
    walk,
    walks: [walk],
    sites,
    pts: [],
    online: [],
    q: '',
    category: '',
    origin: '',
    hideClosed: true,
  };
  assert.deepEqual(
    catalogMatches(args).map((p) => p[0]),
    ['甲校', '乙校'],
  );
  assert.equal(catalogMatches({ ...args, hideClosed: false }).length, 3);
  assert.equal(catalogMatches({ ...args, pts: [['甲校', 121.42, 31.3]] }).length, 0);
  const online = [
    ['甲校（暂停开放）', 121.22, 31.21, 20, '高德在线'],
    ['乙校', 121, 31, 20, '暂不开放'],
  ];
  assert.equal(catalogMatches({ ...args, online }).length, 2);
  assert.equal(catalogMatches({ ...args, online, hideClosed: false }).length, 5);
  assert.equal(catalogMatches({ ...args, q: '乙' }).length, 1);
  assert.equal(catalogMatches({ ...args, origin: 'amap' }).length, 0);
});

test('theme import validates optional team settings', () => {
  const w = walks[0];
  for (const fields of [
    { kind: 'other' },
    { buffer: 1.5 },
    { buffer: 31 },
    { must: [0, 0] },
    { must: [w.points.length] },
    { must: true },
  ]) {
    assert.equal(valid({ ...w, ...fields }), false);
  }
  assert.equal(valid({ ...w, kind: 'walk', buffer: 3, must: [1] }), true);
});

test('online mode hides closed POIs and preserves calibrated lengths when the next query fails', async () => {
  const calls = [];
  let fail = false;
  const mock = async (url, opts) => {
    assert.equal(opts.headers['X-Walk-App'], '1');
    const path = url.split('?')[0];
    calls.push(path);
    const data = {
      '/api/status': { enabled: true },
      '/api/search': [
        ['甲（暂停开放）', 121.2, 31.2, 20, '高德在线'],
        ['乙开放', 121.3, 31.3, 20, '高德在线'],
      ],
      '/api/walk': { min: 1, d: 111 },
    }[path];
    assert.ok(data);
    return { ok: !fail, json: async () => (fail ? { error: '本次额度不足' } : data) };
  };
  const { els: e } = launch(await buildOffline(), '', mock);
  await new Promise((r) => setImmediate(r));
  e.query.value = '模拟地点';
  await e.lookup.onsubmit({ preventDefault() {} });
  assert.match(e.results.innerHTML, /乙开放/);
  assert.doesNotMatch(e.results.innerHTML, /暂停开放/);
  await e.syncLeg.onclick();
  assert.deepEqual(calls, ['/api/status', '/api/search', '/api/walk']);
  assert.match(e.timeline.innerHTML, /111 米/);
  assert.match(e.correct.innerHTML, /111 米/);
  e.review.onclick();
  assert.match(e.dc.textContent, /111 米/);
  const previous = e.timeline.innerHTML;
  fail = true;
  await e.sync.onclick();
  assert.equal(e.timeline.innerHTML, previous);
  assert.match(e.status.textContent, /额度不足/);
  assert.equal(e.sync.disabled, false);
  assert.equal(e.syncLeg.disabled, false);
});

test('two collections share one page and retain edited itineraries across switches', async () => {
  const {els:e,click} = launch(await buildOffline());
  e.budget.value='70';
  e.budget.onchange();
  const title=e.title.textContent;
  click({kind:'red'});
  assert.match(e.location.textContent,/上海红途/);
  e.budget.value='160';
  e.budget.onchange();
  click({op:'del',i:'0'});
  click({kind:'walk'});
  assert.equal(e.title.textContent,title);
  assert.equal(e.budget.value,'70');
  click({kind:'red'});
  assert.equal(e.budget.value,'160');
  assert.match(e.count.textContent,/4 \/ 8/);
  click({kind:'red'});
  assert.equal(e.budget.value,'160');
  assert.match(e.count.textContent,/4 \/ 8/);
});

test('a two-hour teaching plan can replace a stop, keep the required stop and explain a conflict', async () => {
  const {els:e,click} = launch(await buildOffline());
  assert.equal(e.demoTeam.hidden,true);
  click({kind:'red'});
  e.demoTeam.onclick();
  assert.match(e.stats.innerHTML,/116<\/strong> 分钟/);
  assert.match(e.timeline.innerHTML,/内山书店旧址.*鲁迅故居.*鲁迅墓/);
  click({op:'closed',i:'2'});
  assert.match(e.stats.innerHTML,/117<\/strong> 分钟.*余量 3 分钟/);
  assert.match(e.timeline.innerHTML,/内山书店旧址.*李白烈士故居.*鲁迅墓/);
  assert.doesNotMatch(e.timeline.innerHTML,/鲁迅故居/);
  e.review.onclick();
  assert.match(e.dc.textContent,/加入 李白烈士故居 · 不再安排 鲁迅故居 · 多用 1 分钟/);
  assert.match(e.dc.textContent,/必去 · 鲁迅墓/);
  e.budget.value='60';
  e.budget.onchange();
  assert.match(e.stats.textContent,/至少需要 80 分钟/);
  assert.equal(e.poster.disabled,true);
  e.reset.onclick();
  assert.match(e.stats.innerHTML,/116<\/strong> 分钟/);
});

test('seasonal map can add a stop, distinguish a bookmark and show only planned stops', async () => {
  const {els:e,click} = launch(await buildOffline());
  e.words.value='上海秋天看梧桐，带爸妈走两小时';
  e.ask.onsubmit({preventDefault(){}});
  e.clear.onclick();
  e.explore.onclick();
  e.atlasSearch.value='武康大楼';
  e.atlasSearch.oninput();
  const first = ()=>e.atlasList.children[0].children[0];
  first().children.at(-1).children[0].onclick();
  assert.match(e.myFav.textContent,/1/);
  assert.match(e.count.textContent,/0 \/ 8/);
  e.onlyFav.onclick();
  assert.match(first().children[2].textContent,/预计/);
  first().children.at(-1).children[1].onclick();
  assert.match(e.timeline.innerHTML,/武康大楼/);
  e.fitChosen.onclick();
  assert.equal(e.plot.children.at(-1).children.length,1);
  click({kind:'red'});
  e.myFav.onclick();
  assert.match(e.atlasCount.textContent,/^1 处/);
  assert.equal(e.plot.children.at(-1).children.length,1);
});

test('bookmarks survive reloads, respect cities, and fail gracefully if storage is blocked', () => {
  let str = null;
  const storage=()=>({getItem:()=>str,setItem:(_,value)=>{str=value;}});
  const p=walks[0].points[1];
  createBookmarks(storage).toggle('上海',p);
  const read=createBookmarks(storage);
  assert.equal(read.has('上海',p),true);
  assert.deepEqual(read.list('杭州'),[]);
  read.toggle('上海',p);
  assert.deepEqual(createBookmarks(storage).list('上海'),[]);
  const temporary=createBookmarks(()=>{ throw Error('storage'); });
  assert.match(temporary.toggle('上海',p),/仅本次/);
  assert.equal(temporary.has('上海',p),true);
});
