// A point is [name, longitude, latitude, stayMinutes, note]. Selection state is
// kept on .closed and .must. Never reorder or mutate the caller's points.
export const spot = p => p.slice(1, 3).join(',');
export const pair = (a, b) => spot(a) + '|' + spot(b);

export function metres(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((a[2] - b[2]) * rad / 2) ** 2 +
    Math.cos(a[2] * rad) * Math.cos(b[2] * rad) *
    Math.sin((a[1] - b[1]) * rad / 2) ** 2;
  return Math.round(12742000 * Math.asin(Math.sqrt(Math.min(1, h))));
}

function routeLeg(a, b, speed, routes, buffer, detour) {
  const saved = routes?.[pair(a, b)];
  const estimate = Math.round(metres(a, b) * detour);
  if (Number.isFinite(saved?.min) && saved.min > 0) {
    const hasDistance = Number.isFinite(saved.d) && saved.d > 0;
    return {
      min: Math.ceil(saved.min),
      ...(saved.path?.length > 1 ? {path: saved.path} : {}),
      d: hasDistance ? Math.round(saved.d) : estimate,
      distanceEstimated: !hasDistance || !!saved.distanceEstimated,
      src: saved.src || '已校准',
      buffer,
    };
  }
  return {
    min: Math.max(1, Math.ceil(estimate * 0.06 / speed)),
    d: estimate, distanceEstimated: true, src: '估算', buffer,
  };
}

function better(a, b) {
  if (!b) return true;
  if (a.ids.length !== b.ids.length) return a.ids.length > b.ids.length;
  if (a.transfer !== b.transfer) return a.transfer < b.transfer;
  if (a.dist !== b.dist) return a.dist < b.dist;
  // With at most 8 sites, single-digit indices also preserve numeric order.
  return a.ids.join('') < b.ids.join('');
}

/**
 * Held–Karp on directed legs. Optimize over all feasible subsets containing
 * the first available site and every required stop. No return leg is implied.
 * Duration and buffers in minutes, speed in km/h, distance in metres.
 */
export function plan(points, limit, speed, routes = {}, { buffer = 0, detour = 1.35 } = {}) {
  if (!Array.isArray(points) || points.length > 8) return { error: '每次最多选择 8 个站点。' };
  if (!Number.isFinite(limit) || limit < 0 || !Number.isFinite(speed) || speed <= 0 ||
      !Number.isInteger(buffer) || buffer < 0 || !Number.isFinite(detour) || detour < 1) {
    return { error: '请核对可用时间、步速、集合时间及绕行系数。' };
  }
  if (points.some(p => !Array.isArray(p) || !Number.isFinite(p[1]) ||
      !Number.isFinite(p[2]) || !Number.isInteger(p[3]) || p[3] < 1)) {
    return { error: '请核对每个站点的坐标与停留分钟数。' };
  }
  const indices = points.map((_, i) => i).filter(i => !points[i].closed);
  const conflict = points.find(p => p.must && p.closed);
  if (conflict) return { error: '必去站已暂停，请先取消必去或恢复该站。' };
  if (!indices.length) return { error: '没有可用的站点，请恢复或添加景点。' };

  const first = indices[0];
  const startMask = 1 << first;
  const required = indices.reduce((m, i) => points[i].must ? m | (1 << i) : m, startMask);
  const costs = points.map(a => points.map(b => routeLeg(a, b, speed, routes, buffer, detour)));

  // A state is uniquely identified by the set of selected sites and the last
  // site. All orders for that state have equal visit time and buffer count.
  const dp = Array.from({ length: 1 << points.length }, () => []);
  dp[startMask][first] = { ids: [first], time: points[first][3], transfer: 0, dist: 0 };
  let best;
  let minimum = Infinity;
  for (let mask = startMask; mask < dp.length; mask++) {
    for (const last of indices) {
      const prev = dp[mask][last];
      if (!prev) continue;
      if ((mask & required) === required) {
        minimum = Math.min(minimum, prev.time);
        if (prev.time <= limit && better(prev, best)) best = prev;
      }
      // Preserve over-budget states until a minimum feasible time is known.
      if (prev.time > limit && prev.time >= minimum) continue;
      for (const next of indices) {
        if (mask & (1 << next)) continue;
        const step = costs[last][next];
        const dest = dp[mask | (1 << next)];
        const candidate = {
          ids: [...prev.ids, next],
          time: prev.time + step.min + buffer + points[next][3],
          transfer: prev.transfer + step.min,
          dist: prev.dist + step.d,
        };
        if (better(candidate, dest[next])) dest[next] = candidate;
      }
    }
  }
  if (!best) {
    return { error: '起点与必去站至少需要 ' + minimum + ' 分钟，请增加时间或减少停留。', minimum };
  }
  const legs = best.ids.slice(1).map((to, i) => costs[best.ids[i]][to]);
  const bufferTotal = buffer * legs.length;
  return {
    ...best, legs, bufferTotal, minimum,
    stayTotal: best.time - best.transfer - bufferTotal,
    remaining: limit - best.time,
  };
}
