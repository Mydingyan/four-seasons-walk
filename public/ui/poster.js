import { routeLines } from './mapkit.js';
import { themeColors } from './seasons.js';

// Work only with the chosen stops. Free-form notes, search terms, draft metadata
// and the map request URL have no place on a shared itinerary.
function posterLabel(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim();
}
function posterTime(minutes) {
  const number = (n) => String(n).padStart(2, '0');
  return (
    (minutes >= 1440 ? '次日 ' : '') + number(Math.floor(minutes / 60) % 24) + ':' + number(minutes % 60)
  );
}
function posterRows({ points, legs, start, buffer }) {
  const [h, m] = start.split(':').map(Number);
  let t = h * 60 + m;
  return points.map(([name, , , stay], i) => {
    const time = posterTime(t),
      leg = legs[i];
    t += stay;
    const from = posterTime(t);
    let onward = '';
    if (leg) {
      const extra = Number(leg.buffer ?? buffer ?? 0);
      t += leg.min + extra;
      const metres =
        leg.d > 0 && !leg.distanceEstimated && leg.src !== '估算'
          ? ' · ' + Math.round(leg.d) + ' 米'
          : '';
      onward =
        '步行 ' +
        leg.min +
        ' 分钟' +
        metres +
        (extra ? ' · 集合 ' + extra + ' 分钟' : '') +
        ' · ' +
        posterLabel(leg.src || '估算');
    }
    return { time, name: posterLabel(name), stay, from, onward };
  });
}
function posterLink(link) {
  try {
    const u = new URL(link);
    if (u.protocol !== 'https:' || !/(^|\.)amap\.com$/i.test(u.hostname) || u.username || u.password)
      return '';
    for (const key of u.searchParams.keys()) if (/key|secret|token|signature/i.test(key)) return '';
    return u.href;
  } catch {
    return '';
  }
}
export function posterText(data, markersURL, walkURL) {
  const { walk, points, start, total } = data;
  const rows = posterRows(data);
  const content = [
    '四季漫步 · ' + posterLabel(walk.city) + ' / ' + posterLabel(walk.name),
    start + ' 至 ' + rows.at(-1).from + ' · ' + points.length + ' 站 · 约 ' + total + ' 分钟',
    ...rows.map((row, i) => i + 1 + '. ' + row.time + ' ' + row.name + '（停留 ' + row.stay + ' 分钟）'),
  ];
  const overview = posterLink(markersURL(points));
  if (overview) content.push('', '高德点位总览', overview);
  rows.slice(0, -1).forEach((row, i) => {
    const link = posterLink(walkURL(points[i], points[i + 1]));
    if (link) content.push('', i + 1 + ' → ' + (i + 2) + '　' + row.onward, link);
  });
  content.push('', '出发前请核实开放、预约及道路情况。');
  return content.join('\n');
}

const posterMapWidth = 960,
  posterMapHeight = 560;
const posterFont = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';
function posterType(ctx, size, weight = 400) {
  ctx.font = weight + ' ' + size + 'px ' + posterFont;
}
function posterWrite(ctx, text, x, y, size, color, weight = 400, align = 'left', max = 960) {
  posterType(ctx, size, weight);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y, max);
}
function posterWrap(ctx, text, size, max) {
  posterType(ctx, size, 700);
  const lines = [''];
  for (const c of text) {
    if (ctx.measureText(lines.at(-1) + c).width > max) lines.push(c);
    else lines[lines.length - 1] += c;
  }
  return lines;
}
function posterDot(ctx, x, y, r, fill) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 2 * Math.PI);
  ctx.fillStyle = fill;
  ctx.fill();
}
function posterLine(ctx, points, width, color, dash = []) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i]);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(dash);
  ctx.stroke();
  ctx.setLineDash([]);
}

