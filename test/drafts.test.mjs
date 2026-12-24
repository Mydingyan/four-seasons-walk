import test from 'node:test';
import assert from 'node:assert/strict';
import { walks } from '../public/data/walks.js';
import { makeDraft, validDraft } from '../public/ui/drafts.js';
test('local drafts preserve visit settings without cached route times', () => {
  const w = walks[0], pts = structuredClone(w.points);
  pts[0].must = true;
  pts[1].closed = true;
  const controls = { start:'10:20', budget:'70', speed:'3', detour:'1.2', buffer:5 };
  const d = JSON.parse(JSON.stringify(makeDraft(w,pts,controls)));
  assert.ok(validDraft(d));
  assert.deepEqual(d.required,[0]);
  assert.deepEqual(d.paused,[1]);
  assert.equal(d.budget,70);
  for (const bad of [{points:[]}, {required:[99]}, {speed:'0'}, {start:''}, {detour:'2'}]) {
    assert.equal(validDraft({...d,...bad}),false);
  }
});