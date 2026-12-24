import test from 'node:test';
import assert from 'node:assert/strict';
import { attachPoster, posterText } from '../public/ui/poster.js';
import { fit, project, markersURL, walkURL } from '../public/ui/mapkit.js';

const route = {
  walk: { name: '上海 · 记忆', city: '上海', season: '四季', kind: 'red' },
  start: '23:45',
  end: '00:40',
  buffer: 2,
  total: 55,
  speed: 4.5,
  web: true,
  points: [
    ['甲站', 121.4, 31.21, 10, '私人备注'],
    ['乙站', 121.41, 31.21, 12, '私人备注'],
    ['丙站', 121.42, 31.21, 10, '私人备注'],
  ],
  legs: [
    {
      min: 8,
      buffer: 2,
      d: 500,
      src: '高德 15:24',
      path: [
        [121.4, 31.21],
        [121.41, 31.215],
        [121.41, 31.21],
      ],
    },
    { min: 11, buffer: 2, d: 720, src: '估算', distanceEstimated: true },
  ],
};

test('poster text links to selected places and directed legs, handles midnight, omits notes and estimated metres', () => {
  const text = posterText(route, markersURL, walkURL);
  assert.match(text, /23:45 至 次日 00:40/);
  assert.match(text, /次日 00:05 乙站/);
  assert.match(text, /次日 00:30 丙站/);
  assert.match(text, /500 米/);
  assert.doesNotMatch(text, /720 米|私人备注/);
  assert.equal(text.split('\n').filter((s) => s.startsWith('https:')).length, 3);
  assert.ok(text.includes(markersURL(route.points)));
  assert.ok(text.includes(walkURL(...route.points)));
  const invalid = posterText(
    route,
    () => 'https://example.org',
    () => 'https://restapi.amap.com/demo?key=test',
  );
  assert.doesNotMatch(invalid, /https:/);
});
test('a single stop has one link and zero walking legs', () => {
  const one = { ...route, points: route.points.slice(0, 1), legs: [], total: 10 };
  const text = posterText(one, markersURL, walkURL);
  assert.match(text, /23:45 至 23:55/);
  assert.ok(text.includes(markersURL(one.points)));
  assert.doesNotMatch(text, /navigation/);
});

// Emulate just the drawing and UI boundary. Native canvases and shares are
// browser features. This harness never writes the clipboard or opens a link.
function setup(t) {
  const calls = [];
  const canvases = [];
  const ctx = new Proxy(
    { measureText: (s) => ({ width: [...s].length * 36 }) },
    {
      get(target, key) {
        return target[key] ?? ((...args) => calls.push([key, ...args]));
      },
    },
  );
  class Node {
    children = [];
    style = {};
    textContent = '';
    constructor(tag) {
      this.tag = tag;
      if (tag === 'canvas') canvases.push(this);
    }
    append(node) {
      this.children.push(node);
    }
    setAttribute() {}
    focus() {}
    select() {this.selected=true;}
    showModal() {
      this.open = true;
    }
    close() {
      this.open = false;
      this.onclose?.();
    }
    remove() {}
    getContext() {
      return ctx;
    }
    toBlob(resolve, type) {
      resolve(new Blob(['mock'], { type }));
    }
    find(tag) {
      return [this, ...this.children.flatMap((c) => c.find(tag))].filter((n) => !tag || n.tag === tag);
    }
  }
  const body = new Node('body');
  const oldDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const oldNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const nav = {
    canShare: ({ files }) => files?.[0]?.type === 'image/png',
    share: async (payload) => calls.push(['share', payload.url ?? payload.files[0].type]),
    clipboard: { writeText: async (value) => calls.push(['copy', value]) },
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { body, createElement: (tag) => new Node(tag) },
  });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: nav });
  t.after(() => {
    if (oldDoc) Object.defineProperty(globalThis, 'document', oldDoc);
    else delete globalThis.document;
    if (oldNav) Object.defineProperty(globalThis, 'navigator', oldNav);
    else delete globalThis.navigator;
  });
  const poster = new Node('button');
  return {
    body,
    calls,
    canvases,
    open: async (read, base) => {
      attachPoster({
        $: (id) => (id === 'poster' ? poster : null),
        read,
        fit,
        project,
        base,
        markersURL,
        walkURL,
      });
      await poster.onclick();
      return body.find('dialog').at(-1);
    },
  };
}

test('poster preview preserves all base pixels, labels actual and schematic legs, and requires a share action', async (t) => {
  const { open, calls, canvases } = setup(t);
  const image = {};
  const dialog = await open(
    () => route,
    async (view) => {
      assert.equal(view.w, 960);
      assert.equal(view.h, 560);
      return image;
    },
  );
  assert.equal(canvases.length, 1);
  assert.equal(canvases[0].width, 1080);
  assert.deepEqual(
    calls.find(([op]) => op === 'drawImage'),
    ['drawImage', image, 0, 0, 960, 560],
  );
  assert.ok(calls.some(([op, , y, w, h]) => op === 'rect' && y === 0 && w === 960 && h === 500));
  const labels = calls
    .filter(([op]) => op === 'fillText')
    .map(([, s]) => s)
    .join('\n');
  assert.match(labels, /高德步行路线/);
  assert.match(labels, /站间示意/);
  assert.match(labels, /预计 次日 00:40 结束/);
  assert.doesNotMatch(labels, /私人备注/);
  assert.ok(!calls.some(([op]) => ['copy', 'share'].includes(op)));
  const btn = (label) => dialog.find('button').find((b) => b.textContent === label);
  assert.equal(btn('保存 PNG').disabled, false);
  await btn('复制行程和高德链接').onclick();
  assert.equal(calls.at(-1)[1], posterText(route, markersURL, walkURL));
  await btn('系统分享图片').onclick();
  assert.deepEqual(calls.at(-1), ['share', 'image/png']);
  dialog.close();
});

test('offline mode skips map requests and a failed map fetch also produces a labelled diagram', async (t) => {
  const { open, calls } = setup(t);
  let n = 0;
  const base = async () => {
    n++;
    throw Error('Unavailable');
  };
  for (const web of [false, true]) {
    const dialog = await open(() => ({ ...route, web }), base);
    assert.equal(n, Number(web));
    assert.equal(dialog.find('img')[0].style.display, 'block');
    assert.match(dialog.find('p')[0].textContent, /示意图/);
    dialog.close();
  }
  assert.ok(!calls.some(([op]) => op === 'drawImage'));
});

test('closing the preview before the map resolves cancels the visible result', async (t) => {
  const { open, body } = setup(t);
  let finish;
  const pending = open(
    () => route,
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const dialog = body.find('dialog')[0];
  dialog.close();
  finish({});
  await pending;
  assert.equal(dialog.find('img')[0].src, undefined);
});

test('offline map sharing sends just the itinerary pins and allows manual link copying',async t=>{
  const {open,calls}=setup(t);
  const dialog=await open(()=>({...route,web:false}));
  const button=label=>dialog.find('button').find(b=>b.textContent===label);
  const expected=markersURL(route.points);
  assert.equal(dialog.find('a')[0].href,expected);
  await button('复制地图链接').onclick();
  assert.deepEqual(calls.at(-1),['copy',expected]);
  await button('系统分享地图').onclick();
  assert.deepEqual(calls.at(-1),['share',expected]);
  navigator.clipboard=undefined;
  await button('地图链接已复制').onclick();
  assert.equal(dialog.find('textarea').find(el=>el.selected).value,expected);
  dialog.close();
});