// Keep close neighbours legible while leaving a leader to their actual pin.
function posterPins(positions) {
  const occupied = [];
  return positions.map(([x, y]) => {
    for (let r = 0; r <= 240; r += 52) {
      for (let n = 0; n < 16; n++) {
        const a = (Math.PI * n) / 8;
        const u = x + Math.cos(a) * r,
          v = y + Math.sin(a) * r;
        if (u < 30 || v < 30 || u > posterMapWidth - 30 || v > posterMapHeight - 90) continue;
        if (occupied.some(([ox, oy]) => Math.hypot(u - ox, v - oy) < 50)) continue;
        occupied.push([u, v]);
        return [u, v];
      }
    }
    return [x, y];
  });
}
function posterMap(ctx, map, palette, view, project, points, paths) {
  const w = posterMapWidth,
    h = posterMapHeight,
    px = (p) => project(p, view);
  ctx.save();
  if (map) {
    // Always draw the entire source, including the provider's attribution.
    ctx.drawImage(map, 0, 0, w, h);
  } else {
    ctx.fillStyle = palette.paper;
    ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 48)
      posterLine(
        ctx,
        [
          [x, 0],
          [x, h],
        ],
        1.6,
        palette.pale,
      );
    for (let y = 0; y < h; y += 48)
      posterLine(
        ctx,
        [
          [0, y],
          [w, y],
        ],
        1.6,
        palette.pale,
      );
    posterWrite(ctx, '↑ 北', 30, 36, 24, palette.deep, 600);
    posterWrite(ctx, '坐标示意图  /  道路请查高德地图', w - 24, h - 30, 23, palette.deep, 500, 'right');
  }
  // All overlays, including displaced labels and leader lines, are clipped
  // before the bottom area reserved for the AMap logo and approval number.
  ctx.beginPath();
  ctx.rect(0, 0, w, h - 60);
  ctx.clip();
  const positions = points.map(px);
  routeLines(points,paths.map(path=>({path}))).forEach(({coords,road}) => {
    const line = coords.map(px);
    const dash = road ? [] : [15, 15];
    posterLine(ctx, line, 12, '#ffffff', dash);
    posterLine(ctx, line, 7, palette.accent, dash);
  });
  const pins = posterPins(positions);
  pins.forEach(([x, y], i) => {
    const [u, v] = positions[i];
    if (x !== u || y !== v) {
      posterLine(
        ctx,
        [
          [x, y],
          [u, v],
        ],
        5,
        '#fff',
      );
      posterLine(
        ctx,
        [
          [x, y],
          [u, v],
        ],
        2,
        palette.deep,
      );
      posterDot(ctx, u, v, 5, palette.deep);
    }
  });
  pins.forEach(([x, y], i) => {
    posterDot(ctx, x, y, 24, '#ffffff');
    posterDot(ctx, x, y, 20, i === 0 ? palette.deep : palette.accent);
    posterWrite(ctx, String(i + 1), x, y + 1, 26, '#ffffff', 700, 'center');
  });
  ctx.restore();
}
function posterDraw(canvas, data, image, view, project, coords, paths) {
  const { walk, points, legs, total, start } = data;
  const c = themeColors(walk);
  const ctx = canvas.getContext('2d');
  const title = posterWrap(ctx, posterLabel(walk.name), 59, 958);
  const rows = posterRows(data).map((r) => ({ ...r, lines: posterWrap(ctx, r.name, 35, 562) }));
  const top = 254 + (title.length - 1) * 72;
  let y = top + posterMapHeight + 152;
  rows.forEach((r) => {
    r.y = y;
    y += (r.onward ? 124 : 82) + (r.lines.length - 1) * 44;
  });
  canvas.width = 1080;
  canvas.height = y + 118;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = c.paper;
  ctx.fillRect(0, 0, 1080, top + 34);
  ctx.fillStyle = c.accent;
  ctx.fillRect(0, 0, 1080, 11);
  // The four petals echo the app mark and keep the title clear on narrow screens.
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.translate(84, 61);
    ctx.rotate((i * Math.PI) / 2);
    ctx.fillStyle = i === 2 ? c.sun : c.accent;
    ctx.beginPath();
    ctx.moveTo(2, 2);
    ctx.quadraticCurveTo(2, 22, 22, 22);
    ctx.quadraticCurveTo(22, 2, 2, 2);
    ctx.fill();
    ctx.restore();
  }
  posterWrite(ctx, '四季漫步', 124, 62, 32, c.deep, 700);
  const kind =
    walk.kind === 'red' ? '红色研学' : walk.season === '四季' ? '四季街区' : walk.season + '日漫游';
  posterWrite(ctx, posterLabel(walk.city) + '   /   ' + kind, 1020, 62, 27, c.accent, 600, 'right', 660);
  title.forEach((line, i) => posterWrite(ctx, line, 60, 135 + i * 72, 59, c.deep, 700));
  posterWrite(ctx, start + '  —  ' + rows.at(-1).from, 60, top - 46, 34, c.deep, 700);
  const transfer = legs.reduce((sum, l) => sum + l.min, 0);
  posterWrite(
    ctx,
    points.length + ' 站    /    步行 ' + transfer + ' 分钟    /    全程约 ' + total + ' 分钟',
    1020,
    top - 46,
    27,
    c.deep,
    500,
    'right',
    584,
  );
  ctx.save();
  ctx.translate(60, top);
  posterMap(ctx, image, c, view, project, coords, paths);
  ctx.restore();
  const legend = top + posterMapHeight + 44;
  const solid = paths.filter(Boolean).length;
  let x = 60;
  if (solid) {
    posterLine(
      ctx,
      [
        [x, legend],
        [x + 58, legend],
      ],
      6,
      c.accent,
    );
    posterWrite(ctx, '高德步行路线', x + 77, legend, 25, c.deep, 500);
    x += 280;
  }
  if (routeLines(coords,paths.map(path=>({path}))).some(line=>!line.road)) {
    posterLine(
      ctx,
      [
        [x, legend],
        [x + 58, legend],
      ],
      6,
      c.accent,
      [11, 12],
    );
    posterWrite(ctx, '站间示意或接驳', x + 77, legend, 25, c.deep, 500);
  }
  if (!paths.length) posterWrite(ctx, '单站游览', 60, legend, 25, c.deep, 500);
  posterWrite(
    ctx,
    image ? '高德地图底图' : '无底图 · 上北下南',
    1020,
    legend,
    23,
    '#535e5b',
    500,
    'right',
  );
  posterLine(
    ctx,
    [
      [60, legend + 46],
      [1020, legend + 46],
    ],
    3,
    c.pale,
  );
  rows.forEach((r, i) => {
    const { y } = r;
    if (r.onward)
      posterLine(
        ctx,
        [
          [87, y],
          [87, rows[i + 1].y],
        ],
        6,
        c.pale,
      );
    posterDot(ctx, 87, y, 25, c.accent);
    posterWrite(ctx, String(i + 1), 87, y + 1, 29, '#fff', 700, 'center');
    posterWrite(ctx, r.time, 134, y, 30, c.deep, 700, 'left', 146);
    r.lines.forEach((line, j) => posterWrite(ctx, line, 298, y + 44 * j, 35, '#172f30', 700));
    posterWrite(ctx, '停留 ' + r.stay + ' 分', 1020, y, 25, c.deep, 500, 'right', 134);
    if (r.onward)
      posterWrite(
        ctx,
        r.onward,
        298,
        y + 53 + (r.lines.length - 1) * 44,
        26,
        '#4d605d',
        500,
        'left',
        720,
      );
  });
  ctx.fillStyle = c.paper;
  ctx.fillRect(0, y - 8, 1080, 126);
  posterWrite(ctx, '预计 ' + rows.at(-1).from + ' 结束', 60, y + 29, 28, c.deep, 700);
  posterWrite(
    ctx,
    '步行时间仅供参考，未计返程与排队。出发前请核实开放、预约和现场交通。',
    60,
    y + 78,
    24,
    '#465b58',
    400,
  );
}
function posterPNG(canvas) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('PNG'))), 'image/png'),
  );
}
async function posterRender(data, { fit, base, project }) {
  const points = data.points.map((p) => p.slice(1, 3));
  const paths = data.legs.map(({ path }) =>
    Array.isArray(path) &&
    path.length > 1 &&
    path.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))
      ? path
      : null,
  );
  const view = fit([...points, ...paths.filter(Boolean).flat()], posterMapWidth, posterMapHeight, 94);
  const render = async (image) => {
    const canvas = document.createElement('canvas');
    posterDraw(canvas, data, image, view, project, points, paths);
    return { blob: await posterPNG(canvas), hasMap: !!image };
  };
  if (data.web) {
    try {
      return await render(await base(view));
    } catch {
      // A blocked or cross-origin image can taint a canvas. Start with a new one.
    }
  }
  return render(null);
}

