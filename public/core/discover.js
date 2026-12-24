import { metres, spot, plan } from './routing.js';

// Candidate selection is deliberately separate from planning. It can narrow a
// large catalogue to a walking neighbourhood without issuing O(n²) API calls.
// Patterns describe the place itself. Route tags alone never assign a district.
const discoveryTopics = new Map(
  Object.entries({
    建党初心:
      /中国共产党|中共|党史|建党|马克思|新青年|青年团|渔阳里|博文女校|平民女校|李大钊|陈独秀|一大会址|二大会址/,
    文学出版:
      /文学|书店|书局|印书|出版|印刷|作家|左联|左翼|鲁迅|茅盾|瞿秋白|巴金|丁玲|郭沫若|柔石|韬奋|报社|杂志|期刊|编辑|出版社|报馆|新闻|画会|木刻|周刊|新青年|印社|剧社/,
    抗战记忆:
      /抗战|抗日|抗敌|淞沪|四行仓库|八路军|新四军|反日|反战|战地|救亡|保卫战|抗倭|抗击日军|碉堡|日寇/,
    英烈缅怀:
      /英烈|烈士|陵园|英雄|纪念碑|纪念塔|牺牲|殉难|就义|纪念墓|纪念地|悼念|缅怀|惨案|记念园|公墓|鲁迅墓/,
    名人故居: /名人故居|故居|旧居|寓所|故里|私宅|老宅|公馆/,
    纪念场馆: /纪念场馆|纪念馆|博物馆|陈列馆|展示馆|展览馆|主题馆|烈士馆|历史馆/,
    革命旧址: /革命旧址|旧址|会址|联络点|办事处/,
    遗址纪念碑: /遗址纪念碑|遗址|纪念碑|纪念塔/,
    陵园纪念地: /陵园纪念地|公墓|陵园|纪念地/,
    公园绿地: /公园|花园|绿地|植物园|森林|湿地|绿道|草坪|郊野|园林|林荫/,
    建筑街巷:
      /大楼|小楼|庭院|武康庭|故居|里弄|街巷|巷|老街|弄堂|石库门|建筑|剧院|教堂|礼拜堂|洋房|别墅|牌楼|老宅|公馆|历史街区|文创园/,
    滨水风光: /滨江|滨水|滨河|湖|河畔|河岸|水岸|沿江|堤|码头|桥|外滩|海滨|江滩|亲水|苏州河|河滨/,
    博物美术: /博物|美术|艺术|展览|展示馆|纪念馆|展厅|陈列|画廊|画院|剧院|书院|文化馆|科技馆/,
    咖啡美食: /咖啡|café|cafe|coffee|餐厅|餐馆|小吃|茶馆|面馆|甜品|面包|美食|烘焙|西点|食府|老字号/i,
    赏花: /赏花|花园|花海|公园|樱花|桃花|桂花|梅花|植物园|郁金香|绣球|玫瑰|牡丹|蔷薇|梅园|荷花|花街/,
    秋叶: /梧桐|黄叶|枫叶|秋叶|落叶|红叶|枫林|枫树|银杏|水杉|秋色|森林|树荫|公园|林荫|植物园/,
    夜景: /夜景|夜游|外滩|滨江|灯光|夜市|江景|观景|天际线|滨水|步行街|苏州河|桥/,
  }),
);
const discoveryClosed =
  /暂停开放|不对外开放|建设中|装修中|暂时关闭|暂不开放|临时闭馆|临时关闭|停业整顿|暂停营业|停止营业|永久关闭|暂停接待|暂未开放|已闭馆/;
const discoveryRed =
  /红色教育|红色文化|红色研学|革命|党史|党群|烈士|中共|共产党|新四军|抗战|抗日|爱国主义|鲁迅|内山书店|救亡|英烈|英魂|先烈|左联|五卅|国歌|淞沪|战争|四行仓库|毛泽东|周恩来|陈云|陈独秀|李大钊|孙中山|宋庆龄|青年团|共青团|八路军|一大会址|二大会址|四大会址/;
const discoveryDistrict =
  /浦东新区|(?:徐汇|长宁|普陀|虹口|杨浦|黄浦|静安|闵行|嘉定|金山|松江|青浦|奉贤|崇明|宝山)区/;
const discoveryKey = (value) =>
  String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(discoveryClosed, '')
    .replace(/[\s()《》“”·\-]/g, '');
