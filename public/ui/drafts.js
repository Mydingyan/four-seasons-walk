import {valid} from '../core/theme.js';

// Only an explicit save persists a plan. Never reuse old network times as fresh ones.
const shelfKey = 'four-seasons-walk:drafts:v1';

export function makeDraft(theme, points, controls) {
  const draft = {
    theme,
    saved: Date.now(),
    points: points.map(p => p.slice(0, 5)),
    required: points.flatMap((p, i) => p.must ? [i] : []),
    paused: points.flatMap((p, i) => p.closed ? [i] : []),
    start: controls.start, speed: String(controls.speed), detour: String(controls.detour),
    budget: +controls.budget, buffer: +controls.buffer
  };
  if (!validDraft(draft)) throw Error('请检查站点与时间设置，至少保留两个候选点。');
  return draft;
}

export function validDraft(d) {
  if (!d || !Number.isSafeInteger(d.saved) || !valid(d.theme) ||
      !['3','4.5','5.5'].includes(d.speed) || !['1.2','1.35','1.5','1.8'].includes(d.detour)) return false;
  return [d.paused, d.required].every(list => Array.isArray(list) &&
    valid({...d.theme, points:d.points, must:list, start:d.start, budget:d.budget, buffer:d.buffer}));
}

export function attachDrafts({$, current, restore}) {
  function readShelf() {
    const items = JSON.parse(localStorage.getItem(shelfKey) || '[]');
    if (!Array.isArray(items) || !items.every(validDraft)) throw Error('请检查存档格式。');
    return items;
  }
  const fail = () => { $('draftStatus').textContent = '当前浏览器无法读写存档，请导出文字行程。'; };
  function list() {
    const root = $('trips');
    root.replaceChildren();
    try {
      const items = readShelf();
      for (const d of items) {
        const item = document.createElement('div');
        item.className = 'draft-row';
        const open = document.createElement('button');
        open.textContent = d.theme.city + ' / ' + d.theme.name + '　' + d.budget + ' 分钟 · ' +
          d.points.length + ' 个候选点\n' + new Date(d.saved).toLocaleString('zh-CN');
        open.onclick = () => {
          restore(d);
          $('shelf').close();
        };
        const remove = document.createElement('button');
        remove.textContent = '删除';
        remove.onclick = () => {
          if (!confirm('删除这份行程存档？')) return;
          try {
            localStorage.setItem(shelfKey, JSON.stringify(readShelf().filter(x => x.saved !== d.saved)));
            $('draftStatus').textContent = '已删除。';
            list();
          } catch { fail(); }
        };
        item.append(open, remove);
        root.append(item);
      }
      if (!items.length) root.textContent = '尚未保存行程。';
    } catch { fail(); }
  }
  $('drafts').onclick = () => {
    $('draftStatus').textContent = '';
    list();
    $('shelf').showModal();
  };
  $('storeTrip').onclick = () => {
    let d;
    try { d = current(); }
    catch (e) { $('draftStatus').textContent = e.message; return; }
    try {
      const items = readShelf();
      if (items.length >= 12) {
        $('draftStatus').textContent = '已存满 12 份，请先删除不需要的行程。';
        return;
      }
      localStorage.setItem(shelfKey, JSON.stringify([d,...items]));
      $('draftStatus').textContent = '已保存，点击下方行程可继续编辑。';
      list();
    } catch { fail(); }
  };
}
