import { spot, metres } from '../core/engine.js';
import { isClosedPoint, catalogMatches } from './catalog.js';
import { project, unproject, fit, tripView, mapBackground, makeSvg, stationPins, paintRoads, roadLegend, walkURL } from './mapkit.js';

export const placeId = p => JSON.stringify(p.slice(0,3));
export function createBookmarks(storage = () => localStorage) {
  const key = 'four-seasons-walk:bookmarks:v1';
  let saved = [];
  let memory = false;
  try {
    const raw = JSON.parse(storage().getItem(key) || '[]');
    if (!Array.isArray(raw)) throw Error();
    saved = raw.filter(({city,p}) => typeof city==='string' && Array.isArray(p) &&
      typeof p[0] === 'string' && typeof p[4] === 'string' && p[1] > 73 && p[1] < 136 &&
      p[2] > 3 && p[2] < 54 && Number.isFinite(p[1]) && Number.isFinite(p[2]) &&
      Number.isInteger(p[3]) && p[3] > 0 && p[3] <= 240);
  } catch { memory = true; }
  const list = city => saved.filter(x => x.city === city).map(x => x.p);
  const index = (city,p) => saved.findIndex(x => x.city === city && placeId(x.p) === placeId(p));
  return {
    has: (city,p) => index(city,p) >= 0,
    list,
    toggle(city,p) {
      const i = index(city,p);
      if (i<0) saved.unshift({city,p:p.slice(0,5)});
      else saved.splice(i,1);
      if (!memory) try { storage().setItem(key,JSON.stringify(saved)); } catch { memory = true; }
      return (i<0 ? '已收藏，下次可从本城收藏加入。' : '已取消收藏。') +
        (memory ? '浏览器存储不可用，仅本次打开有效。' : '');
    }
  };
}

export function locationsFor(state, mode, bookmarks) {
  const {walk,walks,sites,pts,ids,online} = state;
  if (mode==='trip') return ids.map(i=>pts[i]);
  const fav = bookmarks.list(walk.city);
  if (mode==='saved') return fav;
  if (mode==='filtered') return state.matches;
  const items = catalogMatches({
    walk,walks:walks.filter(w=> (w.kind || 'walk') === (walk.kind || 'walk')),
    sites:walk.kind==='red' ? sites : [], online, pts:[], q:'',hideClosed:false
  });
  // Keep separate venues sharing a building, but deduplicate identical records.
  const keyed = new Map();
  for (const p of [...items,...pts]) {
    const key = placeId(p);
    if (!keyed.has(key)) keyed.set(key,p);
  }
  return [...keyed.values()];
}

export function straightDistance(m) {
  return m<1000?m+' 米':(m/1000).toFixed(1)+' 公里';
}

// GCJ-02, Shanghai People's Square POI (not the metro station).
export const peoplesSquare=Object.freeze(['上海人民广场',121.475213,31.228827]);
let chosenReference=peoplesSquare;

function renderRail($,state,selectPoint,removePoint,makeFirst) {
  const {ids,pts,legs,minutes,remaining,transfer,error}=state;
  const root=$('railStops');
  root.replaceChildren();
  const item=(parent,tag,text,cls='')=>{
    const node=document.createElement(tag);
    node.className=cls;
    node.textContent=text;
    parent.append(node);
    return node;
  };
  $('railCount').textContent='已选 '+pts.length+' / 8';
  $('railView').disabled=!ids.length;
  $('railDetails').disabled=!pts.length;
  const stats=$('railStats');
  stats.replaceChildren();
  if(!pts.length) {
    stats.hidden=true;
    const empty=item(root,'div','','railEmpty');
    item(empty,'div','① ┄┄ ② ┄┄ ③','railSample');
    item(empty,'b','从一个想去的地方开始');
    item(empty,'p','在地标列表或地图上点「加入行程」，这里会按顺序显示每一站。');
    item(empty,'small','只想留到下次？点「收藏」即可。');
    return;
  }
  stats.hidden=false;
  if(ids.length) {
    item(stats,'b',ids.length+' 站 · '+minutes+' 分钟');
    item(stats,'small','步行 '+transfer+' 分钟　剩余 '+remaining+' 分钟');
  } else item(stats,'small',error||'调整可用时间或站点后再试');
  const order=[...ids,...pts.map((_,i)=>i).filter(i=>!ids.includes(i))];
  for(const [n,i] of order.entries()) {
    const p=pts[i],active=n<ids.length;
    if(n===ids.length) item(root,'h3','暂未排入','railSkip');
    const row=item(root,'div','','railStation');
    item(row,'span',active?String(n+1):'–','railNo');
    const content=item(row,'div','');
    const name=item(content,'button',p[0],'railName');
    name.onclick=()=>selectPoint(p);
    item(content,'small',p.closed?'已暂停':(active&&n===0?'起点 · ':'')+'停留 '+p[3]+' 分钟'+(p.must?' · 必去':''));
    if(i>0 && !p.closed) {
      const start=item(content,'button','设为起点','railFirst');
      start.onclick=()=>makeFirst(i);
    }
    const del=item(row,'button','×','railRemove');
    del.setAttribute('aria-label','从路线移除'+p[0]);
    del.onclick=()=>removePoint(i);
    if(active && legs[n]) {
      const leg=legs[n];
      item(root,'div','步行 '+leg.min+' 分钟 · '+(leg.distanceEstimated?'估算 ':'')+straightDistance(leg.d),'railWalk');
    }
  }
}

