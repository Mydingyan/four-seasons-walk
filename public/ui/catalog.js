import { spot, metres } from '../core/engine.js';

export async function loadLibrary() {
  // Deployments use only the reviewed public themes. Optional A data is
  // discovered locally, never pulled from an unrelated third-party service.
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) return null;
  try {
    return await import('../data/local.js');
  } catch {
    return null;
  }
}

const closedPattern = /暂停开放|不对外开放|建设中|装修中|暂时关闭|暂不开放|临时闭馆|停业整顿|暂停营业/;
export const isClosedPoint = (p) => closedPattern.test(p[0]) || closedPattern.test(p[4]);

export function catalogMatches({ walk, walks, pts, online, sites, q, category, origin, hideClosed }) {
  const center = pts.find((p) => !p.closed) || walk.points[0];
  const selected = new Set(pts.map(spot));
  const seen = new Set();
  const closures = new Set(
    sites
      .filter((s) => closedPattern.test([s.name, s.st, s.op].join(' ')))
      .map((s) => [s.name, s.lng, s.lat].join(',')),
  );
  const available = [];
  const inCity = walk.city === '上海';
  const lookup = q.toLowerCase();
  function include(p, source, type = '', isOnline = false) {
    if (!isOnline && ((origin && source !== origin) || (category && type !== category))) return;
    if (!isOnline && lookup && !p[0].toLowerCase().includes(lookup)) return;
    const key = p.slice(0, 3).join(',');
    if (hideClosed && (isClosedPoint(p) || closures.has(key))) return;
    if (selected.has(spot(p)) || (seen.has(key) && !['catalog', 'amap'].includes(source))) return;
    seen.add(key);
    available.push({ p, rank: isOnline ? 0 : p[0] === q ? 1 : 2, distance: metres(center, p) });
  }
  for (const p of online) include(p, 'online', '', true);
  if (inCity) {
    for (const s of sites) {
      const note = [
        s.src === 'catalog' ? '名录坐标待核实' : '高德历史匹配',
        s.type,
        s.dist,
        s.st,
        s.op,
        s.src === 'catalog' ? s.id : '',
      ]
        .filter(Boolean)
        .join(' · ');
      include([s.name, s.lng, s.lat, 25, note], s.src, s.type);
    }
  }
  for (const w of walks) if (w.city === walk.city) for (const p of w.points) include(p, 'theme');
  return available.sort((a, b) => a.rank - b.rank || a.distance - b.distance).map((r) => r.p);
}
