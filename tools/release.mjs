import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../',import.meta.url));
const dist = join(root,'dist');
const dir = mkdtempSync(join(tmpdir(),'four-seasons-build-'));
function git(cwd,...args) {
  return execFileSync('git', args, {cwd, encoding:'utf8'}).trim();
}
try {
  const entries = git(root,'ls-files','-z').split('\0').filter(Boolean);
  for (const path of entries) {
    if (!/^(?:(?:public|test|tools|docs|server)\/.+\.(?:m?js|json|md|html|css)|\.github\/workflows\/check\.yml|(?:LICENSE|Dockerfile|package\.json|start\.cmd|server\/\.env\.example|public\/data\/\.gitignore|\.gitignore|\.dockerignore|README\.md|NOTICE\.md|CONTRIBUTING\.md))$/.test(path)
        || /(?:^|\/)(?:local\.js|\.env$)|本机版/i.test(path)) throw Error('请复核暂存文件 '+path);
    const text = git(root,'show',':'+path);
    if (/\b[a-f\d]{32}\b(?!\.(?:html|pdf)\b)|^AMAP_WEB_KEY=\S|^export const sites = \[/im.test(text)) throw Error('检查文件内容 '+path);
  }
  mkdirSync(dist,{recursive:true});
  const tree = git(root,'write-tree');
  git(root,'archive','--format=zip','--prefix=four-seasons-walk/','-o',join(dist,'source.zip'),tree);
  git(root,'checkout-index','--all','--prefix='+dir.replaceAll('\\','/')+'/');
  for (const arg of ['--test','tools/build-offline.mjs']) {
    execFileSync(process.execPath,[arg],{cwd:dir,stdio:'inherit'});
  }
  const out=join(dir,'dist');
  const html=readFileSync(join(out,'四季漫步.html'),'utf8');
  if (/local\.js|^export const sites = |\b[a-f\d]{32}\b(?!\.(?:html|pdf)\b)/im.test(html)) throw Error('单文件需复核。');
  copyFileSync(join(out,'四季漫步.html'),join(dist,'四季漫步.html'));
  copyFileSync(join(out,'四季漫步.html'),join(dir,'四季漫步.html'));
  writeFileSync(join(dir,'先读我.txt'),'解压全部文件，双击“四季漫步.html”。无需安装。可在坐标示意图上选站，查看高德站点和分段导航需要联网。\r\n先试“思南路”和“春天赏花”。红途可输入“虹口区文学出版研学，带学生走两小时”，或用组合筛选。\r\n点“上海红途” → “虹口带队示例” → “编辑行程”，展开鲁迅故居的停留设置并暂停该站，查看带队单里的调整和余量。\r\n再试“上海秋天看梧桐，带爸妈走两小时”，再把预算改成 70 分钟。\r\n地图选点可在全市或沿线直接加站、收藏。分享地图可保存全程 PNG 或复制高德站点链接。通用版不带私人名录和密钥。若需联网自动校准，请用 Node.js 22+ 按源码中的 README.md 和 docs/AMAP.md 配置自己的高德 Web 服务。\r\n');
  git(dir,'init','-q');
  const portable=['四季漫步.html','先读我.txt','LICENSE','NOTICE.md'];
  git(dir,'add','--',...portable);
  git(dir,'archive','--format=zip','-o',join(dist,'portable.zip'),git(dir,'write-tree'));
  writeFileSync(join(dir,'先读我.txt'),'四季漫步 · 三栏大地图体验版（形式 B）\r\n本包已含源码。联网复现录屏请按 README.md 与 docs/AMAP.md 配置高德 Web 服务 Key，运行 node server/index.mjs 后打开 http://127.0.0.1:18387/ 。请勿将 Key 提交到仓库。\r\n离线快速体验如下。\r\n'+readFileSync(join(dir,'先读我.txt'),'utf8'));
  git(dir,'add','--','先读我.txt',...entries);
  git(dir,'archive','--format=zip','-o',join(dist,'demo.zip'),git(dir,'write-tree'));
  console.log('dist/source.zip, dist/demo.zip, dist/portable.zip');
} finally {
  if (dir.startsWith(join(tmpdir(),'four-seasons-build-'))) rmSync(dir,{recursive:true,force:true});
}
