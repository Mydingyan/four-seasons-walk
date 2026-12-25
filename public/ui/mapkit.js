// Web Mercator world coordinates. Use GCJ-02 throughout, including the centre
// sent to AMap. One world is 256 * 2**zoom pixels at static map scale 1.
const mkRadians = Math.PI / 180;
function mkWorld([lng, lat]) {
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90)
    throw new RangeError('经纬度无效，请核对点位。');
  const phi = Math.max(-85.05112878, Math.min(85.05112878, lat)) * mkRadians;
  return [lng / 360, -Math.asinh(Math.tan(phi)) / (2 * Math.PI)];
}
function mkLonLat(x, y) {
  return [360 * x, Math.atan(Math.sinh(-2 * Math.PI * y)) / mkRadians];
}
const mkRound = n => Number(n.toFixed(6));

export function project(coord, {center, zoom, w, h}) {
  const [x, y] = mkWorld(coord), [cx, cy] = mkWorld(center);
  const scale = 256 * 2 ** zoom;
  return [w / 2 + (x - cx) * scale, h / 2 + (y - cy) * scale];
}

export function unproject([px, py], {center, zoom, w, h}) {
  const [cx, cy] = mkWorld(center);
  const scale = 256 * 2 ** zoom;
  return mkLonLat(cx + (px - w / 2) / scale, cy + (py - h / 2) / scale);
}

export function fit(coords, w, h, padding = 0) {
  if (!coords.length) throw new RangeError('没有可用的地图点位。');
  if (![w,h,padding].every(Number.isFinite) || padding < 0 || Math.min(w,h) <= 2 * padding)
    throw new RangeError('地图宽高不足，请减小留白。');
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const coord of coords) {
    const [x,y] = mkWorld(coord);
    x1 = Math.min(x1,x); x2 = Math.max(x2,x);
    y1 = Math.min(y1,y); y2 = Math.max(y2,y);
  }
  // Static maps accept at most six decimals. Fit against the rounded centre
  // so a point on a padding boundary is still included after the request.
  const center = mkLonLat((x1+x2)/2, (y1+y2)/2).map(mkRound);
  const [cx,cy] = mkWorld(center);
  const dx = Math.max(cx-x1,x2-cx), dy = Math.max(cy-y1,y2-cy);
  let zoom = 17;
  while (zoom > 1 && (dx * 256 * 2**zoom > w/2-padding || dy * 256 * 2**zoom > h/2-padding)) zoom--;
  return {center,zoom,w,h};
}

