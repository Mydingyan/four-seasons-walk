import test from 'node:test';
import assert from 'node:assert/strict';
import { walks } from '../public/data/walks.js';
import { matchWalk, plan, valid } from '../public/core/engine.js';

const streets = ['思南路', '甜爱路', '山阴路', '安福路', '淮海路', '杨浦滨江'];
const seasonal = ['顾村公园', '世纪公园'];

test('Shanghai street and garden routes are identifiable, sourced and feasible', () => {
  for (const name of [...streets, ...seasonal]) {
    const w = matchWalk('上海' + name, walks).w;
    assert.ok(w.name.startsWith(name), name);
    assert.equal(w.city, '上海');
    assert.equal(w.kind, 'walk');
    assert.ok(valid(w), name);
    assert.match(w.source, /^https:\/\/[\w.-]+\.gov\.cn\//);
    assert.ok(w.points.length >= 4 && w.points.length <= 5);
    if (seasonal.includes(name)) assert.match(w.tip, /不保证/);
    const full = plan(w.points, w.budget, 4.5, {}, {buffer:w.buffer});
    assert.equal(full.ids.length, w.points.length, name);
    assert.ok(full.time <= w.budget);
    const points = structuredClone(w.points);
    points[1].closed = true;
    const rerouted = plan(points, w.budget, 4.5, {}, {buffer:w.buffer});
    assert.ok(!rerouted.ids.includes(1));
    assert.equal(rerouted.ids.length, points.length - 1, name);
  }
});

test('interest prompts resolve to the intended district without replacing older walks', () => {
  for (const [query, name] of [
    ['上海春日赏花', '顾村公园'], ['上海春天赏樱', '顾村公园'],
    ['上海秋日彩叶', '世纪公园'], ['上海看话剧', '安福路'],
    ['上海春天去武康路赏花', '武康路'], ['上海周公馆', '黄浦 · 故居与出版'],
    ['上海鲁迅故居', '虹口'], ['上海秋天看梧桐带爸妈走两小时', '衡山路'],
  ]) assert.ok(matchWalk(query, walks).w.name.startsWith(name), query);
});
