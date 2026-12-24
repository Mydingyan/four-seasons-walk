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

function extract(action, data) {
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
    return { d, min: Math.ceil(seconds / 60) };
  }

  if (!Array.isArray(data.pois)) throw new ApiError(502, '地点列表不可用，请稍后重试。');
  return data.pois.slice(0, 8).flatMap(p => {
    const coordinates = point(p?.location);
    if (!coordinates || typeof p.name !== 'string' || !p.name.trim()) return [];
    const note = typeof p.address === 'string' && p.address.trim() || '请核实入口';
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
      url.search = new URLSearchParams({ ...args, key, output: 'json' });
      const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new ApiError(502, '高德服务暂时不可用。');
      return extract(action, await response.json());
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
