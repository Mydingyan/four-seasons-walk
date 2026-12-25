import { attachExplorer } from './explorer.js';
import { calendarSeason, themeColors, initialWalk } from './seasons.js';
import { makeDraft, attachDrafts } from './drafts.js';
import {
  plan,
  spot,
  pair,
  metres,
  valid,
} from '../core/engine.js';
import { walks } from '../data/walks.js';
import { openPlaces, createBookmarks } from './places.js';
import { attachPoster } from './poster.js';
import { base, project, fit, markersURL, walkURL, createRoutePreview, roadLegend } from './mapkit.js';
import { loadLibrary, catalogMatches, isClosedPoint } from './catalog.js';

let sites = [],
  historical = {},
  snapshot = {};
const routeType = (w) => (w.kind === 'red' ? 'red' : 'walk');
const kindName = (w) => (routeType(w) === 'red' ? '上海红途' : '四季街区');
const $ = (id) => document.getElementById(id),
  esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const previewRoute=createRoutePreview($);
let refreshAtlas, detail=false;
const changes = new Map();
const bookmarks = createBookmarks();
const seasonNames = { 春: '春日花影', 夏: '夏日绿荫', 秋: '秋日金叶', 冬: '冬日晴蓝' };
let walk,
  pts = [],
  routes = {},
  result,
  leg = 0,
  keyword = '',
  web = false,
  online = [],
  seq = 0;
const clock = (m) =>
  (m >= 1440 ? '次日 ' : '') +
  String(Math.floor(m / 60) % 24).padStart(2, '0') +
  ':' +
  String(m % 60).padStart(2, '0');
const startMin = () => {
  let a = $('start').value.split(':').map(Number);
  return a[0] * 60 + a[1];
};
const cities = () => [...new Set(walks.map((w) => w.city))];
const at = (i) => pts[result.ids[i]],
  routeName = (i) => at(i)[0] + ' → ' + at(i + 1)[0];
