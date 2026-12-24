// Build the optional private data module from a local, authorized HTML export.
// Parse only biz-data. Never evaluate the page or copy embedded code, paths or keys.
import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const defaultInput = new URL('../../上海红色研学/增强版/red-flex.html', import.meta.url);
const output = new URL('../public/data/local.js', import.meta.url);
const keys = ['id','name','type','lng','lat','src','op','st','dist','weak','fac'];
const coord = ({lng,lat}) => [lng,lat].join(',');
const isText = value => typeof value === 'string' && value.trim().length > 0;
const isPositive = n => Number.isFinite(n) && n > 0;
const date = v => /^\d{4}-\d\d-\d\d$/.test(v) ? v : null;

export function readExport(html) {
  const match = html.match(/<script\b(?=[^>]*\bid=["']biz-data["'])(?=[^>]*\btype=["']application\/json["'])[^>]*>([\s\S]*?)<\/script\s*>/i);
  if (!match) throw Error('缺少 biz-data 数据块，请提供红途上海 HTML 导出文件。');
  let data;
  try { data = JSON.parse(match[1]); }
  catch { throw Error('biz-data 不是有效 JSON。'); }
  if (!Array.isArray(data?.sites) || !data.sites.length || !Array.isArray(data.measured))
    throw Error('导出文件缺少景点或路线数组。');
  const byId = new Map();
  const sites = data.sites.map((s, i) => {
    if (!s || !isText(s.id) || !isText(s.name) || !isText(s.type) || !['amap','catalog'].includes(s.src)
        || !Number.isFinite(s.lng) || !Number.isFinite(s.lat)
        || s.lng < 73 || s.lng > 136 || s.lat < 3 || s.lat > 54
        || ['op','st','dist'].some(k => s[k] != null && typeof s[k] !== 'string')
        || ['weak','fac'].some(k => s[k] != null && ![0,1].includes(s[k])))
      throw Error('第 ' + (i+1) + ' 个景点字段或坐标无效。');
    if (byId.has(s.id)) throw Error('重复景点编号。');
    const site = Object.fromEntries(keys.filter(k => s[k] != null).map(k => [k,s[k]]));
    byId.set(s.id, site);
    return site;
  });
  if (data.meta?.selectable != null && data.meta.selectable !== sites.length)
    throw Error('可选点数与实际条目数不匹配。');
  const historical = {};
  for (const leg of data.measured) {
    if (leg?.mode !== '步行') continue;
    const a = byId.get(leg.f), b = byId.get(leg.t);
    if (!a || !b || !isPositive(leg.dur) || !isPositive(leg.dist))
      throw Error('步行记录缺少有效端点、时长或里程。');
    const key = coord(a) + '|' + coord(b);
    if (historical[key]) throw Error('同向步行记录重复，请先核对来源。');
    historical[key] = {min:Math.max(1, Math.round(leg.dur / 60)), d:leg.dist, src:'高德历史'};
  }
  const snapshot = {routeDate:date(data.meta?.routeDate), openDate:date(data.meta?.openDate)};
  return {sites, historical, snapshot};
}

export function toModule(dataset) {
  return '// Local data only. Do not redistribute with the source release.\n' +
    ['sites','historical','snapshot'].map(name =>
      'export const ' + name + ' = ' + JSON.stringify(dataset[name]).replaceAll('<','\\u003c') + ';\n'
    ).join('');
}

async function main() {
  const file = process.argv[2] ? resolve(process.argv[2]) : defaultInput;
  const data = readExport(await readFile(file, 'utf8'));
  const temp = fileURLToPath(output) + '.' + process.pid;
  await writeFile(temp, toModule(data), { flag:'wx', mode:0o600 });
  try { await rename(temp, output); }
  finally { await unlink(temp).catch(() => {}); }
  console.log('已生成本机数据模块，含 ' + data.sites.length + ' 条记录、' +
    Object.keys(data.historical).length + ' 段有向历史步行记录。请勿随开源代码分发。');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(err => {
    console.error(err.code === 'ENOENT' ? '未找到本机文件。请运行 node tools/build-data.mjs "<授权导出的 HTML 路径>"。' : err.message);
    process.exitCode = 1;
  });
}
