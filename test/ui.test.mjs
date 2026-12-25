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
  attrs = {};
  setAttribute(k,v) { this.attrs[k]=v; }
  getScreenCTM() { return {inverse:()=>null}; }
  setPointerCapture() {}
  click() { return this.onclick?.(); }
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
    DOMPoint: class { constructor(x,y){ this.x=x;this.y=y; } matrixTransform(){ return this; } },
    clearTimeout() {},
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
  assert.equal(e.map.hidden,true);
  assert.equal(e.routePreview.hidden,false);
  assert.match(e.mapTitle.textContent,/全程/);
  click({leg:'0'});
  assert.equal(e.map.hidden,false);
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
    if(path==='/api/base') return {ok:false,status:503};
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
  const { els: e, click } = launch(await buildOffline(), '', mock);
  await new Promise((r) => setImmediate(r));
  e.query.value = '模拟地点';
  await e.lookup.onsubmit({ preventDefault() {} });
  assert.match(e.results.innerHTML, /乙开放/);
  assert.doesNotMatch(e.results.innerHTML, /暂停开放/);
  click({leg:'0'});
  await e.syncLeg.onclick();
  assert.deepEqual(calls, ['/api/status', '/api/base', '/api/search', '/api/walk']);
  assert.match(e.timeline.innerHTML, /111 米/);
  assert.equal(e.map.hidden,true);
  click({leg:'0'});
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

test('both collections allow typing Shanghai streets, seasons and an unlisted offline request safely', async () => {
  const {els:e}=launch(await buildOffline(),'?kind=red');
  for(const [q,name] of [
    ['思南路','思南路'],['甜爱路','甜爱路'],['山阴路','山阴路'],['安福路','安福路'],
    ['淮海路','淮海路'],['杨浦滨江','杨浦滨江'],['春天赏花','顾村公园'],['秋叶','世纪公园']
  ]) {
    e.words.value=q;
    await e.words.onkeydown({key:'Enter',preventDefault(){}});
    assert.ok(e.title.textContent.startsWith(name),q);
    assert.ok(e.timeline.innerHTML.includes('<b>'));
    assert.match(e.location.textContent,/四季街区/);
  }
  assert.match(e.choiceTabs.innerHTML,/热门街区/);
  const original=e.timeline.innerHTML;
  e.words.value='愚园路散步';
  await e.ask.onsubmit({preventDefault(){}});
  assert.equal(e.timeline.innerHTML,original);
  assert.match(e.feedback.textContent,/未找到起点.*愚园路.*保留/);
  assert.ok(e.builder.open);
});

test('red form combines filters, pins a required stop and reports conflicting constraints without losing work', async () => {
  const {els:e,click}=launch(await buildOffline());
  click({kind:'red'});
  assert.equal(e.builder.open,true);
  assert.match(e.district.innerHTML,/崇明区/);
  assert.match(e.interest.innerHTML,/抗战记忆/);
  const generate=()=>e.buildTrip.onsubmit({preventDefault(){}});
  Object.assign(e.district,{value:'虹口区'});
  e.interest.value='文学出版';
  e.audience.value='学生';
  e.duration.value='120';
  e.anchor.value='内山书店旧址';
  e.requiredStop.value='鲁迅墓';
  e.radius.value='1800';
  e.depart.value='13:00';
  await generate();
  assert.match(e.title.textContent,/内山.*文学出版/);
  assert.match(e.timeline.innerHTML,/13:00.*内山书店旧址.*鲁迅墓.*已必去/);
  assert.equal(e.speed.value,'3');
  assert.equal(e.buffer.value,5);
  const original=e.timeline.innerHTML;
  e.radius.value='100';
  await generate();
  assert.equal(e.timeline.innerHTML,original);
  assert.match(e.feedback.textContent,/半径.*保留/);
  assert.equal(e.generate.disabled,false);
  e.clearCriteria.onclick();
  assert.equal(e.requiredStop.value,'');
  assert.equal(e.timeline.innerHTML,original);
});

