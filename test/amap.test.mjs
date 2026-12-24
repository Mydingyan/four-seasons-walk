import test from 'node:test';
import assert from 'node:assert/strict';
import { createAmap, ApiError } from '../server/amap.mjs';

test('walk response is normalized and key is never sent to output', async () => {
  const calls = [];
  const amap = createAmap({ key:'SECRET', dailyLimit:10, qps:100 }, async (url) => {
    calls.push(String(url));
    return { ok:true, json:async()=>({ status:'1', route:{ paths:[{distance:'394', duration:'330'}] } }) };
  });
  const result = await amap('walk', new URLSearchParams({ from:'121.48,31.26', to:'121.49,31.25' }));
  assert.deepEqual(result, { d:394, min:6 });
  assert.match(calls[0], /key=SECRET/);
});

test('invalid point and disabled key fail without upstream request', async () => {
  let called = false;
  const disabled = createAmap({ key:'', dailyLimit:2, qps:2 }, async()=>{ called=true; });
  await assert.rejects(() => disabled('walk', new URLSearchParams({ from:'0,0',to:'121.49,31.25' })), (e)=>e instanceof ApiError && e.status===503);
  assert.equal(called, false);
  const enabled = createAmap({ key:'x', dailyLimit:2, qps:2 }, async()=>({ok:true,json:async()=>({status:'1',route:{paths:[{}]}})}));
  await assert.rejects(() => enabled('walk', new URLSearchParams({ from:'121.48,31.26',to:'121.49,31.25' })), (e)=>e.status===422);
});

test('search output drops malformed POIs', async () => {
  const amap = createAmap({ key:'x', dailyLimit:10, qps:100 }, async()=>({ok:true,json:async()=>({status:'1',pois:[
    {name:'馆',location:'121.48,31.26',address:'地址'},
    {name:'坏点',location:'not-coordinate'},
    {name:'',location:'121.49,31.26'}
  ]})}));
  const result = await amap('search', new URLSearchParams({city:'上海',q:'红色'}));
  assert.deepEqual(result, [['馆',121.48,31.26,20,'高德在线 · 地址']]);
});
