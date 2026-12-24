import test from 'node:test';
import assert from 'node:assert/strict';
import { discover } from '../public/core/discover.js';
import { metres, plan, spot } from '../public/core/routing.js';
import { walks } from '../public/data/walks.js';

const p = (name, dx = 0, stay = 10, note = '虹口区') => [name, 121.48 + dx, 31.26, stay, note];
const site = (name, dx = 0, other = {}) => ({
  name,
  lng: 121.48 + dx,
  lat: 31.26,
  src: 'catalog',
  type: '革命旧址',
  dist: '虹口区',
  ...other,
});
const all = (r) => r.points.concat(r.reserve);

test('public themes alone support both district studies within reach and budget', () => {
  for (const [district, topic] of [
    ['虹口区', '文学出版'],
    ['黄浦区', '建党初心'],
  ]) {
    const r = discover({ walks, kind: 'red', district, topic, buffer: 5 });
    assert.ok(r.points.length >= 2);
    assert.ok(r.reserve.length > 0 && r.reserve.length <= 2);
    assert.ok(all(r).every((q) => q[4].includes('主题选点') && metres(q, r.points[0]) <= 1800));
    assert.equal(plan(r.points, 120, 4.5, {}, { buffer: 5 }).ids.length, r.points.length);
    assert.doesNotMatch(JSON.stringify(all(r)), /平民女校|中共二大|上海毛泽东旧居/);
  }
});

test('catalogue combines district, topic, group, closure, source and radius without irrelevant fillers', () => {
  const sites = [
    site('鲁迅书店', 0.001),
    site('班级出版社', 0.002, { st: '需单位/校园许可' }),
    site('古代城楼', 0.003),
    site('别区出版社', 0.004, { dist: '黄浦区' }),
    site('很远的出版社', 0.03),
    site('闭馆出版社', 0.005, { st: '暂停开放' }),
    site('位置存疑出版社', 0.002, { weak: 1 }),
    site('鲁迅书店', 0.002),
    site('同址出版社', 0.001),
  ];
  const r = discover({
    kind: 'red',
    district: '虹口',
    topic: '文学出版',
    audience: '亲子',
    sites,
    anchor: p('地铁口'),
    online: [p('西本愿寺旧址', 0.005), p('左联纪念馆（暂停开放）', 0.006)],
  });
  assert.deepEqual(
    r.points.map((q) => q[0]),
    ['地铁口', '鲁迅书店'],
  );
  assert.match(r.warning, /名录坐标/);
  assert.equal(r.count, 1);
});

test('red discovery excludes isolated and weak catalogue records and non-red online matches', () => {
  const sites = Array.from({ length: 12 }, (_, i) => site('普通校舍' + i, 0.0007 * i));
  sites.push(site('鲁迅故居陈列展', 0.23));
  const r = discover({ sites, kind: 'red', topic: '文学出版', district: '虹口区' });
  assert.deepEqual(r.points, []);
  assert.match(r.warning, /未找到/);
  const filtered = discover({
    kind: 'red',
    online: [p('西本愿寺旧址'), p('中共四大纪念馆', 0.001), p('抗战主题馆', 0.002)],
  });
  assert.equal(filtered.count, 2);
  assert.ok(filtered.points.every((q) => q[4].includes('高德在线')));
});

test('anchored city walk preserves required point and prioritizes interests over incidental stops', () => {
  const anchor = p('集合点');
  const required = p('必到图书馆', 0.001);
  const online = [
    p('停车场', 0.003),
    p('春风咖啡', 0.004, 25),
    p('小公园', 0.0013, 8),
    p('冬日咖啡(暂不开放)', 0.0014),
  ];
  const before = structuredClone(online);
  const r = discover({ online, anchor, required, topic: '咖啡美食', budget: 56 });
  assert.equal(r.points[0][0], anchor[0]);
  assert.equal(r.points[r.must[0]][0], required[0]);
  assert.ok(r.points.some((q) => q[0] === '春风咖啡'));
  assert.match(r.warning, /必去点/);
  assert.deepEqual(online, before);
  assert.doesNotMatch(JSON.stringify(all(r)), /停车场|暂不开放/);
  const same = discover({ online, anchor, required: anchor });
  assert.deepEqual(same.must, [0]);
});

test('mandatory conflicts are explicit and each transfer consumes its own buffer', () => {
  const anchor = p('出发');
  const required = p('终点', 0.0001);
  const full = discover({ anchor, required, budget: 26, buffer: 5 });
  assert.deepEqual(full.must, [1]);
  assert.equal(full.points.length, 2);
  for (const [args, msg] of [
    [{ budget: 25, buffer: 5 }, /26/],
    [{ required: p('终点', 0.1) }, /半径/],
    [{ required: p('终点（暂停开放）', 0.001) }, /暂停/],
    [{ district: '黄浦区' }, /区域/],
    [{ required: p('同址') }, /同名或同坐标/],
    [{ buffer: -1 }, /集合/],
  ]) {
    const r = discover({ anchor, required, ...args });
    assert.deepEqual(r.points, []);
    assert.match(r.warning, msg);
  }
});

test('seasonal autumn walks support deterministic changes and cap distinct candidates at eight', () => {
  const autumn = discover({ walks, season: '秋', topic: '秋叶' });
  assert.ok(autumn.points.some((q) => /公园/.test(q[0])));
  assert.doesNotMatch(JSON.stringify(autumn.points), /樱花|武康大楼/);
  const online = Array.from({ length: 16 }, (_, i) => p('公园' + i, i * 0.0004));
  const props = { online, budget: 720, radius: 900, anchor: p('起点', -0.0002), topic: '公园绿地' };
  const alt = discover({ ...props, variant: 1 });
  assert.deepEqual(alt, discover({ ...props, variant: 1 }));
  assert.notDeepEqual(alt.points, discover(props).points);
  assert.equal(all(alt).length, 8);
  assert.equal(new Set(all(alt).map(spot)).size, 8);
});

test('city filter isolates optional Shanghai catalogue and permits an unfamiliar city near an online anchor', () => {
  const r = discover({ walks, kind: 'red', city: '杭州', sites: [site('上海纪念馆')] });
  assert.equal(r.count, 0);
  const newCity = discover({
    walks,
    city: '苏州',
    anchor: ['起点', 120.61, 31.31, 10, '集合'],
    online: [['园林', 120.612, 31.31, 20, '姑苏区']],
  });
  assert.equal(newCity.points.length, 2);
});