test('unlisted streets resolve by name and nearby category, origin can change, variants reuse results', async () => {
  const calls=[];
  const mock=async path=>{
    const url=new URL(path,'http://localhost'),q=url.searchParams;
    calls.push(url);
    if(url.pathname==='/api/base') return {ok:false,status:503};
    if(url.pathname==='/api/walk') return {ok:true,json:async()=>({min:2,d:130})};
    const offset=q.get('center')?.startsWith('121.431')?0.011:0;
    const data=url.pathname==='/api/status'?{enabled:true}:url.pathname==='/api/search'?
      [['愚园路',121.42,31.22,10,'高德在线 · 静安区'],['愚园路',121.431,31.22,10,'高德在线 · 长宁区']]:
      q.get('q')==='咖啡'?[['测试咖啡',121.422+offset,31.221,20,'高德在线 · 上海市']]:
      Array.from({length:12},(_,i)=>['测试洋房'+i,121.421+0.0004*i+offset,31.22,20,'高德在线 · 上海市']);
    return {ok:true,json:async()=>data};
  };
  const {els:e}=launch(await buildOffline(),'',mock);
  await new Promise(resolve=>setImmediate(resolve));
  e.words.value='周六下午想去愚园路散步，喜欢老洋房、咖啡馆和拍照，预计两小时';
  await e.ask.onsubmit({preventDefault(){}});
  assert.equal(calls[1].pathname,'/api/base');
  assert.equal(calls[1].searchParams.get('center'),'121.475213,31.228827');
  assert.equal(calls[2].searchParams.get('q'),'愚园路');
  assert.equal(calls[3].pathname,'/api/nearby');
  assert.equal(calls[3].searchParams.get('type'),'walk');
  assert.match(e.timeline.innerHTML,/14:00.*愚园路/);
  assert.match(e.timeline.innerHTML,/测试咖啡/);
  assert.match(e.timeline.innerHTML,/洋房/);
  assert.equal(e.alternativeLabel.hidden,false);
  const lookups=()=>calls.filter(u=>['/api/search','/api/nearby'].includes(u.pathname));
  const before=lookups().length;
  await e.different.onclick();
  assert.equal(lookups().length,before);
  e.alternatives.value='1';
  await e.alternatives.onchange();
  assert.equal(calls.findLast(u=>u.pathname==='/api/nearby').searchParams.get('center'),'121.431,31.22');
  assert.match(e.timeline.innerHTML,/长宁区/);
});

test('switching collection during an outstanding lookup prevents a late replacement',async()=>{
  let release;
  const wait=new Promise(resolve=>{release=resolve;});
  const mock=async path=>({ok:true,json:async()=>path.startsWith('/api/status')?{enabled:true}:await wait});
  const {els:e,click}=launch(await buildOffline(),'',mock);
  await new Promise(resolve=>setImmediate(resolve));
  e.words.value='愚园路附近逛逛';
  const pending=e.ask.onsubmit({preventDefault(){}});
  click({kind:'red'});
  release([['愚园路',121.42,31.22,20,'高德在线']]);
  await pending;
  assert.match(e.location.textContent,/上海红途/);
  assert.equal(e.generate.disabled,false);
});

test('overview shows every point alongside the full route and supports tap-to-pick without search', async()=>{
  const {els:e,click}=launch(await buildOffline());
  for(const kind of ['walk','red']) {
    click({kind});
    if(kind==='red') e.demoTeam.onclick();
    e.explore.onclick();
    const layer=()=>e.plot.children.at(-1).children;
    const pins=()=>layer().filter(p=>p.attrs.class?.startsWith('pinTarget'));
    const count=Number.parseInt(e.atlasCount.textContent);
    assert.equal(pins().length,count);
    const stops=pins().filter(p=>p.attrs.class.includes('chosen'));
    assert.ok(stops.length>=2);
    assert.equal(layer().filter(p=>p.attrs.class==='trip').length,stops.length-1);
    assert.deepEqual(stops.map(p=>p.children.at(-1).textContent),stops.map((_,i)=>String(i+1)));
    assert.equal(e.atlasAmap.href,e.allMap.href);
    assert.equal(e.atlasShare.disabled,false);
    e.alongRoute.onclick();
    assert.ok(pins().length>=stops.length);
    e.fit.onclick();
    assert.equal(pins().length,count);
    e.clear.onclick();
    e.explore.onclick();
    const pin=pins()[0];
    const [clientX,clientY]=pin.attrs.transform.slice(10,-1).split(',').map(Number);
    const tap={clientX,clientY,isPrimary:true,pointerId:1};
    e.plot.onpointerdown(tap);
    e.plot.onpointerup(tap);
    assert.equal(e.mapPick.hidden,false);
    assert.equal(e.atlasSearch.value,'');
    assert.equal(e.mapPick.children[0].textContent,pin.children[0].textContent);
    e.mapPick.children[1].onclick();
    assert.match(e.mapPick.children[1].textContent,/已收藏/);
    e.mapPick.children[2].onclick();
    assert.match(e.count.textContent,/1 \/ 8/);
    assert.equal(e.atlasShare.disabled,false);
  }
});