const info = (title, body) => {
  $('dh').textContent = title;
  $('dc').textContent = body;
  $('dlg').showModal();
};
const link = (name, url) => {
  let a = document.createElement('a');
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = name + ' ↗';
  a.href = url;
  $('dc').append(a);
};
// Keep discovery separate from the active itinerary. Returning home does not reset edits.
let onHome=true, homeBoard;
const pageOptions=new URLSearchParams(location.search);
const requested=pageOptions.get('kind');
const directAtlas=pageOptions.get('view')==='atlas' && requested==='red';
// The full editor borrows the right column. Individual AMap legs use the
// central pane only while their navigation or search controls are active.
let editing=false;
function setEditing(active) {
  if(active===editing) return;
  editing=active;
  $('editorPane').hidden=!active;
  $('atlas').classList.toggle('editingTrip',active);
  if(active) {
    $('editorPane').append($('right'));
    $('mapPane').append($('middle'));
    $('editorPane').scrollTop=0;
    if(innerWidth<=960) $('viewPlan').click();
  } else {
    $('detailDock').append($('middle'),$('right'));
    $('atlas').classList.toggle('legDetail',false);
    keyword='';
    detail=false;
  }
}
$('finishEdit').onclick=()=>setEditing(false);
$('backToTrip').onclick=()=>{
  keyword='';
  detail=false;
  showMap();
  $('fitChosen').click();
};
function leaveBoard() {
  setEditing(false);
  if(!homeBoard) return;
  homeBoard.dispose();
  homeBoard=refreshAtlas=null;
  $('atlas').open=false;
  $('atlas').classList.toggle('homeBoard',false);
}
function openBoard(showRoute=false) {
  if(!onHome || homeBoard) return;
  const planned=started.has(routeType(walk));
  $('routeNotes').hidden=!planned;
  $('routeAdvice').textContent=planned?walk.tip:'';
  $('save').hidden=!planned;
  homeBoard=explore(planned && result.ids?.length?'trip':'all',true,showRoute);
  $('homePanel').scrollTop=0;
  $(showRoute?'activeTrip':'question').focus?.({preventScroll:true});
}
function returnHome() {
  showPage(true);
  openBoard();
}
const started=new Set();
function showPage(home) {
  leaveBoard();
  onHome=home;
  if (!home) started.add(routeType(walk));
  document.body.classList.toggle('home',home);
  $('homePanel').hidden=!home;
  $('save').hidden=false;
  $('startMap').textContent=routeType(walk)==='red'?'上海红色地标全览':started.has(routeType(walk))?'地图加站':'地图选点';
  $('explore').textContent=routeType(walk)==='red'?'全市地标':'全市选点';
  $('resume').hidden=!home || !started.has(routeType(walk));
  $('storeTrip').hidden=home && !started.has(routeType(walk));
  $('toolsMenu').open=false;
  $('lookupPanel').hidden=true;
  $('addStop').setAttribute('aria-expanded','false');
  if(home) {
    $('feedback').textContent='';
    $('builder').hidden=true;
    $('showFilters').setAttribute('aria-expanded','false');
    $('homeCity').textContent=walk.city;
    $('homeTheme').textContent=routeType(walk)==='red'?'红色研学':seasonNames[calendarSeason()];
  } else {
    $('planMessage').textContent=$('feedback').textContent;
    $('title').focus?.({preventScroll:true});
  }
  globalThis.scrollTo?.(0,0);
}
$('summaryJump').onclick=()=>$('right').scrollIntoView({block:'start'});
$('homeButton').onclick=returnHome;
$('resume').onclick=()=>{
  if($('generate').disabled) return;
  if(homeBoard) {
    setEditing(false);
    if(result.ids?.length) $('fitChosen').click();
    else $('viewPlan').click();
  }
};
$('showFilters').onclick=()=>{
  const el=$('builder');
  el.hidden=!el.hidden;
  el.open=!el.hidden;
  $('showFilters').setAttribute('aria-expanded',String(!el.hidden));
};
$('addStop').onclick=()=>{
  const panel=$('lookupPanel');
  panel.hidden=!panel.hidden;
  $('addStop').setAttribute('aria-expanded',String(!panel.hidden));
  if(!panel.hidden) $('query').focus?.();
};
for (const id of ['about','import','save']) {
  $(id).addEventListener?.('click',()=>{$('toolsMenu').open=false;});
}
function routeListLimit(expand=false) {
  const cards=[...($('choices').querySelectorAll?.('[data-w]:not([hidden])')||[])];
  const more=$('moreChoices');
  more.hidden=cards.length<=3;
  more.textContent=expand?'收起路线 ↑':'查看全部 '+cards.length+' 条路线 ↓';
  more.setAttribute('aria-expanded',String(expand));
  cards.forEach((card,index)=>card.classList.toggle('beyond',!expand&&index>=3));
  more.onclick=()=>routeListLimit(!expand);
}
// Keep each workspace in memory while switching between the two collections.
function remember() {
  if (!walk) return;
  changes.set(routeType(walk), {
    walk, pts, routes, leg,
    fields: Object.fromEntries(['start','budget','speed','buffer','detour','mode','stay'].map(id => [id,$(id).value]))
  });
}
function switchCollection(kind) {
  if (routeType(walk) === kind) { if(!onHome) returnHome(); return; }
  const previous = changes.get(kind);
  const w = previous?.walk || initialWalk(walks, walk.city, kind) || initialWalk(walks, '上海', kind);
  if (w) { $('words').value=''; loadWalk(w, {previous,home:true}); }
}
function loadWalk(w, options = {}) {
  if (walk && routeType(w) !== routeType(walk)) remember();
  walk = w;
  routes = {};
  leg = 0;
  keyword = '';
  online = [];
  pts = w.points.map((p, i) => Object.assign([...p], { must: !!w.must?.includes(i) }));
  $('buffer').value = w.buffer ?? 0;
  $('detour').value = '1.35';
  $('stay').value = '';
  $('origin').value = '';
  $('category').value = '';
  $('hideClosed').checked = true;
  $('filters').hidden = false;
  $('category').parentElement.hidden = w.city !== '上海' || !sites.length;
  for (const b of document.querySelectorAll('[data-kind]')) {
    b.hidden = !walks.some((t) => routeType(t) === b.dataset.kind);
    b.classList.toggle('active', b.dataset.kind === routeType(w));
    b.setAttribute('aria-pressed', String(b.dataset.kind === routeType(w)));
  }

  $('query').value = '';
  $('mode').value = 'walk';
  $('city').innerHTML = cities()
    .map((c) => '<option>' + esc(c) + '</option>')
    .join('');
  $('city').value = w.city;
  $('start').value = options.start || w.start;
  $('budget').value = options.budget || w.budget;
  $('speed').value = options.speed || '4.5';
  $('location').textContent = w.manual ? w.city+' / '+kindName(w)+' / 自选站点' :
    w.city +
    '   /   ' +
    kindName(w) +
    '   /   ' +
    (w.season === '四季' ? '四季皆宜' : w.season + '日漫游');
  $('reset').hidden=!!w.manual;
  $('title').textContent = w.name;
  $('tip').textContent = w.tip;
  const now = calendarSeason();
  const red = routeType(w) === 'red';
  $('demoTeam').hidden = !red || w.city !== '上海';
  const season = w.season === '四季' ? now : w.season;
  for (const [key,value] of Object.entries(themeColors(w,now))) {
    document.body.style.setProperty('--' + key, value);
  }
  $('seasonHint').textContent = red ? '上海红途' : seasonNames[season] + (season === now ? ' · 当季' : ' · 预览');
  if (options.previous) {
    ({ pts, routes, leg } = options.previous);
    for (const [id,v] of Object.entries(options.previous.fields)) $(id).value = v;
    options.response = '已保留上次的选点与设置，请核对道路时间。';
  }
  $('question').textContent=red?'想去哪里研学？':'今天想去哪里走走？';
  $('showFilters').textContent=red?'按区域和主题筛选':'按条件筛选';
  // Prioritize the current season, then mix in streets usable all year.
  const rank=x=>red?0:x.season===now?0:x.season==='四季'?1:2;
  $('choices').innerHTML = walks
    .map((x,i)=>({x,i})).sort((a,b)=>rank(a.x)-rank(b.x))
    .map(({x,i}) =>
      x.city !== w.city || routeType(x) !== routeType(w)
        ? ''
        : '<button class="choice ' +
          (x === w ? 'active' : '') +
          '" data-w="' +
          i +
          '" style="--hue:' +
          themeColors(x,now).accent +
          ';--tint:' +
          themeColors(x,now).pale +
          '"><em>' +
          (routeType(x) === 'red' ? '研' : x.season === '四季' ? '全' : x.season) +
          '</em><span>' +
          esc(x.name) +
          '<small>建议预留 '+x.budget+' 分钟 · '+x.points.length+' 个地点</small></span><i aria-hidden="true">→</i></button>',
    )
    .join('');
  refreshExplorer(w);
  if(options.draft) {
    const d=options.draft;
    pts=d.points.map((p,i)=>Object.assign([...p],{must:d.required.includes(i),closed:d.paused.includes(i)}));
    $('buffer').value=d.buffer;
    $('detour').value=d.detour;
  }
  presentWalk(!options.home,options.response);
}
function presentWalk(showRoute,message='') {
  if(showRoute) started.add(routeType(walk));
  showPage(true);
  $('feedback').textContent=message;
  render();
  openBoard(showRoute);
}
function row(i, time, why = '') {
  let p = pts[i],
    b = (op, s, on = false) =>
      '<button data-i="' +
      i +
      '" data-op="' +
      op +
      '" class="' +
      (on ? 'on' : '') +
      '">' +
      s +
      '</button>';
  return (
    '<div class="stop"><time>' +
    time +
    '</time><div><b>' +
    esc(p[0]) +
    '</b><br><small>' +
    esc(why || p[4]) +
    '</small><details class="stopEdit"><summary>停留 '+p[3]+' 分钟'+(p.must?' · 必去':'')+'　编辑</summary><div class="actions"><input type=number aria-label="' +
    esc(p[0]) +
    '停留分钟" min=1 max=240 value="' +
    p[3] +
    '" data-min="' +
    i +
    '">分 ' +
    (i ? b('first', '起点') : '') +
    b('must', p.must ? '已必去' : '必去', p.must) +
    b('closed', p.closed ? '恢复' : '暂停') +
    b('del', '移除') +
    b('star', bookmarks.has(walk.city,p) ? '★ 已藏' : '☆ 收藏', bookmarks.has(walk.city,p)) +
    '</div></details></div></div>'
  );
}
const legDistance = (l) => (l.distanceEstimated ? '' : ' · ' + l.d + ' 米');
let changeNote = '';
function renderEdits() {
  render();
  if(editing) homeBoard?.updatePlan();
}
function render() {
  seq++;
  let limit = +$('budget').value;
  result = plan(
    pts,
    limit,
    +$('speed').value,
    { ...historical, ...routes },
    { buffer: +$('buffer').value, detour: +$('detour').value },
  );
  let r = result,
    t = startMin();
  $('timeline').innerHTML = '';
  $('summaryJump').textContent=r.error?'调整时间 ↓':r.ids.length+' 站 · '+r.time+' 分钟 · 看行程 ↓';
  $('stats').className = r.error ? 'error' : '';
  if (r.error) {
    $('stats').textContent = r.error;
    $('save').disabled = $('review').disabled = true;
  } else {
    $('save').disabled = $('review').disabled = false;
    $('stats').innerHTML =
      '<strong>' +
      r.ids.length +
      '</strong> 站　<strong>' +
      r.time +
      '</strong> 分钟　<strong>' +
      clock(t + r.time) +
      '</strong> 结束<br><small>余量 ' +
      (limit - r.time) +
      ' 分钟　·　步行 ' +
      r.transfer +
      ' 分钟　·　集合 ' +
      r.bufferTotal +
      ' 分钟　·　估算 ' +
      r.legs.filter((l) => l.src === '估算').length +
      ' 段</small>';
    $('timeline').innerHTML = r.ids
      .map((i, k) => {
        let s = row(i, clock(t));
        t += pts[i][3];
        let l = r.legs[k];
        if (!l) return s;
        t += l.min + l.buffer;
        return (
          s +
          '<button class="jump" data-leg="' +
          k +
          '">↓　步行 ' +
          l.min +
          ' 分' +
          legDistance(l) +
          ' · ' +
          esc(l.src) +
          (l.buffer ? ' · 集合 ' + l.buffer + ' 分' : '') +
          '　查路 ↗</button>'
        );
      })
      .join('');
  }
  $('drops').innerHTML = pts
    .map((p, i) =>
      r.ids?.includes(i)
        ? ''
        : row(
            i,
            p.closed ? '暂停' : '候选',
            p.closed ? '已排除，可恢复' : r.error ? '待调整' : '时间有限，设为必去可优先安排',
          ),
    )
    .join('');
  changeNote = '';
  $('changeLine').textContent = '';
  $('allMap').hidden = !r.ids?.length;
  $('atlasAmap').hidden = !r.ids?.length || (onHome && !started.has(routeType(walk)));
  $('atlasAmap').href = $('allMap').href = markersURL((r.ids || []).map(i=>pts[i]));
  $('atlasShareFoot').disabled = $('whole').disabled = $('poster').disabled = $('atlasShare').disabled = !r.ids?.length;
  $('myFav').textContent = '☆ 我的收藏 ' + bookmarks.list(walk.city).length;
  $('count').textContent = pts.length + ' / 8 站';
  $('sync').disabled = !r.legs?.length;
  $('status').textContent = web
    ? '已配置 Web 服务。点击后按当前行程逐段查询，重排后新路段需再次核对。'
    : '地图可联网查路。历史时长仅供参考，其余未校准段按直距和步速估算。未含返程、用餐和排队。';
  leg = Math.max(0, Math.min(leg, (r.legs?.length || 0) - 1));
  keyword = '';
  detail=false;
  showMap();
  find();
}
function url(path, params) {
  let u = new URL('https://www.amap.com/ssr/embed/' + path);
  u.search = new URLSearchParams({ ...params, platform: 'pc', src: 'sijimanbu' });
  return u.href;
}
function showMap(force = false) {
  if(editing) $('atlas').classList.toggle('legDetail',!!(detail || keyword));
  let r = result,
    overview = !keyword && !detail && !!r.ids?.length,
    route = !overview && !keyword && r.legs?.length > 0,
    center = pts.find((p) => !p.closed) || walk.points[0],
    u,
    nav;
  let name = (p) => spot(p) + ',' + p[0].replace(/[,;]/g, ' ');
  $('map').hidden=$('nav').hidden=$('mode').hidden=overview;
  previewRoute(overview?r.ids.map(i=>pts[i]):[],r.legs||[],web && !onHome && !$('atlas').open,force);
  const empty=!keyword && !r.ids?.length;
  $('emptyRoute').hidden=!empty;
  if(empty) {
    $('map').hidden=$('mode').hidden=$('nav').hidden=true;
    $('mapTitle').textContent=walk.city+' · 规划中';
    $('emptyRoute').textContent=pts.length ? r.error||'请调整行程' : '还没选地点，点这里打开地图选第一站';
    $('legs').innerHTML=$('correct').innerHTML='';
    return;
  }
  if(overview) {
    $('mapTitle').textContent=walk.city+' · 全程 '+r.ids.length+' 站';
  } else if (route) {
    let a = at(leg),
      b = at(leg + 1),
      mode = $('mode').value;
    u = url('dir', { from: name(a), to: name(b), type: mode });
    nav =
      'https://uri.amap.com/navigation?' +
      new URLSearchParams({
        from: name(a),
        to: name(b),
        mode,
        coordinate: 'gaode',
        callnative: 1,
        src: 'sijimanbu',
      });
    $('mapTitle').textContent = routeName(leg);
  } else {
    let key = keyword || center[0];
    u = url('search', { keyword: key, lng: center[1], lat: center[2], city: walk.city });
    nav = u;
    $('mapTitle').textContent = '高德查找 · ' + key;
  }
  $('mode').disabled = !route;
  if(nav) $('nav').href = nav;
  $('nav').textContent = route ? '高德本段导航 ↗' : '高德搜索 ↗';
  if (u && (force || $('map').src !== u)) $('map').src = u;
  $('legs').innerHTML = (r.ids?.length ? '<button data-leg="all" class="'+(overview?'on':'')+'">全程</button>' : '') + (r.legs || [])
    .map(
      (l, i) =>
        '<button data-leg="' +
        i +
        '" class="' +
        (route && i === leg ? 'on' : '') +
        '">' +
        (i + 1) +
        ' → ' +
        (i + 2) +
        '</button>',
    )
    .join('');
  document.querySelectorAll('.jump').forEach((b, i) => b.classList.toggle('active', route && i === leg));
  $('correct').innerHTML = overview ? r.ids.map((i,k)=>'<b>'+(k+1)+'</b> '+esc(pts[i][0])).join(' → ') :
    route && $('mode').value === 'walk'
      ? '<form class="line spread" id=fix><span>排程采用 ' +
        r.legs[leg].min +
        ' 分钟' +
        legDistance(r.legs[leg]) +
        ' · ' +
        esc(r.legs[leg].src) +
        '</span><button id=syncLeg type=button>只校准本段</button><div><input type=number min=1 max=720 required placeholder="分钟" aria-label="校准分钟数" id=actual> <button>按此重排</button></div></form>'
      : route
        ? '只对照交通方式，右侧仍按步行计时。'
        : web && keyword ? '请在自由加站中选择高德在线结果，点击站间按钮返回路线。' : '地图只展示搜索结果，点击站间按钮返回路线。';
  if ($('syncLeg')) {
    $('syncLeg').disabled = $('sync').disabled;
    $('syncLeg').onclick = () => synchronize(true);
  }
  if ($('fix'))
    $('fix').onsubmit = (e) => {
      e.preventDefault();
      routes[pair(at(leg), at(leg + 1))] = { min: +$('actual').value, src: '手动校准' };
      renderEdits();
    };
}
let matches = [];
function find() {
  const q = $('query').value.trim();
  matches = catalogMatches({
    walk,
    walks,
    pts,
    online,
    sites,
    q,
    category: $('category').value,
    origin: $('origin').value,
    hideClosed: $('hideClosed').checked,
  });
  let count = q || $('category').value || $('origin').value ? 40 : 4;
  $('found').textContent =
    matches.length +
    ' 处候选' +
    (matches.length > count ? '，先显示 ' + count + ' 处' : '') +
    (sites.length && walk.city === '上海' ? ' · 底库 ' + sites.length + ' 处' : '');
  $('results').innerHTML =
    matches
      .slice(0, count)
      .map(
        (p, i) =>
          '<div class="searchRow"><button data-add="' +
          i +
          '">＋ ' +
          esc(p[0]) +
          ' <small>' +
          esc(p[4].slice(0, 35)) +
          '</small></button><button data-fav="' + i + '" aria-label="收藏' + esc(p[0]) + '">' +
          (bookmarks.has(walk.city,p) ? '★' : '☆') + '</button></div>',
      )
      .join('') || '<small>没有更多匹配，可用高德查找或手动添加。</small>';
}
function addPoint(p,fromEditor=false) {
  if (!p) return;
  if (pts.length >= 8) return info('已选满 8 站', '请先移除一个候选点。');
  if (pts.some((x) => spot(x) === spot(p))) return info('该站已在候选中', '可直接调整停留时间。');
  const before = summaryOfPlan();
  let n = [...p];
  if (isClosedPoint(n)) n.closed = true;
  pts.push(n);
  $('query').value = '';
  online = [];
  if (!$('lookupPanel').hidden) $('addStop').click();
  if(fromEditor) renderEdits(); else render();
  reportChange(before);
}

