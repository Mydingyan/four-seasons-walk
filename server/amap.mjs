import { setTimeout as delay } from 'node:timers/promises';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function point(value) {
  if (typeof value !== 'string' || !/^\d{2,3}(\.\d{1,15})?,\d{1,2}(\.\d{1,15})?$/.test(value)) return;
  const [lng, lat] = value.split(',').map(n => Number(Number(n).toFixed(6)));
  if (lng > 73 && lng < 136 && lat > 3 && lat < 54) return [lng, lat];
}

function queryFor(action, params) {
  if (action === 'nearby') {
    const location = point(params.get('center'))?.join(',');
    const radius = params.get('radius') || '1500';
    const type = params.get('type') || 'walk';
    const q = params.get('q')?.trim() || '';
    if (!location || !/^[1-9]\d{0,4}$/.test(radius) || Number(radius) > 50000 || !['walk','red'].includes(type)) {
      throw new ApiError(400, '请核对中心坐标、半径（1 至 50000 米）和漫游类型。');
    }
    const terms = [...new Set(q.split(/[|,，、]/).map(s => s.trim()).filter(Boolean))];
    if (q.length > 80 || terms.length > 8 || (q && !terms.length) || /[\u0000-\u001f]/.test(q)) {
      throw new ApiError(400, '周边搜索限 8 项关键词，共 80 字以内。');
    }
    const keywords = terms.join('|') || (type === 'red'
      ? '纪念馆|故居|旧址|会址|烈士|革命|纪念碑'
      : '公园|景点|博物馆|美术馆|展览馆|历史建筑|步道');
    return ['place/around', { location, radius, keywords, sortrule:'distance', offset:'25', page:'1', extensions:'base' }];
  }
  if (action === 'base') {
    const location = point(params.get('center'))?.join(',');
    const zoom = params.get('zoom'), w = params.get('w'), h = params.get('h');
    const dimension = n => /^[1-9]\d{0,3}$/.test(n) && Number(n) <= 1024;
    if (!location || !dimension(w) || !dimension(h) || !dimension(zoom) || Number(zoom) > 17) {
      throw new ApiError(400, '请核对地图中心、缩放级别（1 至 17）和宽高（1 至 1024）。');
    }
    return ['staticmap', { location, zoom, size: w + '*' + h, scale: '1' }];
  }
  if (action === 'walk') {
    const origin = point(params.get('from'))?.join(',');
    const destination = point(params.get('to'))?.join(',');
    if (!origin || !destination || origin === destination) {
      throw new ApiError(400, '请检查高德经纬度，并选择两个不同地点。');
    }
    return ['direction/walking', { origin, destination }];
  }
  if (action !== 'search') throw new ApiError(404, '未找到该服务。');
  const city = params.get('city')?.trim();
  const keywords = params.get('q')?.trim();
  if (!city || !/^[\p{L}\d· -]{1,24}$/u.test(city) || !keywords || keywords.length > 48 || /[\u0000-\u001f|]/.test(keywords)) {
    throw new ApiError(400, '请核对城市与搜索词，搜索词限 48 个字符。');
  }
  return ['place/text', { city, keywords, citylimit: 'true', offset: '8', page: '1', extensions: 'base' }];
}

function geometry(steps) {
  if (!Array.isArray(steps)) return;
  const line = [];
  for (const step of steps) {
    if (typeof step?.polyline !== 'string' || !step.polyline.trim()) return;
    for (const vertex of step.polyline.trim().replace(/;$/, '').split(';')) {
      const xy = point(vertex.trim());
      if (!xy || line.length >= 50000) return;
      const last = line.at(-1);
      if (!last || last[0] !== xy[0] || last[1] !== xy[1]) line.push(xy);
    }
  }
  if (line.length > 1) return line;
}

async function baseImage(response) {
  const body = Buffer.from(await response.arrayBuffer());
  if (body.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    return { type: 'image/png', body };
  }
  if (body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) {
    return { type: 'image/jpeg', body };
  }
  // AMap may send an error document with a successful HTTP status.
  if (body.length < 65536 && body.toString('utf8').trimStart().startsWith('{')) {
    const data = JSON.parse(body.toString('utf8'));
    if (data?.status !== '1') extract('base', data);
  }
  throw new ApiError(502, '未收到可用的高德底图。');
}

function addressOf(poi) {
  return [poi.cityname, poi.adname, poi.address]
    .filter(s => typeof s === 'string' && s.trim()).join(' ') || '请核实入口';
}