test('Hongkou automatically draws consecutive roads and refreshes links on reroute, no time edits',async()=>{
  const calls=[];
  const mock=async path=>{
    const u=new URL(path,'http://localhost');
    if(u.pathname==='/api/status') return {ok:true,json:async()=>({enabled:true})};
    if(u.pathname==='/api/base') return {ok:false,status:503};
    const [a,b]=['from','to'].map(k=>u.searchParams.get(k));
    calls.push([a,b]);
    return {ok:true,json:async()=>({min:64,path:[a,b].map(v=>v.split(',').map(Number))})};
  };
  const {els:e,click}=launch(await buildOffline(),'',mock);
  await new Promise(r=>setImmediate(r));
  click({kind:'red'});
  e.demoTeam.onclick();
  const before=e.timeline.innerHTML;
  const url=e.atlasAmap.href;
  e.explore.onclick();
  await new Promise(r=>setImmediate(r));
  assert.equal(calls.length,2);
  assert.equal(calls[0][1],calls[1][0]);
  assert.match(e.roadState.textContent,/2\/2/);
  assert.equal(e.timeline.innerHTML,before);
  assert.equal(e.plot.children.at(-1).children.filter(p=>p.attrs.class==='roadLine').length,2);
  e.fitChosen.onclick();
  await new Promise(r=>setImmediate(r));
  assert.equal(calls.length,2);
  click({op:'closed',i:'2'});
  assert.notEqual(e.atlasAmap.href,url);
  assert.match(decodeURIComponent(e.atlasAmap.href),/李白烈士故居/);
  assert.doesNotMatch(decodeURIComponent(e.atlasAmap.href),/鲁迅故居/);
  assert.equal(e.map.hidden,true);
});

test('starting a manual map itinerary can be undone before closing the map', async()=>{
  const {els:e,click}=launch(await buildOffline());
  click({kind:'red'});
  e.demoTeam.onclick();
  const before=e.timeline.innerHTML;
  e.explore.onclick();
  assert.equal(e.atlasShare.onclick,e.poster.onclick);
  e.mapNew.onclick();
  assert.equal(e.timeline.innerHTML,'');
  assert.equal(e.atlasShare.disabled,true);
  assert.equal(e.mapNew.textContent,'还原原路线');
  e.atlasList.children[0].children[0].children.at(-1).children[1].onclick();
  assert.match(e.count.textContent,/1 \/ 8/);
  e.mapNew.onclick();
  assert.equal(e.timeline.innerHTML,before);
  assert.equal(e.atlasShare.disabled,false);
  assert.equal(e.mapNew.textContent,'从零选点');
});

test('start with three simple actions, preserve edits when resuming and isolate collection state', async () => {
  const {els:e,click}=launch(await buildOffline());
  assert.equal(e.homePanel.hidden,false);
  assert.equal(e.resume.hidden,true);
  assert.equal(e.storeTrip.hidden,true);
  assert.equal(e.builder.hidden,true);
  e.showFilters.click();
  assert.equal(e.builder.hidden,false);
  e.showFilters.click();
  e.words.value='思南路，慢走两小时';
  await e.ask.onsubmit({preventDefault(){}});
  assert.equal(e.homePanel.hidden,false);
  assert.equal(e.atlas.open,true);
  assert.equal(e.fitChosen.attrs['aria-pressed'],'true');
  assert.match(e.activeTrip.textContent,/思南路/);
  assert.equal(e.routeNotes.hidden,false);
  assert.match(e.title.textContent,/思南路/);
  e.budget.value='70';
  e.budget.onchange();
  const edited=e.timeline.innerHTML;
  e.homeButton.click();
  assert.equal(e.resume.hidden,false);
  click({kind:'red'});
  assert.equal(e.resume.hidden,true);
  assert.equal(e.builder.hidden,true);
  click({kind:'walk'});
  e.resume.click();
  assert.equal(e.homePanel.hidden,false);
  assert.equal(e.atlas.open,true);
  assert.equal(e.fitChosen.attrs['aria-pressed'],'true');
  assert.match(e.activeTrip.textContent,/思南路/);
  assert.equal(e.routeNotes.hidden,false);
  assert.equal(e.budget.value,'70');
  assert.equal(e.timeline.innerHTML,edited);
  assert.match(e.summaryJump.textContent,/看行程/);
  e.routePreview.click();
  assert.match(e.atlasTitle.textContent,/全程路线/);
});

