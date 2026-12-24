// Unicode-normalized, local-only matching. A complete POI match is stronger
// than a generic seasonal word. Treat an explicitly named city as a filter.
const normalize = text => String(text ?? '').normalize('NFKC').toLowerCase().trim();
const bigrams = text => normalize(text).split(/[\s,，。！？、·!?]+/u)
  .flatMap(word => [...word].slice(1).map((c, i) => word[i] + c));

export function matchWalk(input, walks) {
  const query = normalize(input);
  const city = walks.map(w => w.city).sort((a, b) => b.length - a.length)
    .find(name => query.includes(normalize(name)));
  const candidates = city ? walks.filter(w => w.city === city) : walks;
  const keys = new Set(bigrams(city ? query.replace(normalize(city), '') : query));
  const docs = candidates.map(w => new Set(bigrams([
    w.tags, w.name, ...w.points.map(p => p[0]),
  ].join(' '))));
  const weights = new Map();
  for (const token of keys) {
    const count = docs.filter(doc => doc.has(token)).length;
    weights.set(token, 5 * (1 + Math.log((docs.length + 1) / (1 + count))) ** 2);
  }

  let best;
  candidates.forEach((w, i) => {
    const hits = [...keys].filter(token => docs[i].has(token));
    let score = hits.reduce((sum, token) => sum + weights.get(token), 0);
    if (w.season.length === 1 && query.includes(w.season)) {
      hits.unshift(w.season + '季');
      score += 14;
    }
    const named = w.points.filter(p => p[0].length >= 2 && query.includes(normalize(p[0])));
    if (named.length) {
      hits.unshift(...named.map(p => p[0]));
      score += named.length * 45;
    }
    if (!best || score > best.s) best = { w, s: score, hits: [...new Set(hits)] };
  });
  return best;
}

// Training phrases are maintained with the app, not collected from visitors.
const phrases = [
  ['3', '带老人同行 带爸妈散步 亲子慢游 走慢一点 遛娃 带小孩 低强度 带长辈 轻松走 慢走 腿脚不便 不赶时间 悠闲 走得慢 休闲游 带父母 带孩子 推婴儿车 慢慢逛 带爷爷奶奶 小学生 走不快 体力有限 轮椅同行'],
  ['4.5', '正常步速 常规步行 和朋友旅行 普通游客 适中 正常走 随便走走 城市漫游 标准 一般速度 正常速度 日常步行 常规速度 正常散步 普通速度'],
  ['5.5', '快走 快速打卡 我走得快 加快脚步 抓紧时间 赶时间 暴走 运动 健步走 走快点 体力好 高强度 节奏快 赶路 快速逛完 健走'],
];

const vocabulary = new Set();
const classes = phrases.map(([speed, text]) => {
  const words = bigrams(text);
  const counts = new Map();
  for (const word of words) {
    vocabulary.add(word);
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return { speed, counts, total: words.length };
});

// Multinomial Naive Bayes, uniform class prior and add-one smoothing.
// Direct pace instructions take precedence over inferred group preferences.
export function classifyPace(input) {
  const q = normalize(input);
  if (/不赶时间|别快走|不想快走|不要快走|慢走|慢慢走|慢一点|走慢/.test(q)) return '3';
  if (/常规步速|正常步速|标准步速|正常速度/.test(q)) return '4.5';
  if (/快走|快步走|走快点|暴走/.test(q)) return '5.5';
  const features = bigrams(q).filter(t => vocabulary.has(t));
  if (!features.length) return '4.5';
  const ranked = classes.map(({ speed, total, counts }) => ({
    speed,
    score: features.reduce((sum, t) =>
      sum + Math.log(((counts.get(t) ?? 0) + 1) / (total + vocabulary.size)), 0),
  })).sort((a, b) => b.score - a.score);
  return ranked[0].speed;
}

function chineseNumber(word) {
  const digits = word.replace(/[〇零一二两三四五六七八九]/g, n =>
    n === '两' ? '2' : String('零一二三四五六七八九'.indexOf(n.replace('〇', '零'))));
  if (!digits.includes('十')) return digits;
  const [tens, units] = digits.split('十');
  return String(10 * Number(tens || 1) + Number(units || 0));
}

function parseClock(match) {
  const [, part, hour, minute] = match;
  let h = Number(hour);
  const m = minute === '半' ? 30 : Number(minute || 0);
  if (h >= 24 || m >= 60) return null;
  if (h < 12 && ['下午', '晚上', '傍晚'].includes(part)) h += 12;
  if (h < 11 && part === '中午') h += 12;
  if (part === '凌晨' && h === 12) h = 0;
  return 60 * h + m;
}

const twoDigits = n => String(n).padStart(2, '0');

// Extract a single time window. Explicit duration has priority over the
// interval between two clocks. Never assume a next-day return.
export function requestParams(input) {
  const text = normalize(input).replace(/\s+/g, '')
    .replace(/[〇零一二两三四五六七八九十]+(?=个?半?小时|点|时|分|:)/g, chineseNumber)
    .replace(/点([〇零一二两三四五六七八九十]+)(?=分|出发|结束|,|。|$)/g,
      (_, m) => '点' + chineseNumber(m))
    .replace(/(\d+)个?半小时/g, '$1小时30分钟')
    .replace(/(\d+)个?小时半/g, '$1小时30分钟')
    .replace(/半小时/g, '30分钟');
  const clocks = [...text.matchAll(/(凌晨|早上|上午|中午|下午|傍晚|晚上)?(\d{1,2})(?:点|时|:)(\d{1,2}|半)?分?/g)];
  const from = clocks.length ? parseClock(clocks[0]) : null;
  const start = from === null ? null : twoDigits(Math.floor(from / 60)) + ':' + twoDigits(from % 60);

  // Strip clock minutes before looking for an explicit duration.
  let remainder = text;
  for (const m of clocks) remainder = remainder.replace(m[0], '');
  const hours = remainder.match(/(\d+(?:\.\d+)?)个?小时/);
  const minutes = remainder.match(/(\d+)分钟/);
  let budget = Math.round(Number(hours?.[1] || 0) * 60 + Number(minutes?.[1] || 0));
  if (!budget && from !== null && clocks.length >= 2) {
    let until = parseClock(clocks[1]);
    if (until !== null) {
      if (!clocks[1][1] && from >= 720 && until < 720) until += 720;
      if (until > from) budget = until - from;
    }
  }
  return { budget, start };
}