const discoveryZone = (value) =>
  String(value || '')
    .trim()
    .replace(/^(上海市|上海)/, '')
    .replace(/新区$|区$/, '');
const discoveryValid = (p) =>
  Array.isArray(p) &&
  typeof p[0] === 'string' &&
  p[0].trim() &&
  p[0].length <= 45 &&
  Number.isFinite(p[1]) &&
  p[1] > 73 &&
  p[1] < 136 &&
  Number.isFinite(p[2]) &&
  p[2] > 3 &&
  p[2] < 54;
const discoveryCopy = (p, stay = 20) => [
  p[0].trim(),
  p[1],
  p[2],
  Number.isInteger(p[3]) && p[3] > 0 && p[3] <= 240 ? p[3] : stay,
  String(p[4] || '请核实位置与开放安排').slice(0, 160),
];

// District labels for the reviewed public themes only. Mixed-district routes
// are split by site. Never infer from a nearby POI or the word 黄浦江.
function discoveryArea(w, p) {
  if (p.district || p.dist || w.district) return p.district || p.dist || w.district;
  if (w.city !== '上海') return '';
  const first = w.name?.split(' · ')[0];
  if (['虹口', '黄浦', '青浦', '浦东', '宝山'].includes(first)) return first;
  if (['龙华', '衡山路', '武康路'].includes(first)) return '徐汇';
  if (['人民广场', '思南路'].includes(first)) return '黄浦';
  if (['甜爱路', '山阴路'].includes(first)) return '虹口';
  if (first === '安福路') return '徐汇';
  if (first === '杨浦滨江') return '杨浦';
  if (first === '顾村公园') return '宝山';
  if (first === '世纪公园') return '浦东';
  if (first === '黄浦静安') return /中共二大|平民女校|毛泽东旧居/.test(p[0]) ? '静安' : '黄浦';
  if (first === '红途上海') {
    if (/四行仓库/.test(p[0])) return '静安';
    if (/共产党宣言/.test(p[0])) return '杨浦';
  }
  return '';
}

// Reject weak catalogue matches and clearly isolated coordinates. Robust
// district medians only identify outliers, never prove a point lies inside.
function discoverySuspect(sites) {
  const groups = new Map(),
    suspect = new Set();
  for (const s of sites) {
    if (s.src !== 'catalog') continue;
    if (s.weak || !discoveryValid([s.name, s.lng, s.lat])) {
      suspect.add(s);
      continue;
    }
    if (!s.dist) continue;
    if (!groups.has(s.dist)) groups.set(s.dist, []);
    groups.get(s.dist).push(s);
  }
  const median = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
  for (const group of groups.values()) {
    if (group.length < 8) continue;
    const middle = ['', median(group.map((s) => s.lng)), median(group.map((s) => s.lat))];
    const distances = group.map((s) => metres(middle, ['', s.lng, s.lat]));
    const threshold = Math.max(6000, 4 * median([...distances]));
    group.forEach((s, i) => {
      if (distances[i] > threshold) suspect.add(s);
    });
  }
  return suspect;
}