test('starting at the city map does not add an implicit itinerary', async () => {
  const {els:e}=launch(await buildOffline());
  e.startMap.click();
  assert.equal(e.atlas.open,true);
  assert.equal(e.timeline.innerHTML,'');
  assert.match(e.atlasCount.textContent,/已选 0/);
  assert.match(e.title.textContent,/我的漫步/);
  assert.equal(e.map.hidden,true);
});


test('red atlas shows distances, edits the budget, and leaves a saved place off the itinerary',async()=>{
  const {els:e}=launch(await buildOffline(),'?kind=red');
  assert.equal(e.startMap.textContent,'上海红色地标全览');
  e.startMap.click();
  assert.match(e.distanceLabel.textContent,/直线距离.*人民广场/);
  const first=()=>e.atlasList.children[0].children[0];
  assert.match(first().children[0].children[0].textContent,/米|公里/);
  first().children.at(-1).children[0].click();
  assert.match(e.onlyFav.textContent,/1$/);
  assert.match(e.atlasCount.textContent,/已选 0/);
  first().children.at(-1).children[1].click();
  assert.match(e.atlasCount.textContent,/已选 1/);
  e.mapBudget.value='180';
  e.mapBudget.onchange();
  assert.equal(e.budget.value,'180');
  e.fitChosen.click();
  assert.equal(first().children[0].children[0].textContent,'起点');
  e.fit.click();
  assert.match(e.atlasTitle.textContent,/红色地标全览/);
});

test('Shanghai atlas separates the reference from the route and allows a custom map point',async()=>{
  const {els:e}=launch(await buildOffline(),'?kind=red&view=atlas');
  e.startMap.click();
  const card=()=>e.atlasList.children[0].children[0];
  const name=card().children[0].textContent;
  card().children[0].click();
  assert.equal(e.distanceFrom.textContent,'上海人民广场');
  e.mapPick.children[2].click();
  assert.equal(e.distanceFrom.textContent,'上海人民广场');
  assert.equal(e.railCount.textContent,'已选 1 / 8');
  assert.equal(e.railStops.children[0].children[1].children[0].textContent,name);
  card().children.at(-1).children[2].click();
  assert.equal(e.distanceFrom.textContent,name);
  assert.equal(card().children[0].children[0].textContent,'参照点');
  e.distanceFrom.click();
  e.pickRef.click();
  const tap={clientX:40,clientY:40,isPrimary:true,pointerId:1};
  e.plot.onpointerdown(tap);
  e.plot.onpointerup(tap);
  assert.equal(e.distanceFrom.textContent,'自选位置');
  assert.equal(e.railCount.textContent,'已选 1 / 8');
  e.resetRef.click();
  assert.equal(e.distanceFrom.textContent,'上海人民广场');
  e.railStops.children[0].children[2].click();
  assert.equal(e.railCount.textContent,'已选 0 / 8');
});

test('dragging moves marker and background together, cancellation rolls back and a pan does not select',async()=>{
  const {els:e}=launch(await buildOffline(),'?kind=red');
  e.startMap.click();
  const [ground,layer]=e.plot.children;
  const position=()=>layer.children.find(el=>el.attrs.class==='originPin').attrs.transform.slice(10,-1).split(',').map(Number);
  const before=position();
  const tap={clientX:300,clientY:250,isPrimary:true,pointerId:4};
  const drag={...tap,clientX:320,clientY:273};
  e.plot.onpointerdown(tap);
  e.plot.onpointermove(drag);
  assert.equal(ground.attrs.transform,'translate(20,23)');
  assert.equal(layer.attrs.transform,ground.attrs.transform);
  e.plot.onpointercancel(drag);
  assert.deepEqual(position(),before);
  assert.equal(layer.attrs.transform,'translate(0,0)');
  e.plot.onpointerdown(tap);
  e.plot.onpointermove(drag);
  e.plot.onpointerup(drag);
  assert.deepEqual(position().map((x,i)=>Math.round(x-before[i])),[20,23]);
  assert.equal(e.distanceFrom.textContent,'上海人民广场');
  assert.equal(e.mapPick.hidden,true);
  assert.equal(e.railCount.textContent,'已选 0 / 8');
});

