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
// Local equirectangular overview. Coordinates remain in the source reference
// frame. Only the separate AMap iframe can show actual streets and directions.
export function showAtlas($, readState, choose) {
  const plot = $('plot'),
    list = $('atlasList'),
    search = $('atlasSearch');
  const initial = readState();
  const origin = initial.pts[0] || initial.matches[0] || ['', 121, 31];
  const cos = Math.cos((origin[2] * Math.PI) / 180);
  const xy = (p) => [(p[1] - origin[1]) * cos, origin[2] - p[2]];
  const node = (tag, attributes, parent = plot) => {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, v] of Object.entries(attributes)) n.setAttribute(key, v);
    parent.append(n);
    return n;
  };
  let cx = 0,
    cy = 0,
    scale = 1,
    anchor;
  const project = (p) => {
    const [x, y] = xy(p);
    return [300 + (x - cx) * scale, 240 + (y - cy) * scale];
  };
  function fit(points) {
    const coords = (points.length ? points : [origin]).map(xy);
    const xs = coords.map((c) => c[0]),
      ys = coords.map((c) => c[1]);
    const l = Math.min(...xs),
      r = Math.max(...xs),
      t = Math.min(...ys),
      b = Math.max(...ys);
    cx = (l + r) / 2;
    cy = (t + b) / 2;
    scale = Math.min(540 / (r - l), 420 / (b - t), 120000);
    anchor = null;
    draw();
  }
  function draw() {
    const { matches, pts, ids } = readState();
    const needle = search.value.trim().toLowerCase();
    const candidates = matches.filter((p) => p[0].toLowerCase().includes(needle));
    const byDistance = (p) => {
      const [x, y] = xy(p);
      return Math.hypot(x - anchor[0], y - anchor[1]);
    };
    if (anchor) candidates.sort((a, b) => byDistance(a) - byDistance(b));
    plot.replaceChildren();
    const visible = (p) => {
      const [x, y] = project(p);
      return x >= 0 && x <= 600 && y >= 0 && y <= 480;
    };
    for (const p of candidates.filter(visible)) {
      const [x, y] = project(p);
      const dot = node('circle', { cx: x, cy: y, r: 5, class: 'pin' });
      node('title', {}, dot).textContent = p[0];
    }
    if (ids.length > 1)
      node('polyline', { points: ids.map((i) => project(pts[i]).join(',')).join(' '), class: 'trip' });
    pts.forEach((p, i) => {
      if (!visible(p)) return;
      const [x, y] = project(p),
        order = ids.indexOf(i);
      const dot = node('circle', { cx: x, cy: y, r: 12, class: order < 0 ? 'skipped' : 'chosen' });
      node('title', {}, dot).textContent = p[0];
      node('text', { x, y: y + 5 }).textContent = order < 0 ? '–' : String(order + 1);
    });
    if (anchor)
      node('circle', {
        cx: 300 + (anchor[0] - cx) * scale,
        cy: 240 + (anchor[1] - cy) * scale,
        r: 17,
        class: 'anchor',
      });
    $('zoomLabel').textContent = '图宽约 ' + ((600 * 111.2) / scale).toFixed(2) + ' km';
    $('fitChosen').disabled = !pts.length;
    $('atlasCount').textContent =
      pts.length +
      ' / 8 站 · ' +
      candidates.length +
      ' 处候选' +
      (anchor ? ' · 按与点按处的距离排序' : '');
    list.replaceChildren();
    if (!candidates.length) list.textContent = '没有匹配项，可关闭总览后调整筛选条件。';
    const fragment = document.createDocumentFragment();
    for (const p of candidates) {
      const b = document.createElement('button');
      b.textContent = '＋ ' + p[0];
      const note = document.createElement('small');
      note.textContent = p[4];
      b.append(note);
      b.disabled = pts.length >= 8;
      b.onclick = () => {
        choose(p);
        draw();
      };
      fragment.append(b);
    }
    list.append(fragment);
    list.scrollTop = 0;
    $('atlasTip').textContent =
      pts.length >= 8
        ? '已选满 8 站，请先关闭总览并移除不需要的站。'
        : '点图可查看就近候选，再点击列表加站。同一坐标只能选一站。类别、来源和开放筛选沿用主界面设置。';
  }
  function zoom(factor) {
    if (anchor) [cx, cy] = anchor;
    scale = Math.max(10, Math.min(500000, scale * factor));
    draw();
  }
  plot.onclick = (e) => {
    const ctm = plot.getScreenCTM();
    if (!ctm) return;
    const { x, y } = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    anchor = [cx + (x - 300) / scale, cy + (y - 240) / scale];
    draw();
  };
  $('zoomIn').onclick = () => zoom(2);
  $('zoomOut').onclick = () => zoom(0.5);
  $('fit').onclick = () => {
    const { matches, pts } = readState();
    fit([...matches, ...pts]);
  };
  $('fitChosen').onclick = () => fit(readState().pts);
  search.value = '';
  search.oninput = () => {
    const { matches, pts } = readState();
    const q = search.value.trim().toLowerCase();
    const subset = matches.filter((p) => p[0].toLowerCase().includes(q));
    if (!q) fit([...matches, ...pts]);
    else if (subset.length) fit(subset);
    else draw();
  };
  $('atlas').showModal();
  $('fit').onclick();
}