export function discover({
  walks = [],
  sites = [],
  city = '上海',
  kind = 'walk',
  district = '',
  topic = '',
  extraTopic = '',
  coffee = false,
  audience = '',
  anchor = null,
  online = [],
  radius = 1800,
  budget = 120,
  speed = 4.5,
  variant = 0,
  required = null,
  season = '',
  buffer = 0,
} = {}) {
  const fail = (warning, count = 0) => ({ points: [], reserve: [], must: [], count, warning });
  radius = Number(radius);
  budget = Number(budget);
  speed = Number(speed);
  buffer = Number(buffer);
  if (!Number.isInteger(buffer) || buffer < 0 || buffer > 30) return fail('集合分钟请填 0 至 30 的整数。');
  if (![radius, budget, speed].every((n) => Number.isFinite(n) && n > 0))
    return fail('请检查搜索半径、时间和步速。');
  variant = Number.isSafeInteger(Number(variant)) ? Math.max(0, Number(variant)) : 0;
  const zone = discoveryZone(district);
  const red = kind === 'red';
  const gentle = /亲子|儿童|低龄|老人|长者|银发|老年/.test(audience);
  const study = /研学|学生|团队|班级|带队/.test(audience);
  const theme = String(topic || '').trim();
  const matchesTopic = (text) =>
    !theme || (discoveryTopics.get(theme)?.test(text) ?? discoveryKey(text).includes(discoveryKey(theme)));
  const warnings = [];
  const suspect = red && city === '上海' ? discoverySuspect(sites) : new Set();
  const uncertain = new Set();
  const raw = [],
    blocked = new Set(),
    areaByPoint = new Map(),
    redNames = new Set(),
    constraints = new Map();
  const identity = (p) => discoveryKey(p[0]) + '|' + spot(p);
  function add(p, source, area = '', type = '', activeSeason = '') {
    if (!discoveryValid(p)) return;
    const key = discoveryKey(p[0]);
    const note = p[4] || '';
    if (p.closed || discoveryClosed.test(p[0] + ' ' + note)) blocked.add(key);
    const label = discoveryZone(area || p.district || p.dist || String(note).match(discoveryDistrict)?.[0]);
    if (label) areaByPoint.set(identity(p), label);
    if (source !== 'online' && red) redNames.add(key);
    raw.push({ p: discoveryCopy(p), key, label, source, type, activeSeason });
  }
  for (const w of walks) {
    if (w.city !== city || (w.kind || 'walk') !== kind) continue;
    for (const p of w.points) add(p, 'theme', discoveryArea(w, p), p.type, w.season);
  }
  if (city === '上海')
    for (const s of sites) {
      if (discoveryClosed.test([s.name, s.st, s.op].join(' '))) blocked.add(discoveryKey(s.name));
      if (!red) continue;
      if (suspect.has(s)) {
        uncertain.add(identity([s.name, s.lng, s.lat]));
        continue;
      }
      if (s.st) constraints.set(identity([s.name, s.lng, s.lat]), s.st);
      const catalog = s.src === 'catalog';
      const note = [catalog ? '名录坐标待核实' : '高德历史匹配', s.type, s.dist, s.st, s.op]
        .filter(Boolean)
        .join(' · ');
      const stay = s.type === '纪念场馆' ? 30 : s.type === '遗址纪念碑' ? 12 : 20;
      add([s.name, s.lng, s.lat, stay, note], catalog ? 'catalog' : 'history', s.dist, s.type);
    }
  for (const p of online) add(p, 'online', p?.district || p?.dist, p?.type);
  const flags = (p) =>
    p.closed || discoveryClosed.test(p[0] + ' ' + p[4]) || blocked.has(discoveryKey(p[0]));
  const fixed = [];
  let requiredIndex = -1;
  for (const [p, label] of [
    [anchor, '起点'],
    [required, '必去点'],
  ]) {
    if (!p) continue;
    if (!discoveryValid(p)) return fail(label + '坐标或名称无效，请重新选择。');
    if (uncertain.has(identity(p))) return fail(label + '「' + p[0] + '」的名录坐标存疑，请先核实位置。');
    if (flags(p)) return fail(label + '「' + p[0] + '」有暂停或关闭标记，请先核实并更换。');
    const area = discoveryZone(
      p.district || p.dist || areaByPoint.get(identity(p)) || String(p[4]).match(discoveryDistrict)?.[0],
    );
    if (zone && area && area !== zone) return fail(label + '不在所选区域内，请修改区域或重新指定。');
    if (zone && !area) warnings.push(label + '区属待确认。');
    if (theme && label === '必去点' && !matchesTopic(p[0] + ' ' + p[4])) warnings.push('保留主题外的指定' + label + '。');
    if (fixed.length && metres(fixed[0], p) > radius)
      return fail('必去点超出起点搜索半径，请扩大半径或更换必去点。');
    const duplicate = fixed.findIndex(
      (x) => spot(x) === spot(p) || discoveryKey(x[0]) === discoveryKey(p[0]),
    );
    if (duplicate !== -1 && identity(p) !== identity(fixed[duplicate]))
      return fail('起点与必去点同名或同坐标，请核对后重新选择。');
    if (duplicate === -1) fixed.push(discoveryCopy(p));
    if (label === '必去点') requiredIndex = duplicate === -1 ? fixed.length - 1 : duplicate;
  }
  const names = new Set(fixed.map((p) => discoveryKey(p[0]))),
    coords = new Set(fixed.map(spot));
  const scored = [];
  for (const { p, key, label, source, type, activeSeason } of raw) {
    if (flags(p) || (zone && (label || areaByPoint.get(identity(p))) !== zone)) continue;
    if (fixed.length && metres(fixed[0], p) > radius) continue;
    const text = p[0] + ' ' + (type || '');
    if (
      source === 'online' &&
      /停车场|公共厕所|地铁站|停车库|公交车站|卫生间|快递柜|邮政支局|售票处|充电站|便利店/.test(p[0])
    )
      continue;
    if (red && source === 'online' && !redNames.has(key) && !discoveryRed.test(text)) continue;
    const hit =
      matchesTopic(text) && !(/邮政支局|售票处/.test(p[0]) && ['赏花', '秋叶', '公园绿地'].includes(theme));
    if (red && !hit) continue;
    if (
      !red &&
      activeSeason &&
      season &&
      season !== '四季' &&
      activeSeason !== '四季' &&
      activeSeason !== season
    )
      continue;
    const st = constraints.get(identity(p));
    if (st && !p[4].includes(st)) p[4] = (st + ' · ' + p[4]).slice(0, 160);
    const restricted = /需单位|校园许可|需许可|存续待核/.test(p[4]);
    if ((gentle || study) && restricted) continue;
    let weight = { theme: 11, online: 12, history: 8, catalog: 2 }[source] + (hit && theme ? 26 : 0);
    if (restricted) weight -= 5;
    if (gentle && /公园|花园|博物馆|展示馆|纪念馆|展览|绿地|陈列馆/.test(text)) weight += 8;
    if (study && /纪念场馆|学校|旧址|博物馆|会址|展示馆|纪念馆|书店/.test(text)) weight += 7;
    if (!red && season && season === activeSeason) weight += 4;
    if (source === 'online' && !/高德在线/.test(p[4])) p[4] = ('高德在线 · ' + p[4]).slice(0, 160);
    if (source === 'theme') p[4] = ('主题选点 · ' + p[4]).slice(0, 160);
    scored.push({
      extra: !red && !!extraTopic && (coffee?/咖啡|coffee|café|cafe/i.test(text):discoveryTopics.get(extraTopic)?.test(text)),
      p,
      key,
      hit,
      weight,
      reference: source === 'catalog',
      seasonal: activeSeason === season && season !== '四季' && !!season,
    });
  }
  scored.sort((a, b) => b.weight - a.weight);
  const pool = scored.filter(({ p, key }) => {
    if (names.has(key) || coords.has(spot(p))) return false;
    names.add(key);
    coords.add(spot(p));
    return true;
  });
  const within = (a, b) =>
    Math.abs(a[2] - b[2]) * 111000 <= radius + 1 &&
    Math.abs(a[1] - b[1]) * 63000 <= radius + 1 &&
    metres(a, b) <= radius;
  const transfer = (a, b) => Math.max(1, Math.ceil((Math.round(metres(a, b) * 1.35) * 0.06) / speed));
  const positive = theme && pool.some((x) => x.hit);
  // If no origin is specified, choose a high-confidence centre with several
  // neighbours that can actually fit a two-stop visit. Cap density credit to
  // prevent a dense block of uncertain catalogue entries outweighing museums.
  let centre = fixed[0];
  if (!centre) {
    const centres = [];
    for (const a of pool) {
      if (a.p[3] > budget || (positive && !a.hit)) continue;
      let score = a.weight,
        feasible = 0;
      for (const b of pool) {
        if (a === b || a.p[3] + b.p[3] >= budget || !within(a.p, b.p)) continue;
        const mins = transfer(a.p, b.p);
        if (a.p[3] + b.p[3] + mins + buffer > budget) continue;
        feasible++;
        score += Math.max(1, 6 + b.weight * 0.3 - mins * 0.35);
        if (feasible >= 7) break;
      }
      centres.push({
        p: a.p,
        score: score + (feasible ? 100 : 0),
        seasonal: a.seasonal,
        feasible,
        reference: a.reference,
      });
    }
    centres.sort((a, b) => b.score - a.score);
    if (!centres.length)
      return fail(
        pool.length
          ? '匹配地点停留时间超过预算，请增加时长。'
          : '未找到符合条件的地点，请调整区域、主题或人群。',
        pool.length,
      );
    const seasonal = centres.filter((c) => c.seasonal && c.feasible);
    const confirmed = centres.filter((c) => !c.reference && c.feasible);
    const shortlist =
      red && confirmed.length >= 3 && !variant ? confirmed : seasonal.length ? seasonal : centres;
    const viable = shortlist.filter((c) => c.score >= shortlist[0].score * 0.82);
    centre = viable[variant % viable.length].p;
  }
  const nearby = pool.filter((x) => within(centre, x.p));
  const count = nearby.length;
  if (!nearby.length && fixed.length < 2 && !required)
    return fail('附近暂无符合条件的其他地点，请扩大半径或调整筛选。');
  if (theme && !red && !nearby.some((x) => x.hit))
    warnings.push('附近未匹配兴趣关键词，以下为同城其他选择。');
  const chosen = fixed.length ? [...fixed] : [centre];
  // When enough reviewed points are available, don't let shorter stops with
  // uncertain coordinates displace them simply to raise the visit count.
  const confirmed = nearby.filter((x) => !x.reference);
  const shortlist = red && confirmed.length >= 3 && !variant ? confirmed : nearby;
  const pending = shortlist.filter((x) => x.p !== centre);
  // Prefer short links, give the topic first choice and rotate close candidates
  // deterministically. The exact subset and order are resolved by plan().
  while (chosen.length < 8 && pending.length) {
    const rank = (x) => x.weight - transfer(chosen.at(-1), x.p) * (gentle ? 1.7 : 1) - x.p[3] * 0.12;
    const ranked = pending.map((x) => ({ x, score: rank(x) })).sort((a, b) => b.score - a.score);
    const similar = ranked.filter((r) => r.score >= ranked[0].score - 10 && (!ranked[0].x.hit || r.x.hit));
    const pick = similar[variant % similar.length].x;
    chosen.push(pick.p);
    pending.splice(pending.indexOf(pick), 1);
  }
  const input = chosen.map((p, i) => (i === requiredIndex ? Object.assign([...p], { must: true }) : p));
  // On anchored walks, reserve a matching stop when a route including it
  // and every explicit requirement fits the user's time. This preference is
  // limited to discovery and never becomes a hidden must-visit in the UI.
  let result = plan(input, budget, speed, {}, { buffer });
  if (!red && theme && !result.error && nearby.some((x) => x.hit)) {
    const hits = nearby.filter((x) => x.hit).map((x) => x.p);
    if (!result.ids.some((i) => hits.includes(chosen[i]))) {
      for (const p of hits) {
        const i = chosen.indexOf(p);
        if (i < 0) continue;
        const forced = input.slice();
        forced[i] = Object.assign([...p], { must: true });
        const trial = plan(forced, budget, speed, {}, { buffer });
        if (!trial.error) {
          result = trial;
          break;
        }
      }
      if (!result.ids.some((i) => hits.includes(chosen[i])))
        warnings.push('兴趣地点未能排入当前时长，请增加预算。');
    }
  }
  if (extraTopic && !red && !result.error) {
    const added = nearby.find(x=>x.extra);
    const main = nearby.find(x=>x.hit && chosen.includes(x.p));
    if (added && main) {
      const index=chosen.indexOf(added.p);
      const target=index>=0?index:Math.min(7,chosen.length);
      if (target!==chosen.indexOf(main.p)) {
        const next=input.slice();
        next[target]=Object.assign([...added.p],{must:true});
        next[chosen.indexOf(main.p)]=Object.assign([...main.p],{must:true});
        const trial=plan(next,budget,speed,{},{buffer});
        if(!trial.error){result=trial;chosen[target]=added.p;}
      }
    }
    if(!result.ids.some(i=>nearby.some(x=>x.extra&&x.p===chosen[i])))warnings.push('未排入第二兴趣，请在自由加站中查找。');
  }
  if (result.error) return fail(result.error, count);
  const points = result.ids.map((i) => chosen[i]);
  const must = requiredIndex === -1 ? [] : [result.ids.indexOf(requiredIndex)];
  const reserve = chosen.filter((p, i) => !result.ids.includes(i)).slice(0, 2);
  if (points.length === 1) warnings.push('当前条件只能安排一站，可增加时间或扩大搜索半径。');
  if ([...points, ...reserve].some((p) => p[4].includes('名录坐标')))
    warnings.push('名录坐标仅供参考，请核实地点与入口。');
  if ([...points, ...reserve].some((p) => /需许可|需单位|校园许可|存续待核|仅可外观/.test(p[4])))
    warnings.push('部分站点需确认存续、参观许可或仅可外观。');
  return { points, reserve, must, count, warning: warnings.join('') };
}