function posterElement(tag, parent, text = '', style = '') {
  const el = document.createElement(tag);
  el.style.cssText = style;
  if (text) el.textContent = text;
  parent.append(el);
  return el;
}

export function attachPoster({ $, read, base, project, fit, markersURL, walkURL, loadRoads }) {
  $('poster').onclick = async () => {
    const data = read();
    const dialog = posterElement(
      'dialog',
      document.body,
      '',
      'width:min(96vw,690px);max-height:94dvh;padding:16px;overflow:auto',
    );
    dialog.setAttribute('aria-label', '分享路线图');
    const bar = posterElement(
      'div',
      dialog,
      '',
      'display:flex;align-items:center;justify-content:space-between;gap:8px',
    );
    posterElement('h2', bar, '分享地图 · '+(data?.points?.length||0)+' 站');
    const close = posterElement('button', bar, '关闭 ×');
    close.onclick = () => dialog.close();
    const status = posterElement(
      'p',
      dialog,
      '正在生成路线图…',
      'font-size:13px;margin:9px 0;color:var(--deep)',
    );
    status.setAttribute('role', 'status');
    let url;
    dialog.onclose = () => {
      if (url) URL.revokeObjectURL(url);
      dialog.remove();
    };
    dialog.showModal();
    if (!data?.points?.length || data.legs?.length !== data.points.length - 1) {
      status.textContent = '请先完成一条可用的行程。';
      return;
    }
    const actions = posterElement('div', dialog, '', 'display:flex;gap:7px;flex-wrap:wrap');
    const overview = posterLink(markersURL(data.points));
    const hint=posterElement('small',dialog,'仅分享排入行程的地点。高德链接标出站点，PNG 含完整连线和时间表。','display:block;margin:8px 0');
    if (overview) {
      const mapCopy=posterElement('button',actions,'复制地图链接');
      mapCopy.className='primary';
      const link=posterElement('a',actions,'高德看站点 ↗','align-self:center');
      link.href=overview;
      link.target='_blank';
      link.rel='noopener noreferrer';
      mapCopy.onclick=async()=>{
        try {
          await navigator.clipboard.writeText(overview);
          mapCopy.textContent='地图链接已复制';
        } catch {
          const manual=posterElement('textarea',hint,'','display:block;width:100%;height:64px');
          manual.readOnly=true;
          manual.value=overview;
          manual.setAttribute('aria-label','高德地图链接');
          manual.focus();
          manual.select();
          mapCopy.textContent='已选中，请手动复制';
          mapCopy.onclick=()=>{manual.focus();manual.select();};
        }
      };
      if(typeof navigator.share==='function') {
        const share=posterElement('button',actions,'系统分享地图');
        share.onclick=async()=>{
          try { await navigator.share({title:'四季漫步 · '+data.points.length+' 站',url:overview}); }
          catch(e) { if(e.name!=='AbortError') share.textContent='请改用复制地图链接'; }
        };
      }
    }
    const save = posterElement('button', actions, '保存 PNG');
    save.className = 'primary';
    save.disabled = true;
    const copy = posterElement('button', actions, '复制行程和高德链接');
    const content = posterText(data, markersURL, walkURL);
    const details = posterElement('details', dialog, '', 'margin:4px 0 8px');
    posterElement('summary', details, '分享前请检查地点名称和位置，点此预览文字');
    const plain = posterElement(
      'textarea',
      details,
      '',
      'font-size:13px;height:155px;background:var(--paper);border:1px solid var(--line);padding:8px;overflow-wrap:anywhere',
    );
    plain.value = content;
    plain.readOnly = true;
    plain.setAttribute('aria-label', '待复制的行程和高德链接');
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(content);
        copy.textContent = '已复制行程和链接';
      } catch {
        details.open = true;
        plain.focus();
        plain.select();
        copy.textContent = '已选中文字，请手动复制';
      }
    };
    const preview = posterElement(
      'img',
      dialog,
      '',
      'display:block;width:100%;height:auto;border:1px solid var(--line)',
    );
    preview.alt = '行程时间线与点位编号预览';
    preview.style.display = 'none';
    try {
      if(data.web && loadRoads && data.legs.some(l=>!l.path?.length)) {
        await loadRoads(()=>dialog.open,text=>{status.textContent=text;});
        if(!dialog.open) return;
        status.textContent='正在生成路线图…';
      }
      const { blob, hasMap } = await posterRender(data, { base, fit, project });
      if (!dialog.open) return;
      status.textContent = hasMap
        ? '已保留高德底图与地图标识。转发前请核对行程。'
        : data.web
          ? '底图暂不可用，已生成坐标示意图。'
          : '已生成坐标示意图，联网校准可补充道路轨迹。';
      preview.src = url = URL.createObjectURL(blob);
      preview.style.display = 'block';
      const name = '四季漫步-' + posterLabel(data.walk.name).replace(/[\\/:*?"<>|]/g, '-') + '.png';
      save.disabled = false;
      save.onclick = () => {
        const a = document.createElement('a');
        a.download = name;
        a.href = url;
        a.click();
      };
      if (typeof File === 'function' && navigator.share && navigator.canShare) {
        const payload = { files: [new File([blob], name, { type: 'image/png' })] };
        if (navigator.canShare(payload)) {
          const send = posterElement('button', actions, '系统分享图片');
          send.onclick = async () => {
            try {
              await navigator.share(payload);
            } catch (e) {
              if (e.name !== 'AbortError') status.textContent = '当前系统无法分享图片，请先保存 PNG。';
            }
          };
        }
      }
    } catch {
      if (save.disabled) status.textContent = '生成图片失败，请复制行程文字和链接。';
    }
  };
}