export async function base({center, zoom, w, h}) {
  if (![w,h,zoom].every(n => Number.isInteger(n) && n >= 1 && n <= 1024) || zoom > 17)
    throw new RangeError('高德底图宽高须为 1 至 1024 像素，缩放级别为 1 至 17。');
  mkWorld(center);
  const params = new URLSearchParams({center:center.map(mkRound).join(','), zoom, w, h});
  const signal = AbortSignal.timeout(12000);
  let response, blob;
  try {
    response = await fetch('/api/base?' + params, {
      headers: {'X-Walk-App':'1'}, mode:'same-origin', redirect:'error', signal,
    });
    if (response.ok) blob = await response.blob();
  } catch (err) {
    if (signal.aborted || err.name === 'TimeoutError') throw Error('高德底图加载超时，请稍后重试。');
    throw Error('底图服务连接失败，请检查网络与本机服务。');
  }
  if (!response.ok) {
    const details = {400:'请检查地图参数', 429:'调用受限，请检查频率与额度',
      503:'请检查 Web 服务配置及权限', 504:'高德响应超时'};
    throw Error('高德底图加载失败（' + response.status + '），' + (details[response.status] || '请稍后重试') + '。');
  }
  if (!blob.size || !/^image\/(?:png|jpeg|webp)(?:;|$)/i.test(blob.type))
    throw Error('高德底图未返回有效图片。');
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch {
    throw Error('高德底图图片无法解码。');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function mkPlace([name,lng,lat], prefix='') {
  mkWorld([lng,lat]);
  const label = String(name ?? '').replace(/[,|;\r\n]+/g, ' ').trim() || '地点';
  return [mkRound(lng),mkRound(lat),prefix + label].join(',');
}
export function markersURL(points) {
  if (!points.length) return '';
  const markers = points.slice(0,8).map((p,i) => mkPlace(p, (i+1)+'·')).join('|');
  return 'https://uri.amap.com/marker?' + new URLSearchParams({markers,src:'sijimanbu',callnative:1});
}
export function walkURL(a,b) {
  return 'https://uri.amap.com/navigation?' + new URLSearchParams({
    from:mkPlace(a), to:mkPlace(b), mode:'walk', src:'sijimanbu', callnative:1,
  });
}

// The walking service may snap endpoints to a different building entrance.
// Preserve those gaps as dashed connectors, never as verified roads.
export function routeLines(points, legs) {
  const lines = [];
  legs.forEach(({path}, i) => {
    const a = points[i], b = points[i+1];
    if (!path || path.length < 2) {
      lines.push({coords:[a,b],road:false});
      return;
    }
    const connect = (x,y) => {
      if (x[0] !== y[0] || x[1] !== y[1]) lines.push({coords:[x,y],road:false});
    };
    connect(a,path[0]);
    lines.push({coords:path,road:true});
    connect(path.at(-1),b);
  });
  return lines;
}

export function makeSvg(tag,attrs,parent) {
  const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
  parent.append(el);
  return el;
}
export function paintRoads(parent,view,stops,legs) {
  const lines=routeLines(stops.map(p=>p.slice(1,3)),legs).map(({coords,road})=>({
    points:coords.map(c=>project(c,view).join(',')).join(' '),class:road?'roadLine':'trip'
  }));
  for(const {points} of lines) makeSvg('polyline',{points,class:'halo'},parent);
  for(const line of lines) makeSvg('polyline',line,parent);
}
export function roadLegend(legs) {
  if (!legs.length) return '单站游览';
  const count=legs.filter(l=>l.path?.length>1).length;
  return count ? '高德步行道路 '+count+'/'+legs.length+' 段 · 虚线为示意连接'
               : '虚线为站序示意，未取得步行道路';
}

// Keep the station framing when adding a road line that fits it. A small
// entrance offset should not replace an otherwise identical static map.
export function tripView(stops,legs,w,h) {
  const coords=stops.map(p=>p.slice(1,3));
  const padding=w<600?58:76;
  const initial=fit(coords,w,h,padding);
  const path=legs.flatMap(l=>l.path||[]);
  if(path.every(c=>{
    const [x,y]=project(c,initial);
    return x>=12 && x<=w-12 && y>=12 && y<=h-38;
  })) return initial;
  return fit([...coords,...path],w,h,padding);
}

// Only share identical views briefly in this tab. Never write map data to disk.
const backgrounds=new Map();
export function mapBackground(view,force=false) {
  const key=[...view.center.map(mkRound),view.zoom,view.w,view.h].join(',');
  const now=Date.now();
  for(const [k,item] of backgrounds) if(item.expires<=now) backgrounds.delete(k);
  const recent=backgrounds.get(key);
  if(!force && recent) return recent.pending;
  backgrounds.delete(key);
  if(backgrounds.size>=4) backgrounds.delete(backgrounds.keys().next().value);
  const pending=base(view).then(img=>{
    const canvas=document.createElement('canvas');
    canvas.width=img.naturalWidth;
    canvas.height=img.naturalHeight;
    canvas.getContext('2d').drawImage(img,0,0);
    return canvas.toDataURL();
  }).catch(error=>{
    if(backgrounds.get(key)?.pending===pending) backgrounds.delete(key);
    throw error;
  });
  backgrounds.set(key,{pending,expires:now+60000});
  return pending;
}

// Fan out only overlapping station numbers. Leaders end at the real location.
export function stationPins(parent, view, coords, radius) {
  const used=[];
  const gap=2*radius+4;
  return coords.map(coord=>{
    const [x,y]=project(coord,view);
    if(x<0||x>view.w||y<0||y>view.h-34) return [x,y];
    for(let ring=0;ring<=4;ring++) {
      const n=ring?8*ring:1;
      for(let i=0;i<n;i++) {
        const angle=i*2*Math.PI/n;
        const u=x+ring*gap*Math.cos(angle),v=y+ring*gap*Math.sin(angle);
        if(u<radius||u>view.w-radius||v<radius||v>view.h-radius-34) continue;
        if(used.some(([a,b])=>Math.hypot(a-u,b-v)<gap-0.1)) continue;
        used.push([u,v]);
        if(ring) makeSvg('line',{x1:x,y1:y,x2:u,y2:v,class:'pinLeader'},parent);
        return [u,v];
      }
    }
    return [x,y];
  });
}

export function createRoutePreview($) {
  const svg=$('routePlot');
  let generation=0;
  return function preview(stops,legs,web,force=false) {
    const current=++generation;
    $('routePreview').hidden=$('routeLegend').hidden=!stops.length;
    svg.replaceChildren();
    if(!stops.length) return;
    const coords=stops.map(p=>p.slice(1,3));
    const view=tripView(stops,legs,800,560);
    const label=stops.map((p,i)=>(i+1)+' '+p[0]).join(' → ');
    $('routePreview').setAttribute('aria-label',label+'，打开地图选点');
    const layer=makeSvg('svg',{width:800,height:560},svg);
    const legend=$('routeLegend');
    function paint(background,state) {
      if(current!==generation) return;
      layer.replaceChildren();
      if(background) makeSvg('image',{x:0,y:0,width:800,height:560,href:background},layer);
      const route=makeSvg('svg',{width:800,height:528,overflow:'hidden'},layer);
      paintRoads(route,view,stops,legs);
      stationPins(route,view,coords,24).forEach(([x,y],i)=>{
        const g=makeSvg('g',{transform:'translate('+x+','+y+')'},route);
        makeSvg('title',{},g).textContent=stops[i][0];
        makeSvg('circle',{r:24},g);
        makeSvg('text',{x:0,y:10},g).textContent=String(i+1);
      });
      legend.textContent=state+' · '+roadLegend(legs);
    }
    paint(null,web?'正在加载底图':'坐标示意');
    if(web && typeof Image!=='undefined') Promise.resolve().then(async()=>{
      if(current!==generation) return;
      try { paint(await mapBackground(view,force),'高德底图'); }
      catch(e) { paint(null,e.message); }
    });
  };
}
