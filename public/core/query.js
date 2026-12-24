import { classifyPace, requestParams, matchWalk } from './intent.js';

export const shDistricts = '黄浦区 徐汇区 长宁区 静安区 普陀区 虹口区 杨浦区 浦东新区 宝山区 闵行区 嘉定区 松江区 青浦区 奉贤区 金山区 崇明区'.split(' ');
export const interests = {
  red:['建党初心','文学出版','抗战记忆','英烈缅怀','名人故居','纪念场馆','革命旧址'],
  walk:['建筑街巷','滨水风光','公园绿地','博物美术','咖啡美食','赏花','秋叶','夜景']
};
const interestMatches = {
  red:[/建党|党史|初心/,/文学|出版|鲁迅文学/,/抗战|抗日|淞沪/,/英烈|缅怀|烈士纪念/,/名人故居|革命人物/,/纪念场馆|场馆参观/,/革命旧址/],
  walk:[/洋房|建筑|弄堂|街巷|老宅/,/滨江|滨水|江边|沿河|江景/,/公园|绿地|草坪/,/看展|博物|美术|展览|艺术/,/咖啡|美食|小吃|甜品/,/赏花|樱花|看花|赏樱/,/秋叶|彩叶|赏叶|红叶|银杏|枫叶|赏秋/,/夜景|夜游/]
};
export const nearbyTerms = {
  建筑街巷:'故居|历史建筑|老洋房|公馆|文化街区|博物馆',
  滨水风光:'滨江|步道|码头|桥|亲水平台|滨水',
  公园绿地:'公园|绿地|花园|绿道',
  博物美术:'美术馆|博物馆|画廊|展览馆|艺术中心',
  咖啡美食:'咖啡|甜品|老字号|小吃',
  赏花:'樱花|花园|公园|植物园|花海',
  秋叶:'公园|银杏|枫叶|梧桐|绿地',
  夜景:'滨江|夜景|步行街|观景台|夜市',
};
const cleanLocation = s=>s.trim().replace(/^(?:上海市?|杭州市?|请帮我|帮我|直接|麻烦|我想|想要|想去|想逛|我要|我|打算|计划|希望|安排|去|走走|逛逛|游览|探索|游玩|在|从|到|沿着|沿|带爸妈|带孩子|带小学生|带父母|周末|周[一二三四五六日天]|本周|明天|今天|早上|上午|下午|晚上|傍晚|春天|夏天|秋天|冬天|[一二三四五六七八九十\d]+点半?|\s)+/u,'').replace(/(?:附近|周边|出发|开始|为起点|散步|漫步|打卡|游玩|研学|走走|路线|线路|逛逛|一带|的|吧)+$/u,'').trim();
export function exploreQuery(input,walks,current) {
  const q=input.normalize('NFKC').trim();
  const namedCity=walks.find(w=>q.includes(w.city))?.city;
  const city=namedCity || (walks.some(w=>w.city==='上海' && q.includes(w.name.split(' · ')[0])) || /红途|红色|研学|抗战|建党|党史|上海/.test(q)?'上海':current.city);
  const required=cleanLocation(q.match(/(?:必须(?:包含|包括|去|到|保留|经过|参观)?|必去(?:站)?|一定要去|一定要到|必到|务必去|务必包含)[：:\s]*([^，,、。！!\s]{1,45})/)?.[1]||'');
  const rest=q.replace(/(?:必须|必去|一定要去|一定要到|必到|务必)[^，,、。！!\s]*/,'');
  const first=rest.match(/从([^，,。!！\s]{1,35}?)(?:出发|开始|起步|走起|前往|到|去)/)?.[1];
  const explicit=cleanLocation(first || rest.match(/([^，,。!！\s]{1,25}?)(?:附近|周边|为起点|出发)/)?.[1] || '');
  const street=rest.match(/(?:^|从|去|到|在|沿|逛|走|上海市?|杭州市?|[\s,，])([^，,。!\s]{1,22}?(?:地铁站|火车站|公园|广场|博物馆|纪念馆|美术馆|滨江|老街|古镇|故居|旧址|大道|大街|寺|坊|路|弄|街))(?!(?:线|程|站|区|道|途|口|地铁站))/)?.[1];
  const district=city==='上海'?shDistricts.find(d=>rest.includes(d) || (rest.includes(d.slice(0,2)) && !/黄浦江|静安寺|杨浦滨江|四川北路/.test(rest))) || '':'';
  let place=cleanLocation(explicit||street||'');
  if(/^(?:尽量)?少走路$|^(?:带队|学生|短途|轻松|慢慢)?走路$/.test(place))place='';
  if(district) place=place.replace(district,'');
  if(/^(?:散步|漫步|城市|老街|参观|看|游|打卡|带队|一个|附近的|想看|只看|逛)?(?:公园|地铁站|博物馆|纪念馆|美术馆|故居|旧址|街|路线|滨江|广场)$/.test(place))place='';
  if(/^(革命旧址|名人故居|烈士故居|红色旧址|红色纪念馆)$/.test(place))place='';
  const redSignal=/名人故居|文学出版|纪念场馆|红途|红色|研学|建党|中共|党史|抗战|抗日|英烈|革命|烈士/.test(q);
  const walkSignal=/街区漫步|四季街区|赏花|秋叶|赏樱|赏秋|梧桐|拍照|散步|咖啡|漫步/.test(q);
  const named=walks.find(w=>w.city===city && (w.kind||'walk')==='walk' && q.includes(w.name.split(' · ')[0]));
  const kind=redSignal?'red':named||walkSignal?'walk':current.kind||'walk';
  const topic=interests[kind][interestMatches[kind].findIndex(r=>r.test(rest))]||'';
  const audience=/学生|少先队|班级/.test(q)?'学生':/亲子|孩子|儿童|遛娃|小孩/.test(q)?'亲子':/爸妈|老人|长者|父母|老年/.test(q)?'长者':/成人|朋友|党员/.test(q)?'成人':'';
  const season=rest.match(/[春夏秋冬]/)?.[0]||({赏花:'春',秋叶:'秋'}[topic]||'四季');
  const radius=rest.match(/(\d+(?:\.\d+)?)\s*(公里|千米|km|米)/i);
  const extraTopic=kind==='walk'&&topic!=='咖啡美食'&&/咖啡|甜品|小吃/.test(rest)?'咖啡美食':'';
  const time=requestParams(q);
  if(!time.start)time.start=/傍晚|晚上/.test(rest)?'18:00':/下午/.test(rest)?'14:00':/早上/.test(rest)?'08:00':null;
  const params={extraTopic,coffee:/咖啡/.test(rest),...time,city,kind,topic,season,audience,required,district,
    radius:radius?Math.round(+radius[1]*(radius[2]==='米'?1:1000)):1800,speed:classifyPace(q)};
  const choices=walks.filter(w=>w.city===city && (w.kind||'walk')===kind);
  const m=matchWalk(q,choices);
  const seasonal=kind==='walk'&&city==='上海'&&['赏花','秋叶'].includes(topic)?
    choices.find(w=>w.name.includes(topic==='赏花'?'春日赏花':'秋日彩叶')):null;
  const preferred=named || (rest.includes('淮海中路')?choices.find(w=>w.name.startsWith('淮海路')):null);
  const known=preferred || (m.w && m.w.points.some(p=>rest.includes(p[0]))?m.w:null);
  if(kind==='walk' && !explicit && !required && !radius && !/换一批|自由组线|重新探索/.test(q)) {
    if(known && (!params.coffee || !place)) return {...params,preset:known};
    if(!place && seasonal) return {...params,preset:seasonal};
  }
  if(kind==='red' && !explicit && !required && !radius && !district && !topic && !audience && !place && m.hits.length && !/组线|规划|组合/.test(rest))
    return {...params,preset:m.w};
  if(!place && !required && kind==='walk' && !district && !radius && m.hits.length && !/周边|附近|自由组线/.test(rest))
    return {...params,preset:m.w};
  if(!place && !district && !redSignal && !topic && !seasonal && !known && !explicit) {
    const raw=cleanLocation(rest.split(/[,。;!]/)[0].replace(/(?:散步|漫步|逛逛|走走|玩|走|逛|游玩|打卡)?[一二三四五六七八九十两半0-9]+(?:个?小时|分钟).*$/u,''));
    if(!m.hits.length && /^[\p{L}\d·]{2,18}$/u.test(raw) && !/慢走|快走|正常|步速|出发|改成|改为|缩短|时间|半天|散步|路线|带队|带学生|看展|时长|预算|调到|步行|红色|推荐|调整|不赶时间/.test(raw))place=raw;
  }

  if(!place && !topic && !district && !required && !redSignal && !seasonal && !m.hits.length && !radius)
    return {...params,adjust:true};
  return {...params,place:place||''};
}
