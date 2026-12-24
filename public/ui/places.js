import { spot, metres } from '../core/engine.js';
import { isClosedPoint, catalogMatches } from './catalog.js';
import { project, unproject, fit, base, walkURL } from './mapkit.js';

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

export function openPlaces({$,read,bookmarks,choose,toggle,remove}, startMode) {
  const modal=$('atlas'), svg=$('plot'), search=$('atlasSearch'), list=$('atlasList');
  const compact = innerWidth < 720;
  const width = compact ? 480 : 800, height = compact ? 340 : 560;
  let mode=startMode, view, focus, limit=40, gen=0, timer, image, lastKey='', positions=[];
  const coord=p=>p.slice(1,3);
  const centerOf=p=>project(coord(p),view);
  function node(tag,attrs,parent=svg) {
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
    parent.append(el);
    return el;
  }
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
    const k=JSON.stringify(view);
    if (lastKey===k) return;
    lastKey=k;
    const id=++gen;
    if(timer) clearTimeout(timer);
    image=null;
    $('basemapState').textContent=read().web?'正在加载高德底图…':'坐标示意 · 无在线底图';
    if (!read().web) return;
    timer=setTimeout(async()=>{
      if (id!==gen || !modal.open) return;
      try {
        const img=await base(view);
        if(id!==gen || !modal.open) return;
        const surface=document.createElement('canvas');
        surface.width=img.naturalWidth;
        surface.height=img.naturalHeight;
        surface.getContext('2d').drawImage(img,0,0);
        image=surface.toDataURL();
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
    const grouped=new Map();
    for(const p of mode==='trip'?[]:visible) {
      const [x,y]=centerOf(p);
      if(!inBounds([x,y])) continue;
      const unit=compact?35:29;
      const g=[Math.floor(x/unit),Math.floor(y/unit)].join(',');
      if(!grouped.has(g)) grouped.set(g,[]);
      grouped.get(g).push(p);
    }
    positions=[];
    function pin(group,x,y,label,cls,r) {
      const g=node('g',{transform:'translate('+x+','+y+')',class:'pinTarget '+cls},layer);
      node('title',{},g).textContent=group.length>1 ? group.length+' 个地点，点击展开' : group[0][0];
      node('circle',{r},g);
      if(label) node('text',{x:0,y:5},g).textContent=label;
      positions.push({x,y,group,r});
    }
    const picked=focus;
    for (const group of grouped.values()) {
      const saved=group.find(p=>bookmarks.has(walk.city,p));
      const [x,y]=centerOf(group[0]);
      pin(group,x,y,group.length>1?String(group.length):saved?'★':'',
        saved?'savedPin':group.length>1?'clusterPin':isClosedPoint(group[0])?'closedPin':'landmarkPin',
        group.length>1?15:saved?12:compact?9:7);
    }
    for(let i=0;mode==='trip' && !search.value && i<legs.length;i++) {
      const leg=legs[i], road=leg.path?.length>1;
      const points=road?leg.path.map(x=>project(x,view)):[centerOf(stops[i]),centerOf(stops[i+1])];
      node('polyline',{points:points.map(c=>c.join(',')).join(' '),class:road?'roadLine':'trip'},layer);
    }
    for (const p of mode==='trip'?visible:[]) {
      const [x,y]=centerOf(p);
      if(!inBounds([x,y])) continue;
      const order=stops.indexOf(p);
      pin([p],x,y,String(order+1),'chosen',15);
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
    if(focus && mode!=='trip') candidates.sort((a,b)=>
      (placeId(a)===placeId(focus)?-1:placeId(b)===placeId(focus)?1:metres(focus,a)-metres(focus,b)));
    $('atlasTitle').textContent=walk.city+' · '+({all:walk.kind==='red'?'红色地标':'四季地标',saved:'我的收藏',trip:'全程路线',filtered:'筛选结果'})[mode];
    $('atlasCount').textContent=candidates.length+' 处 · 已选 '+pts.length+'/8 · 排入 '+ids.length+' 站';
    list.replaceChildren();
    const fragment=document.createDocumentFragment();
    if(!candidates.length) list.textContent=search.value?'未找到匹配地点。':mode==='saved'?'本城尚无收藏。点地图上的地标，再点“收藏”。':mode==='trip'?'暂无可行路线，请调整时长或必去设置。':'没有可选地点。';
    for(const p of candidates.slice(0,limit)) {
      const i=pts.findIndex(x=>placeId(x)===placeId(p)), k=ids.indexOf(i);
      const saved=bookmarks.has(walk.city,p);
      const row=document.createElement('div');
      row.className='placeCard'+(focus&&placeId(p)===placeId(focus)?' focused':'');
      const heading=button((k>=0?(k+1)+' · ':'')+p[0],()=>{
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
      });
      add.className=i>=0?'':'primary';
      add.disabled=duplicate||(i<0&&pts.length>=8);
      add.setAttribute('aria-label',add.textContent+' '+p[0]);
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
    if(mode==='trip'&&!search.value) coords.push(...read().legs.flatMap(l=>l.path||[]));
    if(!coords.length) coords=read().walk.points.map(coord);
    view=fit(coords,width,height,58);
    refresh();
  }
  function setMode(next) {
    mode=next;
    search.value='';
    $('atlasTip').textContent=next==='trip'?'实线为已查询的步行道路，虚线仅示顺序。返回主界面点“联网校准步行”可查道路。':next==='saved'?'收藏按城市保存在当前浏览器。切换栏目仍可用，收藏不会占用行程名额。':'点击圆点选地标，数字表示聚合数量，点击展开。灰点含停开提示，出发前请核实。';
    refit();
  }
  function zoom(by) {
    view={...view,zoom:Math.min(17,Math.max(1,view.zoom+by)),center:focus?coord(focus):view.center};
    refresh();
  }
  $('fit').onclick=()=>setMode('all');
  $('fitChosen').onclick=()=>setMode('trip');
  $('onlyFav').onclick=()=>setMode('saved');
  $('useFilters').onclick=()=>setMode('filtered');
  $('zoomIn').onclick=()=>zoom(1);
  $('zoomOut').onclick=()=>zoom(-1);
  $('atlasRetry').onclick=()=>{lastKey='';refresh();};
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
    if(Math.hypot(dx,dy)>8) {
      const c=unproject([width/2-dx,height/2-dy],view);
      if(c[0]<73||c[0]>136||c[1]<3||c[1]>54) return;
      focus=null;
      view={...view,center:c};
    } else {
      const dist=p=>Math.hypot(p.x-x,p.y-y);
      const hit=positions.slice().reverse().filter(p=>dist(p)<p.r+7).sort((a,b)=>dist(a)-dist(b))[0];
      if(hit) {
        focus=hit.group[0];
        if(hit.group.length>1 && view.zoom<17) {
          const shared=hit.group.every(p=>spot(p)===spot(focus));
          view={...view,center:coord(focus),zoom:shared?17:Math.min(17,view.zoom+2)};
        }
        $('atlasTip').textContent=focus[0]+(hit.group.length>1?' 等 '+hit.group.length+' 处，列表已按距离排序。':' · 可收藏或加入本次行程。');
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
  modal.onclose=()=>{gen++;if(timer) clearTimeout(timer);};
  modal.showModal();
  setMode(mode);
}