function sheet() {
  let t = startMin(),
    r = result;
  let text = [
    walk.city + ' / ' + walk.name,
    ...(changeNote ? ['本次调整 · ' + changeNote] : []),
    ...(pts.some(p=>p.must) ? ['必去 · ' + pts.filter(p=>p.must).map(p=>p[0]).join('、')] : []),
    walk.tip,
    '出发 ' +
      $('start').value +
      '，预计 ' +
      clock(t + r.time) +
      ' 结束，共 ' +
      r.time +
      ' 分钟，剩余 ' +
      (+$('budget').value - r.time) +
      ' 分钟。',
    '',
  ];
  r.ids.forEach((i, k) => {
    let p = pts[i],
      l = r.legs[k];
    text.push(clock(t) + '  ' + p[0] + '  停留 ' + p[3] + ' 分钟', p[4]);
    t += p[3];
    if (l) {
      text.push(
        '↓ 步行 ' +
          l.min +
          ' 分钟' +
          legDistance(l) +
          '（' +
          l.src +
          '）' +
          (l.buffer ? '，集合 ' + l.buffer + ' 分钟' : ''),
      );
      t += l.min + l.buffer;
    }
  });
  text.push(
    '',
    '未纳入行程的候选站',
    pts
      .filter((p, i) => !r.ids.includes(i))
      .map((p) => p[0] + (p.closed ? '（暂停）' : '（超出预算）'))
      .join('、') || '无',
    '',
    '估算按直距 × ' +
      $('detour').value +
      ' 和 ' +
      $('speed').value +
      ' km/h 计算。不含返程、排队、用餐。请核实当日开馆、预约、天气和现场交通。',
  );
  return text.join('\n');
}
function download(s, name) {
  let a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([s], { type: 'text/plain;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
$('save').onclick = () => download(sheet(), walk.city + '-' + walk.name + '.txt');
$('review').onclick = () => {
  info('带队单', sheet());
  if (!result.error) {
    let copy = document.createElement('button');
    copy.textContent = '复制带队单';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(sheet());
        copy.textContent = '已复制';
      } catch {
        copy.textContent = '请使用导出行程';
      }
    };
    $('dc').append(copy);
  }
};
function summaryOfPlan() {
  return {names:(result.ids||[]).map(i=>pts[i][0]), minutes:result.time};
}
function reportChange(before) {
  if (before.minutes == null || result.error) return;
  const after = summaryOfPlan();
  const removed = before.names.filter(n=>!after.names.includes(n));
  const added = after.names.filter(n=>!before.names.includes(n));
  const diff = after.minutes-before.minutes;
  changeNote = [
    added.length ? '加入 '+added.join('、') : '',
    removed.length ? '不再安排 '+removed.join('、') : '',
    diff ? (diff>0?'多用 ':'节省 ')+Math.abs(diff)+' 分钟' : '总时长不变'
  ].filter(Boolean).join(' · ');
  $('changeLine').textContent = changeNote;
}
function previewVisit(p) {
  if (isClosedPoint(p)) return '有停开提示，建议先收藏。';
  const next=plan([...pts,p],+$('budget').value,+$('speed').value,{...historical,...routes},
    {buffer:+$('buffer').value,detour:+$('detour').value});
  if (!next.ids?.includes(pts.length)) return '当前安排放不下，建议先收藏。';
  const dropped=(result.ids||[]).filter(i=>!next.ids.includes(i)).map(i=>pts[i][0]);
  if(dropped.length) return '预计替换 '+dropped.join('、')+'，可先收藏。';
  const delta=next.time-(result.time||0);
  return '预计'+(delta>=0?'多用 ':'节省 ')+Math.abs(delta)+' 分钟，余 '+next.remaining+' 分钟。';
}
function togglePlace(p) {
  const msg=bookmarks.toggle(walk.city,p);
  updateStars();
  $('changeLine').textContent=msg;
  return msg;
}
function updateStars() {
  $('myFav').textContent = '☆ 我的收藏 ' + bookmarks.list(walk.city).length;
  for (const el of document.querySelectorAll('[data-op="star"]')) {
    const picked = bookmarks.has(walk.city,pts[el.dataset.i]);
    el.textContent = picked ? '★ 已藏' : '☆ 收藏';
    el.classList.toggle('on',picked);
  }
  for (const el of document.querySelectorAll('[data-fav]')) {
    const point=matches[el.dataset.fav];
    const picked=bookmarks.has(walk.city,point);
    el.textContent=picked?'★':'☆';
    el.setAttribute('aria-label',(picked?'取消收藏':'收藏')+point[0]);
  }
}
// Geometry previews leave the planned order, dwell times and budget intact.
// Only the explicit calibration action below changes the time model.
const geometryCache=new Map();
async function loadRoads(current,say,force=false,progress) {
  const planAtStart=result;
  const valid=()=>current() && result===planAtStart;
  const legs=planAtStart.legs || [];
  let failed='';
  for(let i=0;i<legs.length && valid();i++) {
    const step=legs[i];
    if(step.path?.length>1 && !force) continue;
    const a=at(i), b=at(i+1), key=pair(a,b);
    say('正在连接第 '+(i+1)+' → '+(i+2)+' 站 · 共 '+legs.length+' 段');
    try {
      if(force || !geometryCache.has(key)) {
        if(geometryCache.size>=32) geometryCache.delete(geometryCache.keys().next().value);
        const pending=api('walk',{from:spot(a),to:spot(b)}).then(data=>{
          if(!data.path?.length) throw Error('无道路折线');
          return data.path;
        });
        geometryCache.set(key,pending);
        pending.catch(()=>{if(geometryCache.get(key)===pending) geometryCache.delete(key);});
      }
      const path=await geometryCache.get(key);
      if(valid()) {step.path=path;progress?.();}
    } catch(e) {
      failed=e.name==='WalkServiceError'?e.message:'部分路段暂不可用';
      if(/限额|额度|频率|配额|上限/.test(failed)) break;
    }
  }
  if(valid() && !keyword && !detail) showMap();
  return roadLegend(legs)+(failed?' · '+failed:'');
}
// While the map is open do not queue another background for the covered preview.
$('atlas').addEventListener?.('close',()=>{if(!onHome && !detail && !keyword) showMap();});
const isBlankHome=()=>onHome && !started.has(routeType(walk));
const emptyStations=[];
function readPlaces(inline) {
  const blank=isBlankHome() && inline;
  const state={walk,walks,sites,online,matches,web};
  if(blank) return {...state,blank:true,pts:emptyStations,ids:[],legs:[],minutes:0,
    preview:p=>isClosedPoint(p)?'有停开提示，建议先收藏。':'预计停留 '+p[3]+' 分钟'};
  return {...state,pts,ids:result.ids||[],legs:result.legs||[],minutes:result.time,
    transfer:result.transfer,remaining:result.remaining,error:result.error,preview:previewVisit};
}
function explore(mode,inline=false,showRoute=false) {
  if(!inline) leaveBoard();
  return refreshAtlas=openPlaces({
    inline, showRoute, editTrip:()=>setEditing(true),
    exitLeg:()=>{
      if(!editing || (!detail && !keyword)) return;
      detail=false;
      keyword='';
      showMap();
    },
    loadRoads, checkService,
    startFresh:()=>{
      const previous={pts,routes,online};
      pts=[]; routes={};
      render();
      return ()=>{
        ({pts,routes,online}=previous);
        render();
      };
    },
    $, bookmarks, toggle:togglePlace,
    choose:p=>{
      if(inline && isBlankHome()) {
        if(!walk.manual) beginManual();
        started.add(routeType(walk));
        $('resume').hidden=$('storeTrip').hidden=$('save').hidden=false;
        $('startMap').textContent=routeType(walk)==='red'?'上海红色地标全览':'地图加站';
      }
      addPoint(p);
    },
    first:i=>{
      if(!pts[i] || pts[i].closed) return;
      const before=summaryOfPlan();
      pts.unshift(...pts.splice(i,1));
      render();
      reportChange(before);
    },
    remove:i=>{ const before=summaryOfPlan();pts.splice(i,1);render();reportChange(before); },
    read:()=>readPlaces(inline)
  },mode);
}
$('overview').onclick=()=>{
  if(editing) {
    $('backToTrip').click();
    $('useFilters').click();
  } else explore('filtered');
};
$('emptyRoute').onclick=$('explore').onclick=()=>explore('all');
$('routePreview').onclick=()=>explore('trip');
function beginManual() {
  const custom={...walk, name:'我的'+(routeType(walk)==='red'?'研学':'漫步')+'路线',
    tip:'在地图上选站，或用「加站」查找地点。第一个地点是起点。', generated:true,manual:true,
    start:'09:00',budget:Number($('mapBudget').value)||120,buffer:routeType(walk)==='red'?5:0,must:[]};
  walk=custom;
  pts=[]; routes={}; online=[]; keyword='';
  $('location').textContent=walk.city+' / '+kindName(walk)+' / 自选站点';
  $('title').textContent=walk.name;
  $('tip').textContent=walk.tip;
  $('budget').value=String(walk.budget);
  $('start').value='09:00';
  $('buffer').value=walk.buffer;
  $('feedback').textContent='';
  $('reset').hidden=true;
  render();
  return custom;
}
$('startMap').onclick=()=>{
  if ($('generate').disabled) return;
  if(!homeBoard) returnHome();
  setEditing(false);
  if(isBlankHome() && !walk.manual) beginManual();
  $('fit').click();
  if(innerWidth>960) $('homeList').click();
};
$('myFav').onclick=()=>explore('saved');
$('whole').onclick=()=>homeBoard?$('fitChosen').click():explore('trip');
attachPoster({$,base,project,fit,markersURL,walkURL,loadRoads,
  read:()=>({walk,points:result.ids.map(i=>pts[i]),legs:result.legs,start:$('start').value,
    end:clock(startMin()+result.time),total:result.time,buffer:+$('buffer').value,speed:+$('speed').value,web})
});
$('homeShare').onclick=$('atlasShareFoot').onclick=$('atlasShare').onclick=$('poster').onclick;
$('about').onclick = () => {
  info(
    '数据说明与扩展',
    '主题推荐使用本地字词检索。联网探索会把提取的地名和周边兴趣词提交给高德。步速采用小样本朴素贝叶斯分类，时长按规则提取。请核对识别结果。\n\n第一处可用站为起点。同一坐标只排一站。先满足必去，再尽量多走几站，站数相同时优先缩短步行时间。暂停会自动重排。方向相反的路段需独立校准。\n\n' +
      (sites.length
        ? '本机已载入 ' +
          sites.length +
          ' 处上海研学点位，名录位置待核实。高德历史步行段查询日期为 ' +
          snapshot.routeDate +
          '。'
        : '本版含公开主题，完整研学底库需在本机另行导入。') +
      '花期、开放与客流不会自动更新。地图和搜索由高德在线提供，所选站点与搜索词会发送给高德。\n\n导入 JSON 可新增城市或主题，仅本次打开有效。顶部切换街区和红途会保留本次行程。改选同栏目其他路线会重置本次选择，可用“我的存档”保留可编辑版本，导出行程可保留文字版。\n\n',
  );
  if (
    typeof walk.source === 'string' &&
    /^https:\/\/(www\.shanghai\.gov\.cn|www\.shhk\.gov\.cn|www\.shyp\.gov\.cn|english\.shanghai\.gov\.cn|wgly\.hangzhou\.gov\.cn)\//.test(
      walk.source,
    )
  )
    link('当前主题参考资料', walk.source);
  link('高德嵌入路线说明', 'https://lbs.amap.com/api/uri-api/guide/embedded-map/embedded-route');
  let b = document.createElement('button');
  b.textContent = '下载主题模板';
  b.onclick = () =>
    download(
      JSON.stringify({ ...walk, name: walk.name.slice(0, 28) + ' 新主题' }, null, 2),
      '主题模板.json',
    );
  $('dc').append(b);
};
const refreshExplorer=attachExplorer({$,walks,loadWalk,api,apiFailure,render:()=>presentWalk(true),esc,
  routeListLimit, isHome:()=>onHome,
  read:()=>({walk,pts,ids:result?.ids||[],historical,sites,seq,web})});
