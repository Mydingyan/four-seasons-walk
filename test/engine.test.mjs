import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { plan, spot, pair, metres, valid, matchWalk, requestParams, classifyPace } from '../public/core/engine.js';
import { walks } from '../public/data/walks.js';

const template = JSON.parse(readFileSync(new URL('../public/data/example.json', import.meta.url), 'utf8'));
const make = n => Array.from({ length: n }, (_, i) =>
  ['站' + i, 121.42 + 0.001 * i, 31.21, 10, '核对站点']);

test('all built-ins and example satisfy import and budget invariants', () => {
  for (const w of [...walks, template]) {
    assert.ok(valid(w), w.name);
    for (const speed of [3, 4.5, 5.5]) {
      for (const limit of [15, 60, 120, 240, 720]) {
        const r = plan(w.points, limit, speed, {}, { buffer: 4 });
        if (r.error) {
          assert.ok(w.points[0][3] > limit, w.name);
          continue;
        }
        assert.equal(r.ids[0], 0);
        assert.equal(r.legs.length, r.ids.length - 1);
        assert.equal(r.ids.length, new Set(r.ids).size);
        assert.equal(r.bufferTotal, r.legs.length * 4);
        assert.equal(r.transfer, r.legs.reduce((s, leg) => s + leg.min, 0));
        assert.equal(r.stayTotal, r.ids.reduce((s, i) => s + w.points[i][3], 0));
        assert.equal(r.time, r.stayTotal + r.transfer + r.bufferTotal);
        assert.ok(r.time <= limit);
      }
    }
  }
});

test('reject malformed templates, duplicate points, invalid input and empty trips', () => {
  for (const bad of [null, { start: '24:00' }, { season: '雪' }, { budget: -15 },
    { points: make(9) }, { points: make(1) }, { points: [make(1)[0], make(1)[0]] }]) {
    assert.equal(valid(bad && { ...template, ...bad }), false);
  }
  assert.ok(plan([], 60, 3).error);
  assert.ok(plan(make(9), 60, 3).error);
  assert.ok(plan(make(2), 60, 0).error);
  assert.ok(plan(make(2), 60, 3, {}, { buffer: -1 }).error);
});

test('historical / measured times are directional; only estimates follow detour', () => {
  const [a, b] = make(2);
  assert.equal(spot(a), '121.42,31.21');
  assert.ok(metres(a,b) > 90 && metres(a,b) < 100);
  const routes = { [pair(a,b)]: { min: 13, d: 780, src: '高德历史' } };
  const r = plan([a,b], 38, 3, routes, { buffer: 5, detour: 1.7 });
  assert.equal(r.time, 38);
  assert.equal(r.transfer, 13);
  assert.equal(r.legs[0].src, '高德历史');
  assert.equal(r.legs[0].buffer, 5);
  assert.equal(r.dist, 780);
  const reverse = plan([b,a], 60, 3, routes, { detour: 1.7 });
  assert.equal(reverse.legs[0].src, '估算');
  assert.equal(reverse.dist, Math.round(metres(a,b) * 1.7));
  assert.ok(reverse.dist > plan([b,a], 60, 3).dist);
  assert.equal(plan([a,b], 60, 3, { [pair(a,b)]: { min: NaN } }).legs[0].src, '估算');
});

test('closed stops shift the start; hard must-visits disclose minimum time and conflicts', () => {
  const [a,b,c] = make(3);
  a.closed = true;
  c.must = true;
  const route = { [pair(b,c)]: { min: 3, d: 160, src: '手动校准' } };
  const full = plan([a,b,c], 28, 4.5, route, { buffer: 5 });
  assert.deepEqual(full.ids, [1,2]);
  assert.equal(full.remaining, 0);
  const short = plan([a,b,c], 27, 4.5, route, { buffer: 5 });
  assert.match(short.error, /28/);
  c.closed = true;
  assert.match(plan([a,b,c], 180, 3).error, /必去/);
  c.must = false;
  assert.equal(plan([a,b,c], 10, 3, route, { buffer: 5 }).bufferTotal, 0);
});

test('autumn family walk reproduces the original 120 and 70 minute scenarios', () => {
  const w = matchWalk('上海秋天看梧桐，带爸妈慢走两小时', walks).w;
  const points = w.points.map(p => [...p]);
  const full = plan(points, 120, 3);
  assert.equal(full.time, 94);
  const short = plan(points, 70, 3);
  assert.equal(short.time, 61);
  points[short.ids[1]].closed = true;
  assert.equal(plan(points, 70, 3).time, 45);
});

test('local intent handles named cities, seasonal themes, family pace and durations', () => {
  for (const [query, title] of [['虹口红色研学','虹口'], ['春天走武康路','武康路'],
    ['夏日河边拍照','苏州河'], ['秋季看梧桐','衡山路'], ['冬天室内看展','人民广场'],
    ['杭州西湖','西湖'], ['上海红途','红途上海']]) {
    assert.ok(matchWalk(query, walks).w.name.includes(title), query);
  }
  assert.equal(classifyPace('带爸妈去逛逛'), '3');
  assert.equal(classifyPace('健步走快速打卡'), '5.5');
  assert.equal(classifyPace('不赶时间'), '3');
  assert.equal(classifyPace('普通闲逛'), '4.5');
  assert.deepEqual(requestParams('上午九点半到下午三点'), {start:'09:30', budget:330});
  assert.deepEqual(requestParams('下午3点半，走两个半小时'), {start:'15:30', budget:150});
  assert.equal(requestParams('两小时二十分钟').budget, 140);
  assert.equal(requestParams('９：３０出发，１.５小时').budget, 90);
  assert.equal(requestParams('上午八点十五分出发').budget, 0);
});

// Independent oracle for directed travel costs, unequal stay times and ties.
test('eight-stop dynamic program agrees with full enumeration across budgets', () => {
  const points = make(8);
  points.forEach((p, i) => { p[3] = 3 + (i * 11) % 19; });
  points[4].must = true;
  const routes = {};
  points.forEach((a,i) => points.forEach((b,j) => {
    routes[pair(a,b)] = { min: 1 + (5*i+7*j)%12, d: 20 + (17*i+19*j)%113, src: '测试' };
  }));
  const options = [];
  function enumerate(ids, time, transfer, dist) {
    if (ids.includes(4)) options.push({ ids, time, transfer, dist });
    for (let j=1; j<8; j++) {
      if (ids.includes(j)) continue;
      const edge = routes[pair(points[ids.at(-1)],points[j])];
      enumerate([...ids,j], time + points[j][3] + edge.min + 4, transfer + edge.min, dist + edge.d);
    }
  }
  enumerate([0], points[0][3], 0, 0);
  options.sort((a,b) => b.ids.length-a.ids.length || a.transfer-b.transfer || a.dist-b.dist);
  for (let limit = 10; limit <= 220; limit += 7) {
    const expected = options.find(o => o.time <= limit);
    const actual = plan(points, limit, 3, routes, {buffer:4});
    if (expected) {
      assert.deepEqual(actual.ids, expected.ids);
      assert.equal(actual.time, expected.time);
    } else {
      assert.ok(actual.error);
      assert.equal(actual.minimum, Math.min(...options.map(o => o.time)));
    }
  }
});
