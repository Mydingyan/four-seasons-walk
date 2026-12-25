import test from 'node:test';
import assert from 'node:assert/strict';
import {stationPins,routeLines,fit,project,unproject,base,markersURL,walkURL,tripView,mapBackground} from '../public/ui/mapkit.js';

const route = [[121.484647,31.266045],[121.483639,31.264816],[121.481035,31.263586]];
const view = fit(route,900,600,60);

test('projection fits all points using maximum zoom, with padding and reversible coordinates', () => {
  const inBounds = ([x,y]) => x >= 60 && x <= 840 && y >= 60 && y <= 540;
  assert.deepEqual(project(view.center,view), [450,300]);
  for (const pt of route) {
    const p = project(pt,view);
    assert.ok(inBounds(p));
    const reversed = unproject(p,view);
    assert.ok(pt.every((v,i) => Math.abs(v-reversed[i]) < 1e-9));
  }
  assert.ok(route.some(p => !inBounds(project(p,{...view,zoom:view.zoom+1}))));
  const single = fit([[121.5,31.2]],300,200);
  assert.equal(single.zoom,17);
  assert.deepEqual(single.center,[121.5,31.2]);
  assert.equal(fit([[-170,0],[170,0]],512,512).zoom,1);
  assert.throws(() => fit([],900,600));
  assert.throws(() => fit(route,50,50,25));
  assert.throws(() => fit([[NaN,0]],100,100));
});

test('256 pixel tile scale, north up', () => {
  const origin = {center:[0,0],w:512,h:512,zoom:1};
  assert.deepEqual(project([90,0],origin),[384,256]);
  assert.ok(Math.abs(project([0,66.51326044311186],origin)[1]-128)<1e-8);
});

test('map URI parameters preserve order, limit count, and escape user labels', () => {
  const points = Array.from({length:10},(_,i) => ['甲,乙|丙&丁'+i,121.1234567,31.2,20,'私有提示']);
  const link = new URL(markersURL(points));
  assert.equal(link.origin,'https://uri.amap.com');
  assert.equal(link.pathname,'/marker');
  const parts = link.searchParams.get('markers').split('|');
  assert.equal(parts.length,8);
  assert.equal(parts[0],'121.123457,31.2,1·甲 乙 丙&丁0');
  assert.ok(parts[7].endsWith('8·甲 乙 丙&丁7'));
  assert.ok(!decodeURIComponent(link.href).includes('私有提示'));
  const walk = new URL(walkURL(points[1],points[0]));
  assert.equal(walk.pathname,'/navigation');
  assert.equal(walk.searchParams.get('mode'),'walk');
  assert.ok(walk.searchParams.get('from').endsWith('丁1'));
  assert.ok(walk.searchParams.get('to').endsWith('丁0'));
});

test('mocked base map handles HTTP errors, invalid MIME, timeout and transport failure', async t => {
  const request = t.mock.method(globalThis,'fetch');
  for (const [handler,pattern] of [
    [() => new Response('{}',{status:429}), /429/],
    [() => new Response('{}',{headers:{'content-type':'application/json'}}), /有效图片/],
    [() => {throw new DOMException('','TimeoutError')}, /超时/],
    [() => {throw Error('internal')}, /连接失败/],
  ]) {
    request.mock.mockImplementation(handler);
    await assert.rejects(base(view),pattern);
  }
  await assert.rejects(base({...view,w:1025}),/宽高/);
  assert.equal(request.mock.calls.length,4);
});

test('base returns decoded image after a same-origin request and releases blob URL', async t => {
  const original = globalThis.Image;
  t.after(() => { if (original) globalThis.Image = original; else delete globalThis.Image; });
  globalThis.Image = class { async decode() { this.decoded = true; } };
  const request = t.mock.method(globalThis,'fetch',async () =>
    new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'image/png'}}));
  const release = t.mock.method(URL,'revokeObjectURL');
  const img = await base(view);
  const [url,options] = request.mock.calls[0].arguments;
  assert.ok(url.startsWith('/api/base?'));
  const params = new URLSearchParams(url.split('?')[1]);
  assert.equal(params.get('center'), view.center.join(','));
  assert.equal(params.get('zoom'),String(view.zoom));
  assert.equal(options.headers['X-Walk-App'],'1');
  assert.equal(options.mode,'same-origin');
  assert.ok(img instanceof Image && img.decoded);
  assert.equal(release.mock.calls[0].arguments[0],img.src);
});

test('walking entrances and missing segments stay connected using dashed links',()=>{
  const start=[121.4845,31.266],end=[121.4835,31.2647];
  const lines=routeLines(route,[{path:[start,end]},{}]);
  assert.deepEqual(lines.map(l=>l.road),[false,true,false,false]);
  assert.deepEqual(lines[0].coords[0],route[0]);
  assert.deepEqual(lines.at(-1).coords.at(-1),route.at(-1));
  for(let i=1;i<lines.length;i++) assert.deepEqual(lines[i].coords[0],lines[i-1].coords.at(-1));
});

test('nearby route numbers spread out on a city view while preserving original coordinates', t=>{
  const leaders=[];
  const doc=globalThis.document;
  globalThis.document={createElementNS:()=>({setAttribute(k,v){this[k]=v;}})};
  t.after(()=>{if(doc) globalThis.document=doc; else delete globalThis.document;});
  const pins=stationPins({append:l=>leaders.push(l)},{...view,zoom:8},route,16);
  assert.equal(leaders.length,2);
  for(let i=0;i<pins.length;i++) for(let j=0;j<i;j++)
    assert.ok(Math.hypot(pins[i][0]-pins[j][0],pins[i][1]-pins[j][1])>=35);
  assert.equal(leaders[0].x1,project(route[1],{...view,zoom:8})[0]);
});


test('route geometry only changes the base when the road leaves the initial frame',()=>{
  const stops=route.map(c=>['stop',...c]);
  const initial=tripView(stops,[],800,560);
  const inset=unproject([32,120],initial);
  assert.deepEqual(tripView(stops,[{path:[inset]}],800,560),initial);
  const outside=unproject([-40,100],initial);
  assert.notDeepEqual(tripView(stops,[{path:[outside]}],800,560),initial);
});

test('map requests share the same view, allow refresh and recover after an error',async t=>{
  const original=globalThis.Image,doc=globalThis.document;
  t.after(()=>{
    if(original) globalThis.Image=original; else delete globalThis.Image;
    if(doc) globalThis.document=doc; else delete globalThis.document;
  });
  globalThis.Image=class {async decode() {}};
  globalThis.document={createElement:()=>({getContext:()=>({drawImage(){}}),toDataURL:()=>'data:image/png;base64,ok'})};
  const request=t.mock.method(globalThis,'fetch',async()=>new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'image/png'}}));
  const first=mapBackground(view);
  assert.equal(first,mapBackground({...view}));
  await first;
  await mapBackground({...view,zoom:view.zoom-1});
  await mapBackground(view);
  assert.equal(request.mock.calls.length,2);
  request.mock.mockImplementationOnce(()=>new Response('{}',{status:429}));
  await assert.rejects(mapBackground(view,true),/429/);
  await mapBackground(view);
  assert.equal(request.mock.calls.length,4);
});
