import { spot, metres } from '../core/engine.js';
import { isClosedPoint, catalogMatches } from './catalog.js';
import { project, unproject, fit, mapBackground, makeSvg, stationPins, paintRoads, roadLegend, walkURL } from './mapkit.js';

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

export function openPlaces({$,read,bookmarks,choose,toggle,remove, loadRoads, checkService, startFresh}, startMode) {
  const modal=$('atlas'), svg=$('plot'), search=$('atlasSearch'), list=$('atlasList');
  const compact = innerWidth < 720;
  const width = compact ? 480 : 800, height = compact ? 340 : 560;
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
    const all=locationsFor(read(),mode,bookmarks);
    return needle ? all.filter(p=>p[0].toLowerCase().includes(needle)) : all;
  }
  function mapImage() {
    const k=JSON.stringify([view,read().web]);
    if (lastKey===k) return;
    lastKey=k;
    const id=++gen;
    if(timer) clearTimeout(timer);
    image=null;
    const offline=location.protocol==='file:';
    $('localMap').hidden=!offline;
    $('atlasRetry').hidden=offline;
    $('basemapState').textContent=read().web?'正在加载高德底图…':
      offline?'离线文件 · 坐标示意':'坐标示意 · 请检查高德服务配置或重试';
    if (!read().web) return;
    timer=setTimeout(async()=>{
      if (id!==gen || !modal.open) return;
      try {
        const pending=mapBackground(view,forceBase);
        forceBase=false;
        const dataUrl=await pending;
        if(id!==gen || !modal.open) return;
        image=dataUrl;
        $('basemapState').textContent='高德底图 · 点位由本应用标注';
        drawMap();
      } catch(e) {
        if(id===gen) $('basemapState').textContent='坐标示意 · '+e.message;
      }
    },380);
  }
  function drawMap() {
    svg.replaceChildren();
    const {pts,ids,legs,walk}=read();
    const stops=ids.map(i=>pts[i]);
    if(image) node('image',{x:0,y:0,width,height,href:image});
    const layer=node('g',{'clip-path':'url(#pinArea)'});
    const inBounds=([x,y])=>x>0&&x<width&&y>0&&y<height-34;
    const visible=data();
    const showRoute=(mode==='trip'||mode==='all')&&!search.value;
    const active=new Set(stops.map(placeId));
    if(showRoute) paintRoads(layer,view,stops,legs);
    positions=[];
    function pin(group,x,y,label,cls,r) {
      const g=node('g',{transform:'translate('+x+','+y+')',class:'pinTarget '+cls},layer);
      node('title',{},g).textContent=group[0][0];
      node('circle',{r},g);
      if(label) node('text',{x:0,y:5},g).textContent=label;
      positions.push({x,y,group,r});
    }
    const picked=focus;
    // Every available place gets its own marker. The list is paginated independently.
    const dense=visible.length>100 && view.zoom<14;
    for(const p of mode==='trip'?[]:visible) {
      if(showRoute && active.has(placeId(p))) continue;
      const [x,y]=centerOf(p);
      if(!inBounds([x,y])) continue;
      const saved=bookmarks.has(walk.city,p);
      pin([p],x,y,saved?'★':'',saved?'savedPin':isClosedPoint(p)?'closedPin':'landmarkPin',
        saved?11:dense?4:compact?9:7);
    }
    if(showRoute || mode==='trip') {
      const radius=dense?12:16;
      const marked=search.value?visible:stops;
      const offsets=stationPins(layer,view,marked.map(coord),radius);
      marked.forEach((p,i)=>{
        const [x,y]=offsets[i];
        if(inBounds([x,y])) pin([p],x,y,String(stops.indexOf(p)+1),'chosen',radius);
      });
    }
    if(picked) {
      const [cx,cy]=centerOf(picked);
      node('circle',{cx,cy,r:20,class:'anchor'},layer);
    }
    $('zoomLabel').textContent='缩放 '+view.zoom;
    $('zoomIn').disabled=view.zoom>=17;
    $('zoomOut').disabled=view.zoom<=1;
  }
  function drawList() {
    const {walk,pts,ids,legs,preview}=read();
    const candidates=data();
    if(focus && mode!=='trip') {
      const key=placeId(focus);
      const distance=p=>placeId(p)===key?-1:metres(focus,p);
      candidates.sort((a,b)=>distance(a)-distance(b));
    }
    $('atlasTitle').textContent=walk.city+' · '+({all:walk.kind==='red'?'红色地标':'四季地标',saved:'我的收藏',trip:'全程路线',filtered:'筛选结果'})[mode];
    $('mapNew').textContent=undo?'还原原路线':'从零选点';
    $('mapNew').disabled=!undo&&!pts.length;
    $('alongRoute').disabled=!ids.length;
    $('atlasCount').textContent=candidates.length+' 处 · 已选 '+pts.length+'/8 · 排入 '+ids.length+' 站';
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
      const heading=button((k>=0?(k+1)+' · ':'')+p[0],()=>{
        following=false;
        focus=p;
        view={...view,center:coord(p),zoom:Math.max(15,view.zoom)};
        refresh();
      });
      heading.className='placeName';
      const note=document.createElement('small');
      note.textContent=p[4];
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
        if(i>=0) remove(i); else choose(p);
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
        pick.append(title,button(star.textContent,star.onclick),quickAdd,dismiss);
        pick.hidden=false;
      }
      actions.append(star,add);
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
    for(const id of ['fit','fitChosen','onlyFav','useFilters']) {
      const active=({fit:'all',fitChosen:'trip',onlyFav:'saved',useFilters:'filtered'})[id]===mode;
      $(id).classList.toggle('on',active);
      $(id).setAttribute('aria-pressed',String(active));
    }
  }
  function refit() {
    limit=40; focus=null;
    let coords=data().map(coord);
    following=true;
    if((mode==='trip'||mode==='all')&&!search.value) coords.push(...read().legs.flatMap(l=>l.path||[]));
    if(!coords.length) coords=read().walk.points.map(coord);
    view=fit(coords,width,height,58);
    refresh();
  }
  function setMode(next) {
    mode=next;
    search.value='';
    $('atlasTip').textContent=next==='trip'?'全程按站序连接。点“全部地标”在沿线加站。':next==='saved'?'收藏按城市保存在当前浏览器。切换栏目仍可用，收藏不会占用行程名额。':'圆点是地标，数字是行程站序。点密集处可放大选点，灰点含停开提示。';
    refit();
  }
  function zoom(by) {
    following=false;
    view={...view,zoom:Math.min(17,Math.max(1,view.zoom+by)),center:focus?coord(focus):view.center};
    refresh();
  }
  $('mapNew').onclick=()=>{
    if(undo) {undo();undo=null;}
    else undo=startFresh();
    setMode('all');
    $('atlasTip').textContent=undo?'第一个加入的可用地点为起点。关闭地图前可点“还原原路线”。':'已还原路线，收藏保留。';
    requestRoads();
  };
  $('alongRoute').onclick=()=>{
    mode='all'; focus=null; limit=40; search.value=''; following=false;
    const {ids,pts,legs}=read();
    if(!ids.length) return setMode('all');
    view=fit([...ids.map(i=>coord(pts[i])),...legs.flatMap(l=>l.path||[])],width,height,72);
    $('atlasTip').textContent='编号是已排站点，点沿线圆点加站或收藏。点“全部地标”回到全市。';
    refresh();
    requestRoads();
  };
  $('onlyFav').onclick=()=>setMode('saved');
  $('useFilters').onclick=()=>setMode('filtered');
  $('zoomIn').onclick=()=>zoom(1);
  $('zoomOut').onclick=()=>zoom(-1);
  async function requestRoads(force=false) {
    const id=++roadId;
    const current=()=>id===roadId && modal.open;
    const say=text=>{if(current()) $('roadState').textContent=text;};
    const {ids,legs}=read();
    say(!ids.length?'点击地标开始选站':roadLegend(legs));
    if(!read().web || !legs.length || !['all','trip'].includes(mode)) return;
    const status=await loadRoads(current,say,force);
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
    if(modal.open) return reloadMap(true);
  };
  $('fit').onclick=()=>{setMode('all');requestRoads();};
  $('fitChosen').onclick=()=>{setMode('trip');requestRoads();};
  search.value='';
  search.oninput=refit;
  const local=e=>{
    const {x,y}=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    return [x,y];
  };
  let down;
  svg.onpointerdown=e=>{
    if(!e.isPrimary) return;
    down=local(e);
    svg.setPointerCapture(e.pointerId);
  };
  svg.onpointercancel=()=>{down=null;};
  svg.onpointerup=e=>{
    if(!down||!e.isPrimary) return;
    const [x,y]=local(e), dx=x-down[0],dy=y-down[1];
    down=null;
    following=false;
    if(Math.hypot(dx,dy)>8) {
      const c=unproject([width/2-dx,height/2-dy],view);
      if(c[0]<73||c[0]>136||c[1]<3||c[1]>54) return;
      focus=null;
      view={...view,center:c};
    } else {
      const distAt=p=>Math.hypot(p.x-x,p.y-y);
      const hits=positions.filter(p=>distAt(p)<=Math.max(p.r+7,compact?20:12)).sort((a,b)=>distAt(a)-distAt(b));
      if(hits.length) {
        focus=hits[0].group[0];
        const dense=hits.length>1 && view.zoom<17 && mode!=='trip';
        if(dense) view={...view,center:coord(focus),zoom:Math.min(17,view.zoom+3)};
        $('atlasTip').textContent=focus[0]+(hits.length>1?' · 附近 '+hits.length+' 处，列表可逐个选站。':' · 可收藏或加入本次行程。');
      } else {
        const c=unproject([x,y],view);
        focus=data().sort((a,b)=>metres(a,['',...c])-metres(b,['',...c]))[0];
      }
    }
    refresh();
    if(mode==='trip') list.querySelector?.('.focused')?.scrollIntoView({block:'nearest'});
  };
  svg.setAttribute('viewBox','0 0 '+width+' '+height);
  $('pinClip').setAttribute('width',width);
  $('pinClip').setAttribute('height',height-32);
  modal.onclose=()=>{gen++;roadId++;undo=null;if(timer) clearTimeout(timer);};
  svg.onwheel=e=>{
    if(!e.deltaY) return;
    e.preventDefault();
    following=false;
    const pos=local(e), target=unproject(pos,view);
    const next={...view,zoom:Math.max(1,Math.min(17,view.zoom+(e.deltaY<0?1:-1)))};
    const [x,y]=project(target,next);
    const center=unproject([width/2+x-pos[0],height/2+y-pos[1]],next);
    if(center[0]<73||center[0]>136||center[1]<3||center[1]>54) return;
    view={...next,center};
    refresh();
  };
  modal.showModal();
  setMode(mode);
  requestRoads();
  return ()=>{if(modal.open) {if(following) refit(); requestRoads();}};
}