export function openPlaces({$,read,bookmarks,choose,toggle,remove,first, loadRoads, checkService, startFresh, inline=false, showRoute=false, editTrip, exitLeg}, startMode) {
  const modal=$('atlas'), svg=$('plot'), search=$('atlasSearch'), list=$('atlasList');
  const compact = innerWidth <= 800;
  const shanghai=read().walk.city==='上海';
  const red=read().walk.kind==='red' && shanghai;
  const threePane=inline || red;
  const configurable=threePane && shanghai;
  let cityCenter=inline && shanghai && !read().pts.length;
  let disposed=false, pendingMap=false;
  const phoneHome=()=>inline && innerWidth<=960;
  const mapHidden=()=>phoneHome() && !$('mapFrame').clientWidth;
  const bringUpMap=()=>{
    tab('viewMap');
    if(pendingMap) {
      pendingMap=false;
      measure();
      if(following) refit();
      else {view={...view,w:width,h:height};refresh();}
      requestRoads();
    }
  };
  modal.classList.toggle('homeBoard',inline);
  modal.classList.toggle('threePane',threePane);
  modal.classList.toggle('shanghai',shanghai);
  $('homeCenter').hidden=!inline || !shanghai;
  $('viewHome').hidden=!inline;
  modal.classList.toggle('redAtlas',red);
  const filter=$('atlasType'), distanceFrom=$('distanceFrom');
  let settingRef=false;
  const tab=name=>{
    for(const id of ['viewHome','viewMap','viewList','viewPlan']) {
      modal.classList.toggle(id,id===name);
      $(id).setAttribute('aria-pressed',String(id===name));
    }
    for(const id of ['homeList','homeIdeas']) {
      const active=id==='homeList'?name==='viewList':name!=='viewList';
      $(id).classList.toggle('on',active);
      $(id).setAttribute('aria-pressed',String(active));
    }
  };
  $('viewHome').onclick=$('homeIdeas').onclick=()=>{stopPicking();tab('viewHome');};
  tab('viewMap');
  $('viewMap').onclick=bringUpMap;
  $('viewList').onclick=$('homeList').onclick=()=>{
    stopPicking();
    tab('viewList');
    exitLeg?.();
    if(inline && mode==='trip') {
      mode='all';
      search.value=filter.value='';
      focus=null;
      limit=40;
      following=false;
      $('atlasTip').textContent='按距离找地点，点击名称在地图上查看。';
      refresh();
    }
  };
  $('viewPlan').onclick=()=>{stopPicking();tab('viewPlan');};
  $(threePane?'railControls':'budgetSlot').append($('budgetControl'));
  $('refTools').hidden=true;
  $('pinPrompt').hidden=true;
  distanceFrom.setAttribute('aria-expanded','false');
  function stopPicking() {
    settingRef=false;
    $('pinPrompt').hidden=true;
    modal.classList.toggle('settingRef',false);
  }
  function setReference(p) {
    chosenReference=p.slice(0,3);
    stopPicking();
    focus=null;
    $('refTools').hidden=true;
    distanceFrom.setAttribute('aria-expanded','false');
    $('atlasTip').textContent='距离从「'+p[0]+'」计算，行程起点不变。';
    list.scrollTop=0;
    refresh();
  }
  $('cancelRef').onclick=stopPicking;
  $('resetRef').onclick=$('defaultRef').onclick=()=>setReference(peoplesSquare);
  $('pickRef').onclick=()=>{
    settingRef=true;
    $('refTools').hidden=true;
    distanceFrom.setAttribute('aria-expanded','false');
    $('pinPrompt').hidden=false;
    focus=null;
    $('mapPick').hidden=true;
    modal.classList.toggle('settingRef',true);
    bringUpMap();
  };
  distanceFrom.onclick=()=>{
    $('refTools').hidden=!$('refTools').hidden;
    distanceFrom.setAttribute('aria-expanded',String(!$('refTools').hidden));
  };
  stopPicking();
  if(inline) modal.open=true;
  else modal.showModal();
  const viewport=$('mapFrame');
  let width=compact?480:800,height=compact?340:560;
  function measure() {
    const w=viewport.clientWidth,h=viewport.clientHeight;
    if(threePane && w && h) {
      const scale=Math.min(1024/Math.max(w,h),compact?1.4:1.25);
      width=Math.min(1024,Math.max(260,2*Math.round(w*scale/2)));
      height=Math.min(1024,Math.max(260,2*Math.round(h*scale/2)));
    }
    svg.setAttribute('viewBox','0 0 '+width+' '+height);
    $('pinClip').setAttribute('width',width);
    $('pinClip').setAttribute('height',height-32);
  }
  measure();
  filter.value='';
  let sourceSites, cityPoints,sourcePoints,sourceOnline;
  const typeOf=new Map();
  function directory(state) {
    if(cityPoints && sourceSites===state.sites && sourcePoints===state.pts &&
       sourceOnline===state.online) return cityPoints;
    if(sourceSites!==state.sites) {
      typeOf.clear();
      const categories=new Set();
      for(const site of state.sites) {
        typeOf.set(placeId([site.name,site.lng,site.lat]),site.type);
        categories.add(site.type);
      }
      filter.innerHTML='<option value="">全部类别</option>';
      for(const category of categories) {
        const option=document.createElement('option');
        option.value=option.textContent=category;
        filter.append(option);
      }
    }
    sourceSites=state.sites; sourcePoints=state.pts; sourceOnline=state.online;
    cityPoints=locationsFor(state,'all',bookmarks);
    return cityPoints;
  }
  let nearby=[];
  let mode=startMode, view, focus, limit=40, gen=0, timer, image, lastKey='', positions=[];
  const coord=p=>p.slice(1,3);
  const centerOf=p=>project(coord(p),view);
  const node=(tag,attrs,parent=svg)=>makeSvg(tag,attrs,parent);
  let forceBase=false, following=true, roadId=0, undo;
  function button(label,fn) {
    const el=document.createElement('button');
    el.textContent=label;
    el.onclick=fn;
    return el;
  }
  function data() {
    const needle=search.value.trim().toLowerCase();
    const state=read();
    let all=mode==='all'?directory(state):locationsFor(state,mode,bookmarks);
    if(red && mode==='all' && filter.value) all=all.filter(p=>typeOf.get(placeId(p))===filter.value);
    return needle ? all.filter(p=>p[0].toLowerCase().includes(needle)) : all;
  }
  // Keep the previous image in its own geographic bounds while the next
  // static map is pending. Never stretch it to the new viewport.
  svg.replaceChildren();
  const ground=node('g',{}),layer=node('g',{'clip-path':'url(#pinArea)'});
  let imageView,terrain,down;
  let retainedView,offsetX=0,offsetY=0;
  function paintGround() {
    if(!imageView) return;
    const ratio=2**(view.zoom-imageView.zoom);
    const [cx,cy]=project(imageView.center,view);
    const w=imageView.w*ratio,h=imageView.h*ratio;
    const x=cx-w/2,y=cy-h/2;
    if(ratio<0.25 || ratio>4 || x>=width || y>=height || x+w<=0 || y+h<=0) {
      ground.replaceChildren();
      terrain=null;
      return;
    }
    if(!terrain) terrain=node('image',{},ground);
    for(const [key,value] of Object.entries({x,y,width:w,height:h})) terrain.setAttribute(key,value);
    if(terrain.getAttribute?.('href')!==image) terrain.setAttribute('href',image);
  }
  function mapImage() {
    if(mapHidden()) {pendingMap=true;return;}
    pendingMap=false;
    const k=JSON.stringify([view,read().web]);
    if (lastKey===k) return;
    const delay=lastKey ? 155 : 0;
    lastKey=k;
    const id=++gen;
    if(timer) clearTimeout(timer);
    const requested={...view,center:view.center.map(v=>+v.toFixed(6))};
    paintGround();
    const offline=location.protocol==='file:';
    $('localMap').hidden=!offline;
    $('atlasRetry').hidden=offline;
    $('basemapState').textContent=read().web?'正在加载高德底图…':
      offline?'离线文件 · 坐标示意':'坐标示意 · 请检查高德服务配置或重试';
    if (!read().web) {
      ground.replaceChildren();
      terrain=image=imageView=null;
      return;
    }
    const fetchBackground=async()=>{
      if (id!==gen || !modal.open) return;
      try {
        const pending=mapBackground(requested,forceBase);
        forceBase=false;
        const dataUrl=await pending;
        if(id!==gen || !modal.open) return;
        image=dataUrl;
        imageView=requested;
        paintGround();
        $('basemapState').textContent='高德底图 · 点位由本应用标注';
      } catch(e) {
        if(id===gen) $('basemapState').textContent=(terrain?'沿用上次底图 · ':'坐标示意 · ')+e.message;
      }
    };
    if(delay) timer=setTimeout(fetchBackground,delay);
    else fetchBackground();
  }
  function drawMap() {
    layer.replaceChildren();
    offsetX=offsetY=0;
    translate(down?.dx||0,down?.dy||0);
    const {pts,ids,legs,walk}=read();
    const stops=ids.map(i=>pts[i]);
    const inBounds=([x,y])=>x>0&&x<width&&y>0&&y<height-34;
    const visible=data();
    const showRoute=(mode==='trip'||mode==='all')&&!search.value && !(mode==='all' && filter.value);
    const active=new Set(stops.map(placeId));
    const starred=new Set(bookmarks.list(walk.city).map(placeId));
    if(showRoute) paintRoads(layer,view,stops,legs);
    positions=[];
    function pin(group,x,y,label,cls,r) {
      const g=node('g',{transform:'translate('+x+','+y+')',class:'pinTarget '+cls},layer);
      node('title',{},g).textContent=group[0][0];
      node('circle',{r},g);
      if(label) node('text',{x:0,y:5},g).textContent=label;
      g.setAttribute('data-pin',positions.length);
      positions.push({x,y,group,r});
    }
    const picked=focus;
    // Every available place gets its own marker. The list is paginated independently.
    const dense=visible.length>100 && view.zoom<14;
    // At city scale keep the complete marker layer. Panning then updates
    // one transform and the clip rectangle without rebuilding the directory.
    retainedView=dense && view.zoom<=12 ? view : null;
    for(const p of mode==='trip'?[]:visible) {
      const [x,y]=centerOf(p);
      if(!retainedView && !inBounds([x,y])) continue;
      const id=placeId(p);
      if(showRoute && active.has(id)) continue;
      const saved=starred.has(id);
      pin([p],x,y,saved?'★':'',saved?'savedPin':isClosedPoint(p)?'closedPin':'landmarkPin',
        saved?11:dense?(view.zoom<=10?2.4:4):compact?9:7);
    }
    if(showRoute || mode==='trip') {
      const radius=dense?12:16;
      const marked=search.value?visible:stops;
      const offsets=stationPins(layer,view,marked.map(coord),radius);
      marked.forEach((p,i)=>{
        const [x,y]=offsets[i];
        if(retainedView || inBounds([x,y])) pin([p],x,y,String(stops.indexOf(p)+1),'chosen',radius);
      });
    }
    if(configurable && mode!=='trip') {
      const [x,y]=centerOf(chosenReference);
      if(retainedView || inBounds([x,y])) {
        const ref=node('g',{transform:'translate('+x+','+y+')',class:'originPin'},layer);
        node('circle',{r:17},ref);
        if(!stops.some(p=>spot(p)===spot(chosenReference))) node('circle',{r:4},ref);
        node('title',{},ref).textContent='距离参照 · '+chosenReference[0];
      }
    }
    if(picked) {
      const [cx,cy]=centerOf(picked);
      node('circle',{cx,cy,r:20,class:'anchor'},layer);
    }
    $('zoomLabel').textContent='缩放 '+view.zoom;
    $('zoomIn').disabled=view.zoom>=17;
    $('zoomOut').disabled=view.zoom<=1;
  }
  function selectPoint(p) {
    leaveCenter(); following=false;
    focus=p;
    nearby=[];
    view={...view,center:coord(p),zoom:Math.max(15,view.zoom)};
    stopPicking();
    if(!inline || phoneHome()) tab('viewMap');
    refresh();
  }
  function drawList() {
    const {walk,pts,ids,legs,preview}=read();
    const all=directory(read());
    const candidates=data().slice();
    const last=ids.length?pts[ids.at(-1)]:null;
    const reference=configurable?chosenReference:(focus || last || walk.points[0]);
    distanceFrom.textContent=reference[0];
    $('resetRef').hidden=!configurable || mode==='trip' || placeId(reference)===placeId(peoplesSquare);
    const distances=new Map(candidates.map(p=>{
      const i=mode==='trip'?ids.findIndex(j=>placeId(pts[j])===placeId(p)):-1;
      return [p,metres(i>0?pts[ids[i-1]]:i===0?p:reference,p)];
    }));
    if(mode!=='trip') {
      const key=focus && placeId(focus),location=focus && spot(focus);
      // Keep the tapped cluster accessible without changing distance values.
      const rank=new Map(nearby.map((id,i)=>[id,i-nearby.length]));
      const priority=new Map(candidates.map(p=>{
        if(!focus) return [p,distances.get(p)];
        const id=placeId(p);
        return [p,id===key?-Infinity:spot(p)===location?-nearby.length-1:rank.get(id)??distances.get(p)];
      }));
      candidates.sort((a,b)=>priority.get(a)-priority.get(b));
    }
    $('atlasFilters').hidden=!red || mode==='trip';
    modal.classList.toggle('tripMode',mode==='trip');
    if(mode==='trip') {
      $('refTools').hidden=true;
      distanceFrom.setAttribute('aria-expanded','false');
    }
    filter.hidden=mode!=='all' || !typeOf.size;
    $('distanceLabel').textContent=mode==='trip'?'按站序 · 距上一站直线距离':'直线距离 · 距'+reference[0];
    const unique=new Set(all.map(spot)).size;
    $('cityTotal').textContent=red?(read().sites.length?'本机名录与选点':'主题选点')+' · '+all.length+' 处 / '+unique+' 组坐标':'';
    $('cityTotal').hidden=!red;
    $('useFilters').hidden=threePane && mode!=='filtered';
    $('fitChosen').disabled=!ids.length;
    $('onlyFav').textContent='★ 我的收藏 '+bookmarks.list(walk.city).length;
    $('activeTrip').hidden=!inline || !pts.length;
    $('activeTrip').textContent=pts.length?walk.name+' · '+ids.length+' 站':'';
    $('atlasTitle').textContent=red?'上海 · 红色地标全览':walk.city+' · '+({all:'四季地标',saved:'我的收藏',trip:'全程路线',filtered:'筛选结果'})[mode];
    $('mapNew').textContent=undo?'还原原路线':'从零选点';
    $('mapNew').disabled=!undo&&!pts.length;
    $('alongRoute').disabled=!ids.length;
    $('atlasCount').textContent=candidates.length+' 处 · 已选 '+pts.length+'/8'+
      (threePane?'':' · 排入 '+ids.length+' 站'+(read().minutes?' · '+read().minutes+' 分钟':''));
    if(threePane) {
      $('atlasAmap').hidden=!ids.length;
      $('homeShare').disabled=!ids.length;
      $('viewPlan').textContent='我的路线 '+pts.length;
      const edit=(fn,i)=>{
        fn(i);
        cityPoints=null;
        if(mode==='trip' || mode==='filtered') refit(); else refresh();
        requestRoads();
      };
      renderRail($,read(),p=>{
        filter.value='';
        search.value='';
        mode='all';
        selectPoint(p);
      },i=>edit(remove,i),i=>edit(first,i));
    }
    const pick=$('mapPick');
    pick.replaceChildren();
    pick.hidden=true;
    list.replaceChildren();
    const fragment=document.createDocumentFragment();
    if(!candidates.length) list.textContent=search.value?'未找到匹配地点。':mode==='saved'?'本城尚无收藏。点地图上的地标，再点“收藏”。':mode==='trip'?'暂无可行路线，请调整时长或必去设置。':'没有可选地点。';
    for(const p of candidates.slice(0,limit)) {
      const i=pts.findIndex(x=>placeId(x)===placeId(p)), k=ids.indexOf(i);
      const saved=bookmarks.has(walk.city,p);
      const row=document.createElement('div');
      row.className='placeCard'+(focus&&placeId(p)===placeId(focus)?' focused':'');
      const heading=button((k>=0?(k+1)+' · ':'')+p[0],()=>selectPoint(p));
      heading.className='placeName';
      const note=document.createElement('small');
      note.textContent=p[4];
      if(i>=0 && k<0) note.textContent=(pts[i].closed?'已暂停':'候选，暂未排入')+' · '+note.textContent;
      const distance=document.createElement('span');
      distance.className='placeDistance';
      distance.textContent=mode==='trip'&&k===0?'起点':distances.get(p)===0?(placeId(reference)===placeId(p)?'参照点':'同址'):straightDistance(distances.get(p));
      heading.append(distance);
      if (i<0 && !pts.some(x=>spot(x)===spot(p)) && pts.length<8 && (mode==='saved'||placeId(focus||[])===placeId(p))) {
        const effect=document.createElement('small');
        effect.textContent=preview(p);
        effect.className='impact';
        row.append(heading,note,effect);
      } else row.append(heading,note);
      const actions=document.createElement('div');
      actions.className='line';
      const star=button(saved?'★ 已收藏':'☆ 收藏',()=>{
        const message=toggle(p);
        $('atlasTip').textContent=message;
        if(mode==='saved'&&saved) focus=null;
        refresh();
      });
      star.className=saved?'fav activeFav':'fav';
      star.setAttribute('aria-label',(saved?'取消收藏':'收藏')+p[0]);
      const duplicate=i<0&&pts.some(x=>spot(x)===spot(p));
      const add=button(i>=0?'移出行程':duplicate?'已有同址站':pts.length>=8?'已满 8 站':'＋ 加入行程',()=>{
        const fromFocus=focus && placeId(focus)===placeId(p);
        cityPoints=null;
        if(i>=0) remove(i); else choose(p);
        if(fromFocus && mode!=='trip') focus=null;
        const updated=read();
        const placed=updated.ids.some(j=>placeId(updated.pts[j])===placeId(p));
        $('atlasTip').textContent=i>=0?'已移出本次行程，收藏状态不变。':placed?'已加入并重排，点击“全程路线”查看。':isClosedPoint(p)?'该站有停开提示，已暂停。':'已加入候选，当前时间或必去条件未能排入。';
        if(mode==='trip'||mode==='filtered') refit(); else refresh();
        requestRoads();
      });
      add.className=i>=0?'':'primary';
      add.disabled=duplicate||(i<0&&pts.length>=8);
      add.setAttribute('aria-label',add.textContent+' '+p[0]);
      if(focus && placeId(focus)===placeId(p)) {
        const title=document.createElement('b');
        title.textContent=p[0];
        const quickAdd=button(add.textContent,add.onclick);
        quickAdd.className=add.className;
        quickAdd.disabled=add.disabled;
        const dismiss=button('×',()=>{focus=null;refresh();});
        dismiss.setAttribute('aria-label','关闭地点操作');
        pick.append(title,button(star.textContent,star.onclick),quickAdd);
        if(configurable && mode!=='trip') pick.append(button('设为参照',()=>setReference(p)));
        pick.append(dismiss);
        pick.hidden=false;
      }
      if(configurable && mode!=='trip') {
        const ref=button('设为参照',()=>setReference(p));
        ref.className='refAction';
        ref.setAttribute('aria-label','以'+p[0]+'为距离参照');
        actions.append(star,add,ref);
      } else actions.append(star,add);
      row.append(actions);
      if(mode==='trip'&&k>=0&&legs[k]) {
        const link=document.createElement('a');
        link.textContent='步行至下一站 · '+legs[k].min+' 分钟 ↗';
        link.href=walkURL(p,pts[ids[k+1]]);
        link.target='_blank';
        link.rel='noopener';
        row.append(link);
      }
      fragment.append(row);
    }
    if(candidates.length>limit) fragment.append(button('显示更多',()=>{limit+=40;drawList();}));
    list.append(fragment);
    if(focus) list.scrollTop=0;
  }
  function refresh() {
    mapImage(); drawMap(); drawList();
    $('homeCenter').classList.toggle('on',cityCenter);
    $('homeCenter').setAttribute('aria-pressed',String(cityCenter));
    for(const id of ['fit','fitChosen','onlyFav','useFilters']) {
      const active=({fit:'all',fitChosen:'trip',onlyFav:'saved',useFilters:'filtered'})[id]===mode && !(id==='fit' && cityCenter);
      $(id).classList.toggle('on',active);
      $(id).setAttribute('aria-pressed',String(active));
    }
  }
  function refit() {
    limit=40; focus=null;
    let coords=data().map(coord);
    following=true;
    if((mode==='trip'||mode==='all')&&!search.value&&!filter.value) coords.push(...read().legs.flatMap(l=>l.path||[]));
    if(!coords.length) coords=read().walk.points.map(coord);
    const {ids,pts,legs}=read();
    list.scrollTop=0;
    view=cityCenter
      ? {center:coord(peoplesSquare),zoom:width<620?11:12,w:width,h:height}
      : mode==='trip' && !search.value && ids.length
      ? tripView(ids.map(i=>pts[i]),legs,width,height)
      : fit(coords,width,height,58);
    refresh();
  }
  function setMode(next,center=false,initial=false) {
    exitLeg?.();
    cityCenter=center;
    stopPicking();
    tab(initial && phoneHome() && !showRoute?'viewHome':next==='saved'?'viewList':'viewMap');
    mode=next;
    filter.value='';
    search.value='';
    $('atlasTip').textContent=next==='trip'?'全程按站序连接。点“沿线选点”可加站或收藏。':next==='saved'?'收藏按城市保存在当前浏览器。切换栏目仍可用，收藏不会占用行程名额。':configurable?'点击地标查看详情，蓝色圆环是距离参照。':'点击地标查看详情或加入行程。';
    refit();
  }
  let frame;
  function updateViewport() {
    const paint=()=>{frame=null; mapImage(); drawMap();};
    if(typeof requestAnimationFrame==='undefined') paint();
    else if(!frame) frame=requestAnimationFrame(paint);
  }
  function leaveCenter() {
    if(!cityCenter) return;
    cityCenter=false;
    $('homeCenter').classList.toggle('on',false);
    $('homeCenter').setAttribute('aria-pressed','false');
  }
  function zoom(by) {
    leaveCenter(); following=false;
    view={...view,zoom:Math.min(17,Math.max(1,view.zoom+by))};
    updateViewport();
  }
  $('mapNew').onclick=()=>{
    if(undo) {undo();undo=null;}
    else undo=startFresh();
    setMode('all');
    $('atlasTip').textContent=undo?'第一个加入的可用地点为起点。关闭地图前可点“还原原路线”。':'已还原路线，收藏保留。';
    requestRoads();
  };
  $('alongRoute').onclick=()=>{
    exitLeg?.();
    stopPicking();
    filter.value='';
    mode='all'; focus=null; limit=40; search.value=''; leaveCenter(); following=false;
    const {ids,pts,legs}=read();
    if(!ids.length) return setMode('all');
    tab('viewMap');
    view=fit([...ids.map(i=>coord(pts[i])),...legs.flatMap(l=>l.path||[])],width,height,72);
    $('atlasTip').textContent='编号是已排站点，点沿线圆点加站或收藏。点“全部地标”回到全市。';
    refresh();
    requestRoads();
  };
  $('railView').onclick=()=>{setMode('trip');requestRoads();};
  $('railDetails').onclick=()=>{
    if(inline) return editTrip();
    modal.close();
    $('right').scrollIntoView?.({block:'start'});
  };
  $('onlyFav').onclick=()=>setMode('saved');
  $('useFilters').onclick=()=>{
    setMode('filtered');
    if(inline && !phoneHome()) tab('viewList');
  };
  $('zoomIn').onclick=()=>zoom(1);
  $('zoomOut').onclick=()=>zoom(-1);
  async function requestRoads(force=false) {
    const id=++roadId;
    const current=()=>!disposed && id===roadId && modal.open;
    const say=text=>{if(current()) $('roadState').textContent=text;};
    const {ids,legs}=read();
    say(!ids.length?'点击地标开始选站':roadLegend(legs));
    if(mapHidden()) {pendingMap=true;return;}
    if(!read().web || !legs.length || !['all','trip'].includes(mode)) return;
    const status=await loadRoads(current,say,force,drawMap);
    if(!current()) return;
    if(mode==='trip' && following && !search.value) refit();
    else drawMap();
    say(status);
  }
  function reloadMap(force=false) {
    forceBase=force;
    lastKey='';
    refresh();
    return requestRoads(force);
  }
  $('atlasRetry').onclick=async()=>{
    if(!read().web) await checkService();
    if(!disposed && modal.open) return reloadMap(true);
  };
  $('homeCenter').onclick=()=>{setMode('all',true);requestRoads();};
  $('fit').onclick=()=>{setMode('all');requestRoads();};
  $('fitChosen').onclick=()=>{setMode('trip');requestRoads();};
  search.value='';
  search.oninput=filter.onchange=()=>{cityCenter=false;stopPicking();refit();};

  const budget=$('mapBudget');
  function syncBudget() {
    const minutes=inline && read().blank?120:Number($('budget').value);
    budget.innerHTML=[...new Set([60,90,120,180,240,360,480,minutes])]
    .sort((a,b)=>a-b).map(n=>'<option value="'+n+'">'+(n%60?n+' 分钟':n/60+' 小时')+'</option>').join('');
    budget.value=String(minutes);
  }
  syncBudget();
  budget.onchange=()=>{
    if(inline && read().blank) {
      $('budget').value=budget.value;
      return;
    }
    $('budget').value=budget.value;
    $('budget').onchange({fromMap:true});
    $('atlasTip').textContent=$('changeLine').textContent || '已调整可用时间，按当前选点重新排程。';
    if(mode==='trip') refit(); else refresh();
    requestRoads();
  };
  const local=(e,inverse=svg.getScreenCTM().inverse())=>{
    const {x,y}=new DOMPoint(e.clientX,e.clientY).matrixTransform(inverse);
    return [x,y];
  };
  // Move both layers in the same coordinate system. The SVG itself and its
  // screen-to-map matrix stay stationary for the entire gesture.
  function translate(dx,dy) {
    const transform='translate('+dx+','+dy+')';
    ground.setAttribute('transform',transform);
    const tx=offsetX+dx,ty=offsetY+dy;
    layer.setAttribute('transform','translate('+tx+','+ty+')');
    $('pinClip').setAttribute('x',-tx);
    $('pinClip').setAttribute('y',-ty);
  }
  function resetDrag() {
    down=null;
    translate(0,0);
  }
  svg.onpointerdown=e=>{
    if(!e.isPrimary || e.button>0) return;
    const inverse=svg.getScreenCTM().inverse();
    const [x,y]=local(e,inverse);
    const hit=positions[e.target?.closest?.('.pinTarget')?.getAttribute('data-pin')];
    down={inverse,x,y,hit,clientX:e.clientX,clientY:e.clientY,id:e.pointerId,view};
    svg.setPointerCapture(e.pointerId);
  };
  svg.onpointercancel=svg.onlostpointercapture=e=>{
    if(down && down.id===e.pointerId) resetDrag();
  };
  function moved(e) {
    return Math.hypot(e.clientX-down.clientX,e.clientY-down.clientY)>4;
  }
  svg.onpointermove=e=>{
    if(!down || down.id!==e.pointerId) return;
    if(!down.dragging && !moved(e)) return;
    down.dragging=true;
    const [x,y]=local(e,down.inverse);
    down.dx=x-down.x;down.dy=y-down.y;
    translate(down.dx,down.dy);
  };
  svg.onpointerup=e=>{
    if(!down || down.id!==e.pointerId) return;
    if(down.view!==view) return resetDrag();
    const origin=down,dragged=down.dragging || moved(e);
    const [x,y]=local(e,origin.inverse);
    resetDrag();
    leaveCenter(); following=false;
    if(dragged) {
      const c=unproject([width/2-x+origin.x,height/2-y+origin.y],origin.view);
      if(c[0]<73||c[0]>136||c[1]<3||c[1]>54) return;
      view={...origin.view,center:c};
      mapImage();
      if(retainedView && retainedView.zoom===view.zoom) {
        const [cx,cy]=project(retainedView.center,view);
        offsetX=cx-width/2;
        offsetY=cy-height/2;
        translate(0,0);
      } else drawMap();
      return;
    } else {
      if(x<0 || x>width || y<0 || y>height-32) return;
      const distAt=p=>Math.hypot(p.x+offsetX-x,p.y+offsetY-y);
      const hits=positions.filter(p=>distAt(p)<=Math.max(p.r+7,compact?20:12)).sort((a,b)=>distAt(a)-distAt(b));
      // Honour the visible marker under the pointer when several overlap.
      const front=hits.indexOf(origin.hit);
      if(front>0) hits.unshift(...hits.splice(front,1));
      if(settingRef) {
        const point=hits[0] && distAt(hits[0])<=hits[0].r ? hits[0].group[0] :
          ['自选位置',...unproject([x,y],view).map(v=>+v.toFixed(6))];
        return setReference(point);
      }
      if(hits.length) {
        if(inline && !phoneHome() && mode!=='trip') tab('viewList');
        focus=hits[0].group[0];
        nearby=hits.map(h=>placeId(h.group[0]));
        const dense=hits.length>1 && view.zoom<17 && mode!=='trip';
        if(dense) view={...view,center:coord(focus),zoom:Math.min(17,view.zoom+3)};
        $('atlasTip').textContent=focus[0]+(hits.length>1?' · 附近 '+hits.length+' 处，列表可逐个选站。':' · 可收藏或加入本次行程。');
      } else {
        focus=null;
      }
    }
    refresh();
    if(mode==='trip') list.querySelector?.('.focused')?.scrollIntoView({block:'nearest'});
  };
  let resizeTimer;
  const observer=threePane && typeof ResizeObserver!=='undefined' && new ResizeObserver(()=>{
    if(disposed || !modal.open || !viewport.clientWidth || down) return;
    clearTimeout(resizeTimer);
    resizeTimer=setTimeout(()=>{
      if(disposed || !modal.open || down || !viewport.clientWidth) return;
      measure();
      if(pendingMap) {bringUpMap();return;}
      if(view.w===width && view.h===height) return;
      if(following) refit();
      else {view={...view,w:width,h:height}; updateViewport();}
    },140);
  });
  if(observer) observer.observe(viewport);
  let wheelTotal=0,wheelTime=-Infinity;
  function dispose() {
    if(disposed) return;
    disposed=true;
    if(observer) observer.disconnect();
    clearTimeout(resizeTimer);
    if(frame) cancelAnimationFrame(frame);
    resetDrag();
    gen++;
    roadId++;
    undo=null;
    if(timer) clearTimeout(timer);
  }
  svg.onwheel=e=>{
    if(!e.deltaY) return;
    e.preventDefault();
    if(down) return;
    if(e.timeStamp-wheelTime>180 || wheelTotal*e.deltaY<0) wheelTotal=0;
    wheelTime=e.timeStamp;
    wheelTotal+=e.deltaY*(e.deltaMode===1?30:e.deltaMode===2?100:1);
    if(Math.abs(wheelTotal)<45) return;
    wheelTotal=0;
    leaveCenter(); following=false;
    const pos=local(e), target=unproject(pos,view);
    const next={...view,zoom:Math.max(1,Math.min(17,view.zoom+(e.deltaY<0?1:-1)))};
    if(next.zoom===view.zoom) return;
    const [x,y]=project(target,next);
    const center=unproject([width/2+x-pos[0],height/2+y-pos[1]],next);
    if(center[0]<73||center[0]>136||center[1]<3||center[1]>54) return;
    view={...next,center};
    updateViewport();
  };
  modal.onclose=dispose;
  setMode(mode,cityCenter,true);
  requestRoads();
  const sync=()=>{
    if(disposed || !modal.open) return;
    if(following) refit();
    else refresh();
    requestRoads();
  };
  sync.updatePlan=()=>{
    if(disposed || !modal.open) return;
    cityPoints=null;
    syncBudget();
    // Keep the trip view through a budget conflict so a correction fits the route again.
    if(mode==='trip'||mode==='filtered') refit();
    else refresh();
    requestRoads();
  };
  sync.dispose=dispose;
  return sync;
}
