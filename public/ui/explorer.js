import { exploreQuery, interests, shDistricts, nearbyTerms } from '../core/query.js';
import { discover } from '../core/discover.js';
import { spot, plan } from '../core/routing.js';
import { valid } from '../core/theme.js';

const locationToken = name=>name.normalize('NFKC').replace(/[()·\s]/g,'').replace(/^(上海市?|杭州市?)/,'');
const isStation = s=>/地铁站|火车站|公交站/.test(s);
const explorerKind = x=>x.kind||'walk';
function nearbyChoices(points, kind) {
  if(kind==='red') return points;
  const seen=new Set();
  return points.filter(p=>{
    if(/办公室|管理处|管理所|警务|公厕|停车|出入口|[东西南北]门|服务点|工作站|售票|垃圾|厕所|售货|小卖部/.test(p[0]))return false;
    const key=p[0].split(/[-－（(]/)[0];
    if(seen.has(key))return false;
    seen.add(key);
    return true;
  });
}
export function attachExplorer({$,walks,read,loadWalk,api,apiFailure,render,esc,routeListLimit,isHome}) {
  let generation=0, last=null, activeTab='全部', activeCollection='';
  const setNote=(s,error=false)=>{
    $('feedback').textContent=s;
    if(!isHome()) $('planMessage').textContent=s;
    $('feedback').classList.toggle('error',error);
  };
  const value=(id,v)=>{$(id).value=String(v??'');};
  const options=(title,items)=>'<option value="">'+title+'</option>'+items.map(x=>'<option>'+esc(x)+'</option>').join('');
  const examples={
    walk:[['春日赏花','春天赏花'],['秋日彩叶','秋叶'],['街道探索','愚园路附近看老洋房，两小时']],
    red:[['虹口文学','虹口区文学出版研学，带学生走两小时'],['黄浦初心','黄浦区建党初心研学，两小时'],['指定起点','从四川北路地铁站出发，带小学生研学两小时，必去中共四大纪念馆']]
  };
  function setFields(spec={}) {
    value('district',spec.district);value('interest',spec.topic);value('duration',spec.budget||120);
    value('visitSeason',spec.season==='四季'?'':spec.season);
    value('audience',spec.audience);value('anchor',spec.place);
    value('requiredStop',spec.required);value('radius',spec.radius??1800);
    value('depart',spec.start||'09:00');
  }
  function refresh(w) {
    generation++;
    last=null;
    $('discoverResult').hidden=true;
    $('startMap').disabled=$('resume').disabled=$('submitWords').disabled=$('generate').disabled=false;
    $('feedback').classList.toggle('error',false);
    const kind=explorerKind(w),red=kind==='red',collection=w.city+kind;
    const local=collection==='上海walk';
    $('collectionTitle').textContent=(red?'精选研学':'精选漫步')+' · '+walks.filter(x=>x.city===w.city && explorerKind(x)===kind).length+' 条';
    if(collection!==activeCollection) {
      $('district').innerHTML=options('全市',shDistricts);
      $('interest').innerHTML=options('不限主题',interests[kind]);
      $('districtLabel').hidden=!red;
      $('seasonLabel').hidden=red;
      $('builderTitle').textContent=red?'智能研学组线 · 组合筛选':'自选起点、兴趣与时长';
      $('builder').open=red;
      $('words').placeholder=red?'试试「虹口研学两小时」':local?'试试「思南路，慢走两小时」':'输入街道、景点或漫游需求';
      $('anchor').placeholder=red?'可选，如四川北路地铁站':'可选，输入街道或景点';
      $('buildHint').textContent='有起点时按直线半径找周边。联网会查询地名与周边，步行道路可另行校准。';
      $('quickRoutes').innerHTML=w.city==='上海'?examples[kind].map(([label],i)=>'<button data-example="'+i+'">'+label+'</button>').join(''):'';
      activeTab='全部';
      activeCollection=collection;
      setFields();
    }
    const tabs=['全部','热门街区','四季灵感'];
    const tabOf=x=>x.season==='四季'?'热门街区':'四季灵感';
    if(local && activeTab!=='全部' && walks.includes(w) && tabOf(w)!==activeTab)activeTab='全部';
    function selectTab(tab) {
      activeTab=tab;
      $('choiceTabs').innerHTML=local?tabs.map(t=>'<button data-tab="'+t+'" aria-pressed="'+(t===tab)+'" class="'+(t===tab?'on':'')+'">'+t+'</button>').join(''):'';
      for(const button of $('choices').querySelectorAll?.('[data-w]')||[]) {
        button.hidden=local && tab!=='全部' && tabOf(walks[button.dataset.w])!==tab;
      }
      $('choices').scrollTop=0;
      routeListLimit();
    }
    selectTab(activeTab);
    $('choiceTabs').onclick=e=>{const tab=e.target.dataset.tab;if(tabs.includes(tab))selectTab(tab);};
    $('quickRoutes').onclick=e=>{
      const example=examples[kind][e.target.dataset.example];
      if(example){value('words',example[1]);return ask();}
    };
  }
  async function resolve(text,spec,asOrigin,isCurrent) {
    if(!text) return [];
    const normalizeName=locationToken(text);
    if(!normalizeName)throw Error('请填写具体的地点名称。');
    const exact=p=>locationToken(p[0])===normalizeName;
    const themes=walks.filter(w=>w.city===spec.city);
    const local=themes.flatMap(x=>x.points).filter(exact);
    if(asOrigin&&!local.length&&!read().web) {
      const theme=themes.find(w=>w.name.split(' · ')[0]===text);
      if(theme)local.push(theme.points[0]);
    }
    const library=read().sites.filter(s=>spec.city==='上海'&&locationToken(s.name)===normalizeName)
      .map(s=>[s.name,s.lng,s.lat,20,[s.src==='catalog'?'名录坐标待核实':'高德历史匹配',s.dist,s.st].filter(Boolean).join(' · ')]);
    let online=[];
    if(read().web && (!local.length || spec.district || asOrigin)) {
      try { online=await api('search',{city:spec.city,q:text}); }
      catch(e) { if(!local.length && !library.length)throw Error(apiFailure(e)); }
      if(!isCurrent())return [];
    }
    const unique=new Set();
    const locations=[...online,...local,...library].filter(p=>{
      if(unique.has(spot(p))||(!local.includes(p)&&!exact(p)&&(!locationToken(p[0]).includes(normalizeName)||/停车|办事处入口|售票|公交站|交叉口|出入口/.test(p[0]))))return false;
      unique.add(spot(p));return true;
    });
    const score=p=>(exact(p)?20:0)+(spec.district&&p[4].includes(spec.district)?5:0);
    locations.sort((a,b)=>score(b)-score(a));
    if(!locations.length)throw Error('未找到'+(asOrigin?'起点':'必去点')+'「'+text+'」。'+(read().web?'请填写更完整的地名。':'请用已配置高德服务的版本，或选内置站点。'));
    return locations.filter(p=>!exact(locations[0])||exact(p)).map(p=>[p[0],p[1],p[2],
      asOrigin&&(isStation(p[0])||/路$|街$|大道$/.test(p[0]))?5:p[3],p[4].slice(0,160)]);
  }
  async function generate(spec,previous=null,select=0,change=false) {
    const id=++generation, before=read().seq;
    const current=()=>id===generation&&before===read().seq;
    const red=spec.kind==='red';
    if(red && spec.city!=='上海')return setNote('上海红途目前仅支持上海，请切换城市。',true);
    if(spec.radius<100||spec.radius>10000||!Number.isInteger(spec.radius))return setNote('请把搜索半径设在 100 至 10000 米。',true);
    const budget=spec.budget||120, start=spec.start||'09:00',buffer=red?5:0;
    const speed=spec.speed||'4.5';
    $('startMap').disabled=$('resume').disabled=$('submitWords').disabled=$('generate').disabled=true;
    const previousIDs=read().ids.map(i=>spot(read().pts[i])).join('|');
    if(!change)setNote(spec.place||spec.required?'正在定位并筛选附近地点…':'正在组合符合条件的站点…');
    try {
      const starts=previous?.starts||await resolve(spec.place,spec,true,current);
      if(!current())return;
      const anchor=starts[select]||null;
      const required=(previous?previous.required:(await resolve(spec.required,spec,false,current))[0])||null;
      if(!current())return;
      let warning=change?previous.warning:'', online=change?previous.online:[];
      const centre=anchor||required;
      if(!centre && spec.district && read().web && !change) {
        const sample=discover({...spec,budget,buffer,speed:+speed,walks,sites:read().sites,anchor:null,required:null});
        if(sample.points.length<2||sample.points.some(p=>p[4].includes('名录坐标'))) {
          const terms={'抗战记忆':'淞沪抗战','建党初心':'中共','英烈缅怀':'烈士','名人故居':'故居','文学出版':'鲁迅','革命旧址':'革命旧址'};
          const term=red?(terms[spec.topic]||'纪念馆'):(nearbyTerms[spec.topic]?.split('|')[0]||'公园');
          try {
            const results=await api('search',{city:spec.city,q:spec.district+' '+term});
            online=nearbyChoices(results.filter(p=>p[4].includes(spec.district)&&!/领票处|停车|公交站|分店|售票|门卫|餐厅|服务站|号门|入口|出口|办公|便利店|商店|酒店|宾馆|管理处/.test(p[0])),spec.kind);
          }catch(e){warning=apiFailure(e);}
        }
      }
      if(centre && read().web && !change) {
        try {
          const fetchPlaces=async q=>nearbyChoices(await api('nearby',{center:spot(centre),radius:spec.radius,type:spec.kind,q}),spec.kind);
          online=await fetchPlaces(spec.coffee&&spec.topic==='咖啡美食'?'咖啡':nearbyTerms[spec.topic]||'');
          if(!current())return;
          if(!red && spec.extraTopic){
            const extras=await fetchPlaces(spec.coffee?'咖啡':nearbyTerms[spec.extraTopic]);
            online.push(...extras);
          } else if(!red && online.length<4)online.push(...await fetchPlaces(spec.topic?'':'美术馆|故居|书店|博物馆|艺术中心'));
        }catch(e) {warning='周边服务未完成，已用可用地点。'+apiFailure(e);}
      }
      if(!current())return;
      let variant=change?previous.variant+1:0;
      const base={...spec,budget,speed:+speed,buffer,anchor,required,walks,sites:read().sites,online};
      let r,points,entry,diff=false;
      for(let attempt=0;attempt<(change?6:1);attempt++,variant++) {
        r=discover({...base,variant});
        if(r.points.length<2)continue;
        points=[...r.points,...(red?r.reserve||[]:[])];
        const withFlags=points.map((p,i)=>Object.assign([...p],{must:r.must.includes(i)}));
        entry=plan(withFlags,budget,+speed,read().historical,{buffer});
        if(entry.error||entry.ids.length<2)continue;
        diff=entry.ids.map(i=>spot(points[i])).join('|')!==previousIDs;
        if(!change||diff)break;
      }
      if(change&&!diff)return setNote('当前条件下没有更多不同走法。请扩大半径、增加时间或改换主题。');
      if(!points||entry.error||entry.ids.length<2)throw Error([warning,entry?.error,r.warning||'无法安排两站，请增加时长或放宽筛选。'].filter(Boolean).join(' '));
      const name=[spec.place||spec.district||spec.city,spec.topic||(red?'红色研学':'自由漫步')].join(' · ').slice(0,35);
      const origin=anchor?'起点为'+anchor[0]+'。':'';
      const note=[origin,['赏花','秋叶'].includes(spec.topic)?'花期和叶色以当天为准。':'',spec.audience?spec.audience+'同行。':'',red?'每次集合预留 5 分钟。':'', '出发前请核实位置及开放情况。'].join('');
      const w={name,kind:spec.kind,city:spec.city,season:red?'四季':spec.season||'四季',tags:'自主组线 '+name,
        start,budget,buffer,tip:note,points,must:r.must,generated:true};
      if(!valid(w))throw Error('请核对输入的地点和时长，暂未生成有效路线。');
      const message=[online.length?'已检索高德':centre&&centre[4].includes('高德在线')?'高德定位':'本地选点',r.count+' 处匹配点',entry.ids.length+' 站入选',
        [spec.district,spec.topic,spec.extraTopic,spec.audience].filter(Boolean).join(' / '),r.warning,warning].filter(Boolean).join(' · ');
      loadWalk(w,{speed,response:message});
      setFields(spec);
      last={spec,starts,required,online,variant,select,warning};
      $('builder').open=red;
      $('discoverResult').hidden=false;
      $('alternativeLabel').hidden=starts.length<2;
      $('alternatives').innerHTML=starts.map((p,i)=>'<option value="'+i+'">'+esc(p[0]+' · '+p[4].replace('高德在线 · ',''))+'</option>').join('');
      value('alternatives',select);
    }catch(e) {
      if(!current())return;
      if(previous)value('alternatives',previous.select);
      setNote(e.message+' 已保留原行程。',true);
      if(explorerKind(read().walk)===spec.kind){setFields(spec);$('builder').hidden=false;$('builder').open=true;$('showFilters').setAttribute('aria-expanded','true');}
    } finally {
      if(id===generation) {
        $('startMap').disabled=$('resume').disabled=$('submitWords').disabled=$('generate').disabled=false;
        if(before!==read().seq)setNote('行程已更改，已取消之前的组线请求。');
      }
    }
  }
  function ask(e) {
    e?.preventDefault();
    cancel();
    const q=$('words').value.trim();
    if(!q){setNote('输入一个地名或选一条下方推荐路线。');return $('words').focus();}
    const spec=exploreQuery(q,walks,read().walk);
    if(spec.budget&&(spec.budget<15||spec.budget>720))return setNote('可用时间范围为 15 至 720 分钟。',true);
    if(spec.preset) {
      const {preset,start,budget,speed}=spec;
      loadWalk(preset,{start,budget,speed,response:'精选 · '+preset.name});
      return;
    }
    if(spec.adjust) {
      if(!spec.budget&&!spec.start&&spec.speed==='4.5'&&!/正常|常规/.test(q))return setNote('请填入更明确的起点或选择精选路线。',true);
      if(spec.start)value('start',spec.start);
      if(spec.budget)value('budget',spec.budget);
      if(spec.speed!=='4.5'||/正常|常规/.test(q))value('speed',spec.speed);
      render();return setNote('已调整当前行程的时间或步速。');
    }
    return generate(spec);
  }
  $('ask').onsubmit=ask;
  $('words').onkeydown=e=>{
    if(e.key==='Enter' && !e.isComposing && !e.shiftKey) {e.preventDefault();return ask();}
  };
  $('buildTrip').onsubmit=e=>{
    e.preventDefault();
    const {walk:w}=read(),kind=explorerKind(w),audience=$('audience').value;
    value('words','');
    return generate({city:w.city,kind,district:kind==='red'?$('district').value:'',topic:$('interest').value,
      season:$('visitSeason').value||'四季',audience,place:$('anchor').value.trim(),required:$('requiredStop').value.trim(),
      radius:+$('radius').value,start:$('depart').value,budget:+$('duration').value,speed:['亲子','学生','长者'].includes(audience)?'3':'4.5'});
  };
  $('alternatives').onchange=()=>last&&generate(last.spec,last,+$('alternatives').value);
  $('different').onclick=()=>last&&generate(last.spec,last,last.select,true);
  $('openResult').onclick=()=>{if(!$('whole').disabled)$('whole').click();else setNote('行程存在冲突，请调整时间与必去地点。',true);};
  function cancel() {
    generation++;
    if($('generate').disabled)setNote('条件已更改，请重新生成。');
    $('startMap').disabled=$('resume').disabled=$('submitWords').disabled=$('generate').disabled=false;
    $('discoverResult').hidden=true;
  }
  $('clearCriteria').onclick=()=>{cancel();setFields();value('words','');setNote('筛选已清除，当前行程保留。');};
  $('words').oninput=$('buildTrip').oninput=cancel;
  return refresh;
}
