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
