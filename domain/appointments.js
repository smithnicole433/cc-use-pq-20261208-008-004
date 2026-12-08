import {pointInDay,timeLabel} from './community.js';

export function verifyWindows(windows,services) {
  if (!Array.isArray(windows)) throw new Error('缺少时段');
  const byId=new Map(services.map(service=>[service.id,service]));
  const ids=new Set();
  for (const item of windows) {
    const service=byId.get(item.service);
    if (!service||typeof item.id!=='string'||ids.has(item.id)||
        !Number.isInteger(item.start)||!Number.isInteger(item.end)||
        item.start<service.opens||item.end>service.closes||item.start>=item.end||
        !Number.isSafeInteger(item.capacity)||item.capacity<1||
        !Number.isSafeInteger(item.remaining)||item.remaining<0||item.remaining>item.capacity||
        !Array.isArray(item.days)||!item.days.length||
        item.days.some(day=>!service.days.includes(day))) {
      throw new Error('服务时段无效');
    }
    ids.add(item.id);
  }
  return windows;
}

export function availableWindows(windows,service,criteria) {
  pointInDay(criteria.day,criteria.minutes);
  const lead=criteria.travelSeconds??0;
  const group=criteria.people??1;
  if (!Number.isFinite(lead)||lead<0||!Number.isInteger(group)||group<1||group>12) {
    throw new Error('出行人数或路程无效');
  }
  const arrival=criteria.minutes*60+Math.ceil(lead);
  return windows.filter(item=>item.service===service.id&&item.days.includes(criteria.day))
    .sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id))
    .map(item=>{
      const expired=arrival>=item.end*60;
      const late=arrival>item.start*60;
      const enough=item.remaining>=group;
      const available=!expired&&enough;
      return {
        id:item.id,
        label:item.label,
        start:item.start,
        end:item.end,
        period:timeLabel(item.start)+'–'+timeLabel(item.end),
        remaining:item.remaining,
        available,
        reason:expired?'已错过':!enough?'余量不足':late?'可直接前往':'可选择',
        waitSeconds:available?Math.max(0,item.start*60-arrival):null,
      };
    });
}

export function chooseWindow(items,id) {
  const chosen=items.find(item=>item.id===id);
  if (!chosen||!chosen.available) throw new Error('所选时段当前不可办理');
  return chosen;
}

export function groupByPart(windows) {
  const groups={上午:[],下午:[],其他:[]};
  for (const item of windows) {
    const key=item.start<720?'上午':item.start<1080?'下午':'其他';
    groups[key].push(item);
  }
  return Object.entries(groups).filter(([,items])=>items.length).map(([label,items])=>({label,items}));
}

export function nextWindow(items) {
  return items.find(item=>item.available)??null;
}

const reviseKeys=['remaining','start','end','days'];

export function reviseWindows(windows,revisions) {
  if(!Array.isArray(revisions)||!revisions.length) throw new Error('缺少时段变更');
  const byId=new Map(windows.map(item=>[item.id,item]));
  for(const change of revisions) {
    const target=byId.get(change?.id);
    if(!target) throw new Error('变更时段不存在');
    const keys=Object.keys(change).filter(key=>key!=='id');
    if(!keys.length||keys.some(key=>!reviseKeys.includes(key))) throw new Error('时段变更字段无效');
    const next={...target,...Object.fromEntries(keys.map(key=>[key,change[key]]))};
    if(!Number.isSafeInteger(next.remaining)||next.remaining<0||next.remaining>next.capacity||
        !Number.isInteger(next.start)||!Number.isInteger(next.end)||
        next.start>=next.end||!Array.isArray(next.days)||!next.days.length) {
      throw new Error('时段变更无效');
    }
    Object.assign(target,Object.fromEntries(keys.map(key=>[key,next[key]])));
  }
  return windows;
}

export function createIntent(item,people) {
  if(!Number.isInteger(people)||people<1||people>12) throw new Error('出行人数或路程无效');
  return {
    id:item.id,label:item.label,period:item.period,people,
    remaining:item.remaining,start:item.start,end:item.end,
  };
}

export function reviewSelection(windows,service,intent,criteria) {
  pointInDay(criteria.day,criteria.minutes);
  const lead=criteria.travelSeconds??0;
  const group=intent?.people??criteria.people??1;
  if(!Number.isFinite(lead)||lead<0||!Number.isInteger(group)||group<1||group>12) {
    throw new Error('出行人数或路程无效');
  }
  const arrival=criteria.minutes*60+Math.ceil(lead);
  const current=windows.find(item=>item.id===intent.id&&item.service===service.id);
  const items=availableWindows(windows,service,{...criteria,people:group,travelSeconds:lead});
  const alternatives=items.filter(item=>item.available).map(item=>item.id);
  if(!current||!current.days.includes(criteria.day)) {
    return {status:'unavailable',intent,reason:'该时段已不在当日开放安排中',reasons:['schedule'],
      alternatives,items,snapshot:null};
  }
  const reasons=[];
  if(current.start!==intent.start||current.end!==intent.end) reasons.push('schedule');
  const expired=arrival>=current.end*60;
  const enough=current.remaining>=group;
  if(expired) {
    if(!reasons.includes('schedule')) reasons.push('schedule');
    reasons.push('expired');
  } else if(!enough) reasons.push('capacity');
  const snapshot=createIntent({...current,
    period:timeLabel(current.start)+'–'+timeLabel(current.end)},group);
  if(!reasons.length) {
    return {status:'confirmed',intent,reason:null,reasons:[],
      alternatives,items,item:items.find(item=>item.id===intent.id),snapshot};
  }
  const detail=[];
  if(reasons.includes('capacity')) {
    detail.push('余量由 '+intent.remaining+' 人变为 '+current.remaining+' 人，当前同行 '+group+' 人无法满足');
  }
  if(reasons.includes('schedule')) {
    detail.push('开放时间由 '+intent.period+' 调整为 '+snapshot.period);
  }
  if(reasons.includes('expired')) detail.push('按预计抵达时间该时段已错过');
  return {
    status:'changed',intent,
    reason:'您选择的「'+intent.label+'」'+detail.join('；'),
    reasons:[...new Set(reasons)],alternatives,items,snapshot,
  };
}
