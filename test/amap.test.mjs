import test from 'node:test';
import assert from 'node:assert/strict';
import { createAmap, ApiError } from '../server/amap.mjs';

const cfg = { key:'fixture', dailyLimit:10, qps:100 };
test('nearby walk applies defaults, geodesic distance, sorting and deduplication', async () => {
  const query = createAmap(cfg, async url => {
    assert.equal(url.pathname,'/v3/place/around');
    assert.equal(url.searchParams.get('location'),'121.48,31.2');
    assert.equal(url.searchParams.get('sortrule'),'distance');
    assert.equal(url.searchParams.get('radius'),'1500');
    assert.match(url.searchParams.get('keywords'),/公园/);
    return Response.json({status:'1',pois:[
      {name:'超出范围',location:'121.48,31.22',distance:'10'},
      {name:'湖滨公园',location:'121.48,31.21'},
      {name:'入口重复',location:'121.48,31.21'},
      {name:'街心公园',location:'121.48,31.201',cityname:'上海市',adname:'黄浦区',address:'示例路',id:'a'},
      {name:'同一地点',location:'121.48,31.202',id:'a'},
      {name:'无效',location:'0,0'}, {location:'121.48,31.2'}
    ]});
  });
  const places = await query('nearby',new URLSearchParams({center:'121.48,31.2'}));
  assert.deepEqual(places.map(p=>p[0]),['街心公园','湖滨公园']);
  assert.deepEqual(places[0],['街心公园',121.48,31.201,20,'高德在线 · 直线约 111 米 · 上海市 黄浦区 示例路']);
});

test('custom walk terms replace the preset and support non-sightseeing points', async () => {
  const query = createAmap(cfg, async url => {
    assert.equal(url.searchParams.get('keywords'),'咖啡馆|书店');
    assert.equal(url.searchParams.has('types'),false);
    return Response.json({status:'1',pois:[{name:'江畔咖啡馆',location:'121.48,31.201',adname:'徐汇区',address:[]}]});
  });
  const result = await query('nearby',new URLSearchParams({center:'121.48,31.2',q:'咖啡馆、书店'}));
  assert.equal(result[0][0],'江畔咖啡馆');
  assert.match(result[0][4],/徐汇区/);
});

test('nearby red rejects commercial hits, accepts multiple terms, limits to 20', async () => {
  const query = createAmap(cfg, async url => {
    assert.equal(url.searchParams.get('keywords'),'会址|纪念馆|故居');
    return Response.json({status:'1',pois:[
      {name:'纪念馆咖啡馆',location:'121.48,31.201'},
      {name:'某某旧址',typecode:'060100',location:'121.48,31.202'},
      {name:'普通路口',location:'121.48,31.203'},
      ...Array.from({length:22},(_,i)=>({name:'纪念馆'+i, location:'121.48,'+(31.2+i/10000).toFixed(6)}))
    ]});
  });
  const places = await query('nearby',new URLSearchParams({center:'121.48,31.2',type:'red',q:'会址，纪念馆|故居、故居'}));
  assert.deepEqual(places.map(p=>p[0]), Array.from({length:20},(_,i)=>'纪念馆'+i));
});

test('nearby validates input before consuming quota', async () => {
  let calls = 0;
  const query = createAmap(cfg, async () => {calls++; return Response.json({status:'1',pois:[]})});
  for (const invalid of [{center:'0,0'},{radius:'0'},{radius:'50001'},{type:'mall'},{q:'1|2|3|4|5|6|7|8|9'},{q:'|'}]) {
    await assert.rejects(query('nearby',new URLSearchParams({center:'121.48,31.2',...invalid})), e=>e.status===400);
  }
  assert.equal(calls,0);
});
const mapQuery = {center:'121.483912345,31.2', zoom:'15', w:'900', h:'600'};
test('static base preserves original PNG/JPEG binary and does not add overlays', async () => {
  for (const [type, signature] of [['image/png','89504e470d0a1a0a'], ['image/jpeg','ffd8ff']]) {
    const bytes = Buffer.from(signature+'ab00cdff', 'hex');
    const query = createAmap(cfg, async url => {
      assert.equal(url.pathname,'/v3/staticmap');
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        location:'121.483912,31.2', zoom:'15', size:'900*600', scale:'1', key:'fixture'
      });
      return new Response(bytes);
    });
    const result = await query('base',new URLSearchParams({...mapQuery, markers:'ignored', scale:'2'}));
    assert.deepEqual(result,{type,body:bytes});
  }
});

test('static base validates center, zoom and dimensions before consuming quota', async () => {
  let calls = 0;
  const query = createAmap(cfg, async () => {calls++; return new Response('');});
  for (const invalid of [{center:'0,0'},{zoom:'18'},{zoom:'0'},{w:'1025'},{h:'1.2'},{w:'-1'}]) {
    await assert.rejects(query('base',new URLSearchParams({...mapQuery,...invalid})), e=>e.status===400);
  }
  assert.equal(calls,0);
});

test('static base redacts non-image errors including JSON returned with HTTP 200', async () => {
  for (const [body,status] of [['{"status":"0","infocode":"10001","info":"fixture"}',503], ['<html>fixture</html>',502]]) {
    const query = createAmap(cfg, async () => new Response(body));
    await assert.rejects(query('base',new URLSearchParams(mapQuery)), e=>e.status===status&&!e.message.includes('fixture'));
  }
});

test('walking geometry preserves point order, removes only adjacent duplicates and omits partial geometry', async () => {
  const steps = [{polyline:'121.48,31.26;121.485,31.255'},{polyline:'121.485,31.255;121.49,31.25;'}];
  const query = createAmap(cfg, async () => Response.json({status:'1',route:{paths:[{distance:394,duration:330,steps}]}}));
  const params = new URLSearchParams({from:'121.48,31.26',to:'121.49,31.25'});
  assert.deepEqual(await query('walk',params),{d:394,min:6,path:[[121.48,31.26],[121.485,31.255],[121.49,31.25]]});
  steps.push({polyline:'unavailable'});
  assert.deepEqual(await query('walk',params),{d:394,min:6});
});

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
    {name:'馆',location:'121.48,31.26',cityname:'上海市',adname:'虹口区',address:'地址'},
    {name:'坏点',location:'not-coordinate'},
    {name:'',location:'121.49,31.26'}
  ]})}));
  const result = await amap('search', new URLSearchParams({city:'上海',q:'红色'}));
  assert.deepEqual(result, [['馆',121.48,31.26,20,'高德在线 · 上海市 虹口区 地址']]);
});
