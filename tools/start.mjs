import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const home = fileURLToPath(new URL('../',import.meta.url));
process.chdir(home);
if (Number(process.versions.node.split('.')[0]) < 22) throw Error('需要 Node.js 22 或更高版本。');
if (existsSync('.env')) process.loadEnvFile('.env');
process.env.HOST = '127.0.0.1';
const url = 'http://127.0.0.1:' + Number(process.env.PORT || 18387) + '/';
async function ready() {
  try {
    const page = await fetch(url, {signal:AbortSignal.timeout(900), redirect:'error'});
    return page.ok && (await page.text()).includes('四季漫步 · 城市漫游规划师');
  } catch { return false; }
}
if (!(await ready())) {
  const child = spawn(process.execPath, ['server/index.mjs'], {stdio:'inherit'});
  for (let i=0;i<30 && child.exitCode===null;i++) {
    await delay(160);
    if (await ready()) break;
  }
  if (child.exitCode!==null || !(await ready())) {
    child.kill();
    throw Error('启动失败，请检查端口是否已被占用。');
  }
  console.log('保留此窗口以运行本机服务。按 Ctrl+C 结束。');
} else console.log('本机服务已在运行。');
console.log(url);
if (process.platform === 'win32' && !process.argv.includes('--no-open')) {
  spawn('explorer.exe', [url], {windowsHide:true,stdio:'ignore'}).unref();
}