test('home starts at Shanghai People’s Square with an empty plan and keeps the chosen duration and stops',async()=>{
  const {els:e,click}=launch(await buildOffline());
  assert.equal(e.atlas.open,true);
  assert.equal(e.city.value,'上海');
  assert.equal(e.homeCity.textContent,'上海');
  assert.equal(e.homeCenter.attrs['aria-pressed'],'true');
  const origin=()=>e.plot.children.at(-1).children.find(p=>p.attrs.class==='originPin');
  assert.equal(origin().attrs.transform,'translate(400,280)');
  assert.equal(e.distanceFrom.textContent,'上海人民广场');
  assert.equal(e.railCount.textContent,'已选 0 / 8');
  assert.equal(e.homeShare.disabled,true);
  e.mapBudget.value='180';
  e.mapBudget.onchange();
  e.homeList.click();
  const card=()=>e.atlasList.children[0].children[0];
  const name=card().children[0].textContent;
  card().children.at(-1).children[1].click();
  assert.equal(e.railCount.textContent,'已选 1 / 8');
  assert.equal(e.railStops.children[0].children[1].children[0].textContent,name);
  assert.equal(e.homeShare.disabled,false);
  e.railDetails.click();
  assert.equal(e.atlas.open,true);
  assert.equal(e.editorPane.hidden,false);
  assert.equal(e.budget.value,'180');
  e.finishEdit.click();
  assert.equal(e.editorPane.hidden,true);
  assert.equal(e.atlas.open,true);
  assert.equal(e.railCount.textContent,'已选 1 / 8');
  e.homeList.click();
  assert.match(e.distanceLabel.textContent,/上海人民广场/);
  click({kind:'red'});
  assert.equal(e.homeCity.textContent,'上海');
  assert.equal(e.railCount.textContent,'已选 0 / 8');
  assert.equal(origin().attrs.transform,'translate(400,280)');
  click({kind:'walk'});
  assert.equal(e.railCount.textContent,'已选 1 / 8');
  assert.equal(e.mapBudget.value,'180');
});

test('home only uses the Shanghai center for Shanghai, and the recenter button restores it',async()=>{
  const {els:e}=launch(await buildOffline());
  e.city.value='杭州';
  e.city.onchange();
  assert.equal(e.homeCity.textContent,'杭州');
  assert.equal(e.homeCenter.hidden,true);
  assert.doesNotMatch(e.distanceLabel.textContent,/上海人民广场/);
  e.city.value='上海';
  e.city.onchange();
  assert.equal(e.homeCenter.hidden,false);
  e.fit.click();
  assert.equal(e.homeCenter.attrs['aria-pressed'],'false');
  e.homeCenter.click();
  assert.equal(e.homeCenter.attrs['aria-pressed'],'true');
  assert.equal(e.railCount.textContent,'已选 0 / 8');
});

test('the map stays open during edits and returns to the full route after a budget conflict',async()=>{
  const {els:e,click}=launch(await buildOffline(),'?kind=red');
  e.demoTeam.click();
  e.railDetails.click();
  const verify=()=>{
    assert.equal(e.homePanel.hidden,false);
    assert.equal(e.atlas.open,true);
    assert.equal(e.fitChosen.attrs['aria-pressed'],'true');
    assert.equal(e.editorPane.hidden,false);
  };
  verify();
  click({op:'closed',i:'2'});
  assert.match(decodeURIComponent(e.atlasAmap.href),/李白烈士故居/);
  assert.match(e.railStats.children[0].textContent,/117 分钟/);
  e.budget.value='60';
  e.budget.onchange();
  assert.equal(e.homeShare.disabled,true);
  e.budget.value='120';
  e.budget.onchange();
  verify();
  assert.equal(e.homeShare.disabled,false);
  assert.equal(e.mapBudget.value,'120');
  click({leg:'0'});
  assert.equal(e.map.hidden,false);
  e.fitChosen.click();
  assert.equal(e.map.hidden,true);
  verify();
  e.finishEdit.click();
  assert.equal(e.editorPane.hidden,true);
  assert.equal(e.atlas.open,true);
});