function nearby(pois, args, red) {
  const [x,y] = point(args.location);
  const rad = Math.PI / 180;
  const candidates = [];
  for (const poi of pois) {
    const xy = point(poi?.location);
    const name = typeof poi?.name === 'string' && poi.name.trim();
    if (!xy || !name || /停车场|售票处|公共厕所|卫生间|公交站|检票口|游客服务中心/.test(name)) continue;
    if (red) {
      if (!/纪念馆|纪念碑|纪念园|纪念地|故居|旧居|旧址|遗址|会址|烈士|革命|中共|抗战|红军|红色教育|爱国主义|党史|抗日|解放战争|陈列馆/.test(name)) continue;
      if (/^(05|06|10|15)/.test(poi.typecode) || /酒店|宾馆|商店|超市|便利店|咖啡|餐厅|饭店|民宿|分店|纪念品|专卖店|药房/.test(name)) continue;
    }
    // Keep AMap's returned locations but apply the requested radius uniformly,
    // even when the upstream distance field is absent or rounded.
    const a = Math.sin((xy[1]-y)*rad/2)**2 + Math.cos(y*rad)*Math.cos(xy[1]*rad)*Math.sin((xy[0]-x)*rad/2)**2;
    const metres = 12742000 * Math.asin(Math.sqrt(a));
    if (metres > Number(args.radius)) continue;
    const address = addressOf(poi);
    const note = '高德在线 · 直线约 ' + Math.round(metres) + ' 米 · ' + address.slice(0,126);
    candidates.push({id:poi.id, metres, place:[name.slice(0,45), ...xy, 20, note]});
  }
  const ids = new Set(), positions = new Set(), result = [];
  for (const {id,place} of candidates.sort((a,b) => a.metres-b.metres)) {
    const key = place.slice(1,3).join(',');
    if ((id && ids.has(id)) || positions.has(key)) continue;
    if (id) ids.add(id);
    positions.add(key);
    result.push(place);
    if (result.length === 20) break;
  }
  return result;
}

function extract(action, data, args, red) {
  if (data?.status !== '1') {
    const code = String(data?.infocode);
    if (['10003', '10004', '10010', '10014', '10019', '10020', '10021'].includes(code)) {
      throw new ApiError(429, '高德调用受限，请检查频率与额度。');
    }
    if (['10001', '10002', '10005', '10006', '10007', '10009'].includes(code)) {
      throw new ApiError(503, '请检查高德 Web 服务密钥、权限与安全设置。');
    }
    throw new ApiError(502, '高德暂未返回可用结果。');
  }

  if (action === 'walk') {
    const path = data.route?.paths?.[0];
    const d = Number(path?.distance);
    const seconds = Number(path?.duration);
    if (!Number.isSafeInteger(d) || d < 1 || !Number.isSafeInteger(seconds) || seconds < 1) {
      throw new ApiError(422, '未找到可用的步行路线，请核对起终点。');
    }
    const line = geometry(path.steps);
    const result = { d, min: Math.ceil(seconds / 60) };
    if (line) result.path = line;
    return result;
  }

  if (!Array.isArray(data.pois)) throw new ApiError(502, '地点列表不可用，请稍后重试。');
  if (action === 'nearby') return nearby(data.pois, args, red);
  return data.pois.slice(0, 8).flatMap(p => {
    const coordinates = point(p?.location);
    if (!coordinates || typeof p.name !== 'string' || !p.name.trim()) return [];
    const note = addressOf(p);
    return [[p.name.trim().slice(0, 45), ...coordinates, 20, '高德在线 · ' + note.slice(0, 140)]];
  });
}

// Bound both queued and in-flight requests. The gap is applied to actual start
// times so a busy event loop cannot send a backlog to AMap all at once.
export function createAmap({ key, dailyLimit, qps }, request = fetch) {
  let pending = 0;
  let gate = Promise.resolve();
  let nextStart = 0;
  let day = -1;
  let used = 0;

  async function schedule() {
    const wait = nextStart - Date.now();
    if (wait > 0) await delay(wait);
    const now = Date.now();
    const today = Math.floor((now + 8 * 3600000) / 86400000);
    if (today !== day) {
      day = today;
      used = 0;
    }
    if (used >= dailyLimit) throw new ApiError(429, '本站今日高德请求已达上限。');
    used++;
    nextStart = now + Math.ceil(1000 / qps);
  }

  return async function query(action, params) {
    if (!key) throw new ApiError(503, '未配置高德 Web 服务，请使用地图查看或手动校准。');
    const [path, args] = queryFor(action, params);
    if (pending >= 8) throw new ApiError(429, '当前请求较多，请稍后再试。');
    pending++;
    try {
      const turn = gate.then(schedule);
      gate = turn.catch(() => {});
      await turn;
      const url = new URL('https://restapi.amap.com/v3/' + path);
      url.search = new URLSearchParams(action === 'base' ? { ...args, key } : { ...args, key, output: 'json' });
      const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new ApiError(502, '高德服务暂时不可用。');
      if (action === 'base') return await baseImage(response);
      return extract(action, await response.json(), args, params.get('type') === 'red');
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error.name === 'TimeoutError') throw new ApiError(504, '高德响应超时。');
      // Upstream failures may contain the complete URL including credentials.
      throw new ApiError(502, '联网查询失败，请检查服务连接。');
    } finally {
      pending--;
    }
  };
}