$('city').onchange = () => {
  const city = $('city').value;
  $('words').value='';
  const next=initialWalk(walks, city, routeType(walk)) || initialWalk(walks,city,'walk') || walks.find(w => w.city === city);
  if (started.has(routeType(next)) && !confirm('换城市会替换该主题的行程，建议先用“我的存档”保存。继续吗？')) {
    $('city').value=walk.city;
    return;
  }
  started.delete(routeType(next));
  loadWalk(next,{home:true});
};
$('demoTeam').onclick = () => {
  const source = walks.find(w=>w.name==='虹口 · 红色书途');
  const points = ['内山书店旧址','鲁迅墓','鲁迅故居','李白烈士故居'].map(name=>{
    const p=source.points.find(x=>x[0]===name);
    return [...p.slice(0,3),30,p[4]];
  });
  loadWalk({...source, name:'虹口 · 两小时带队示例', start:'09:00', budget:120,
    buffer:5, points, must:[1], tip:'每站 30 分钟，每次集合 5 分钟。出发前请核实开放和步行时间。'},
    {response:'点「编辑行程」，展开鲁迅故居的停留设置并暂停该站，再查看带队单。'});
};
$('reset').onclick = () => loadWalk(walk);
$('query').oninput = () => {
  online = [];
  find();
};
$('mode').onchange = () => showMap();
$('refresh').onclick = () => showMap(true);
['start', 'budget', 'speed', 'buffer', 'detour'].forEach(
  (id) =>
    ($(id).onchange = (event) => {
      const before=summaryOfPlan();
      if (!$(id).value || !$(id).checkValidity())
        $(id).value = walk[id] ?? (id === 'buffer' ? 0 : '4.5');
      if(event?.fromMap) render(); else renderEdits();
      if (id !== 'start') reportChange(before);
    }),
);
document.addEventListener('change', (e) => {
  let i = e.target.dataset.min;
  if (i != null) {
    const before=summaryOfPlan();
    if (e.target.value && e.target.checkValidity()) pts[i][3] = +e.target.value;
    renderEdits();
    reportChange(before);
  }
});
document.addEventListener('click', (e) => {
  let b = e.target.closest('button');
  if (!e.target.closest('#toolsMenu')) $('toolsMenu').open=false;
  if (!b) return;
  let { w, op, i, leg: k, add } = b.dataset;
  if (b.dataset.kind) {
    switchCollection(b.dataset.kind);
    return;
  }
  if (w != null) {
    $('words').value='';
    return loadWalk(walks[w]);
  }
  if (add != null) return addPoint(matches[add],true);
  if (k != null) {
    keyword = '';
    detail=k!=='all';
    if(detail) leg = +k;
    showMap();
    if(editing && innerWidth<=960) $('viewMap').click();
    else if (!editing && innerWidth <= 1050) $('mapTitle').scrollIntoView?.({ block: 'start' });
    return;
  }
  if (b.dataset.fav != null) return togglePlace(matches[b.dataset.fav]);
  if (!op) return;
  if (op === 'star') {togglePlace(pts[i]); if(editing) homeBoard?.(); return;}
  const before = summaryOfPlan();
  if (op === 'del') pts.splice(+i, 1);
  else if (op === 'first') {
    if (pts[i].closed) return info('此站已暂停', '请先恢复该站。');
    pts.unshift(...pts.splice(+i, 1));
  } else pts[i][op] = !pts[i][op];
  renderEdits();
  reportChange(before);
});
$('add').onsubmit = (e) => {
  e.preventDefault();
  let coords = $('coord').value.trim().split(/[,，]/).map(Number),
    name = $('pname').value.trim();
  if (
    !name ||
    coords.length !== 2 ||
    !(coords[0] > 73 && coords[0] < 136 && coords[1] > 3 && coords[1] < 54) ||
    metres(walk.points[0], ['', ...coords]) > 100000
  )
    return info(
      '请核对坐标',
      '使用主题附近 100 公里内的高德坐标，经度在前、纬度在后。跨城请导入新主题。',
    );
  addPoint([name, ...coords, 20, '手动添加 · 请核实位置与开放时间'],true);
  $('add').reset();
};
$('import').onclick = () => $('file').click();
$('file').onchange = async () => {
  try {
    let f = $('file').files[0];
    if (!f || f.size > 100000) throw Error();
    let w = JSON.parse(await f.text());
    if (!valid(w)) throw Error();
    if (walks.some((r) => r.city === w.city && r.name === w.name))
      return info('主题重名', '请修改 JSON 中的 name 再导入。');
    walks.push(w);
    loadWalk(w, { response: '导入成功。本次有效，请保管好原 JSON 文件。' });
  } catch {
    info('未能导入', '请按数据说明里的模板填写 2 至 8 个不同地点，检查坐标、出发时间与停留分钟数。');
  } finally {
    $('file').value = '';
  }
};
async function api(path, params) {
  let res = await fetch('/api/' + path + '?' + new URLSearchParams(params), {
    signal: AbortSignal.timeout(12000),
    headers: { 'X-Walk-App': '1' },
  });
  let data = await res.json();
  if (!res.ok) throw Object.assign(Error(data.error || '请求失败'), { name: 'WalkServiceError' });
  return data;
}
$('lookup').onsubmit = async (e) => {
  e.preventDefault();
  let q = $('query').value.trim();
  if (!q) return;
  keyword = q;
  showMap();
  if(editing && innerWidth<=960) $('viewMap').click();
  else if (!editing && !web && innerWidth <= 1050) $('mapTitle').scrollIntoView?.();
  if (!web) return;
  let id = seq;
  try {
    let data = await api('search', { city: walk.city, q });
    if (id === seq && q === $('query').value.trim()) {
      online = data;
      find();
      if (!data.length) $('found').textContent = '高德未找到该地点。' + $('found').textContent;
    }
  } catch (e) {
    if (id !== seq) return;
    $('status').textContent = '未取得地点列表。' + apiFailure(e);
    $('found').textContent = $('status').textContent;
  }
};
function apiFailure(e) {
  if (e.name === 'TimeoutError') return '请求超时，请稍后重试。';
  if (e.name === 'WalkServiceError') return e.message;
  return '请核对网络连接和本机服务。';
}
$('sync').onclick = () => synchronize(false);
async function synchronize(single) {
  if (!web)
    return info(
      '自动校准需要 Web 服务 Key',
      '免 Key 版可直接看高德路线，在地图下填入步行分钟数再重排。\n\n自动校准请用 Node.js 启动 server/index.mjs 并在本机设置 AMAP_WEB_KEY。每次仅查询当前入选的步行路段，最多 7 次，可能消耗接口配额。操作步骤见 README。',
    );
  let id = seq,
    links = single ? [[at(leg), at(leg + 1)]] : result.legs.map((_, i) => [at(i), at(i + 1)]),
    updates = {};
  $('sync').disabled = true;
  if ($('syncLeg')) $('syncLeg').disabled = true;
  try {
    for (let [a, b] of links) {
      if (Object.keys(updates).length) await new Promise((ok) => setTimeout(ok, 650));
      if (seq !== id) return;
      $('status').textContent = '高德正在查询 ' + a[0] + ' → ' + b[0];
      let data = await api('walk', { from: spot(a), to: spot(b) });
      updates[pair(a, b)] = { ...data, src: '高德 ' + new Date().toTimeString().slice(0, 5) };
    }
    if (seq !== id) return;
    const before=summaryOfPlan();
    Object.assign(routes, updates);
    renderEdits();
    reportChange(before);
    $('status').textContent = '已校准 ' + links.length + ' 段并重排。点“全程路线”看道路，请核对新出现的估算段。';
  } catch (e) {
    if (seq === id) {
      $('sync').disabled = false;
      if ($('syncLeg')) $('syncLeg').disabled = false;
      $('status').textContent = '未完整取得路线，已保留原行程。' + apiFailure(e);
    }
  }
}
$('clear').onclick = () => {
  pts = [];
  routes = {};
  renderEdits();
  $('feedback').textContent = '已清空选点。搜索新地点，或点恢复主题。';
};
$('equalize').onclick = () => {
  let input = $('stay');
  if (!input.value || !input.checkValidity())
    return info('请填写停留分钟', '统一停留可填写 1 至 240 分钟。');
  for (let p of pts) p[3] = +input.value;
  renderEdits();
};
for (const id of ['category', 'origin', 'hideClosed']) $(id).onchange = find;
attachDrafts({
  $,
  current: () => makeDraft(walk, pts, Object.fromEntries(
    ['start', 'speed', 'budget', 'detour', 'buffer'].map(id => [id, $(id).value])
  )),
  restore: d => {
    let theme = walks.find(w => w.name === d.theme.name && w.city === d.theme.city);
    if (d.theme.generated) theme=d.theme;
    else if (!theme) walks.push(theme = d.theme);
    loadWalk(theme, {...d,draft:d,response:'已恢复行程，联网和手动校准需重新核实。'});
  },
});
loadWalk(initialWalk(walks, '上海', requested === 'red' ? 'red' : 'walk') || walks[0],{home:true});
if (requested && location.protocol !== 'file:' && typeof history !== 'undefined') {
  const url = new URL(location.href);
  if(url.searchParams.get('view')!=='atlas') url.searchParams.delete('kind');
  history.replaceState(history.state,'',url);
}
const libraryReady=loadLibrary().then((data) => {
  if (!data) return;
  ({ sites, historical, snapshot } = data);
  $('category').innerHTML =
    '<option value="">全部类别</option>' +
    [...new Set(sites.map((s) => s.type))].map((kind) => '<option>' + esc(kind) + '</option>').join('');
  $('category').parentElement.hidden = walk.city !== '上海' || !sites.length;
  render();
  refreshAtlas?.();
});
async function checkService() {
  if(location.protocol==='file:') return;
  try {
    web=!!(await api('status',{})).enabled;
    if(web) {
      $('status').textContent='高德已连接。地图选点会查询步行道路，点“联网校准步行”可更新用时并重排。';
      if(!detail && !keyword) showMap();
    }
  } catch {
    $('status').textContent='暂时无法连接地图服务，可在地图选点中重试。';
  }
}
checkService().then(()=>{ if(web) refreshAtlas?.(); });

// A shareable entry into the local directory, with no station preselected.
if(directAtlas) {
  libraryReady.then(()=>{if(onHome && routeType(walk)==='red') $('startMap').click();});
}
