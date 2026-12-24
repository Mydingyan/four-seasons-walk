import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createAmap } from '../server/amap.mjs';

test('server exposes public files and clean status, no upstream required', async t => {
  process.env.AMAP_WEB_KEY = '';
  process.env.PUBLIC_ORIGIN = '';
  process.env.HOST = '127.0.0.1';
  process.env.NODE_ENV = 'production';
  const { server } = await import('../server/index.mjs');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = (path, headers) => fetch(base + path, { headers });
  assert.deepEqual(await (await get('/api/status')).json(), {enabled:false});
  const script = await get('/core/engine.js');
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type'), /javascript/);
  assert.ok((await script.text()).includes('export'));
  for (const path of ['/data/local.js','/server/index.mjs','/.env','/missing.json']) {
    assert.equal((await get(path)).status, 404);
  }
  assert.equal((await get('/api/walk')).status, 403);
  assert.equal((await get('/api/search', {'x-walk-app':'1', origin:'https://example.org'})).status, 403);
  assert.equal((await get('/api/search', {'x-walk-app':'1', origin:base})).status, 503);
});

test('upstream errors do not leak URL, quota is enforced', async () => {
  let count=0;
  const query = createAmap({ key:'fixture', dailyLimit:1, qps:100 }, async url => {
    count++;
    throw new Error(url.href);
  });
  const valid = new URLSearchParams({city:'上海', q:'博物馆'});
  await assert.rejects(query('search',valid),e=>e.status===502 && !e.message.includes('fixture'));
  await assert.rejects(query('search',valid),e=>e.status===429);
  await assert.rejects(query('walk',new URLSearchParams({from:'0,0',to:'121.4,32'})), e=>e.status===400);
  assert.equal(count,1);
});
