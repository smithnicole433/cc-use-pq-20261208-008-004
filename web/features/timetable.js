import {make,button,field,marker,serviceHeader,getJson} from '../dom.js';
import {availableWindows,chooseWindow,groupByPart,nextWindow,createIntent,reviewSelection} from '../../domain/appointments.js';

function renderList(parent,items,intent) {
  parent.replaceChildren();
  for (const group of groupByPart(items)) {
    const section=make('section','',{class:'period'});
    section.append(make('h3',group.label));
    for (const item of group.items) {
      const row=make('div','',{class:'slot','data-slot':item.id,'data-available':item.available});
      const body=make('div');
      body.append(make('strong',item.label),make('p',item.period+' · 余量 '+item.remaining+' · '+item.reason));
      if(intent&&intent.id===item.id) {
        row.dataset.intent='true';
        body.append(make('span','保留选择意图：'+intent.period+' · 当时余量 '+intent.remaining,
          {class:'intent-badge','data-intent-badge':item.id}));
      }
      const control=button(intent?.id===item.id?'已选':'选择',undefined,
        {'data-choose':item.id,'aria-pressed':intent?.id===item.id});
      control.disabled=!item.available;
      row.append(body,control);
      section.append(row);
    }
    parent.append(section);
  }
  if (!items.length) parent.append(make('p','当天没有预约时段。'));
}

function intentSnapshot() {
  return make('p','',{id:'intent-summary','data-intent-summary':''});
}

export function mountTimetable(container,{service,criteria,windows,travelSeconds}) {
  const root=make('section','',{class:'feature timetable-feature','data-feature':'slots'});
  root.dataset.refreshRequests='0';
  root.dataset.confirmRequests='0';
  root.dataset.reviewStatus='';
  root.append(serviceHeader(service));
  const people=make('input','',{type:'number',id:'people',min:1,max:12,value:1});
  const controls=make('div','',{class:'inline-form'});
  const refreshButton=button('查看可办理时段','refresh-slots');
  const syncButton=button('刷新时段余量','sync-slots');
  controls.append(field('人数',people),refreshButton,syncButton);
  const result=make('div','',{id:'slot-result',role:'status'});
  const summary=intentSnapshot();
  const confirmBar=make('div','',{id:'confirm-bar',class:'confirm-bar',hidden:'hidden'});
  const confirmButton=button('确认选择','confirm-slot');
  confirmBar.append(confirmButton);
  const list=make('div','',{id:'slots','aria-live':'polite'});
  const info=make('p',travelSeconds===null?'尚未规划路线':('按已规划路程 '+Math.ceil(travelSeconds/60)+' 分钟估算到达'));
  root.append(info,controls,result,summary,confirmBar,list);
  let intent=null;
  let items=[];
  let latest=windows;
  let token=0;

  function criteriaNow() {
    return {...criteria,people:Number(people.value),travelSeconds:travelSeconds??0};
  }

  function recompute() {
    marker('slots-update-begin');
    try {
      items=availableWindows(latest,service,criteriaNow());
      if(intent) {
        const live=items.find(item=>item.id===intent.id);
        if(live?.available) {
          result.textContent='已选择 '+live.label+' '+live.period+
            (live.remaining===intent.remaining?'':'（最新余量 '+live.remaining+' 人）')+'（仅供出行参考，确认前请刷新最新余量）';
        } else {
          result.textContent='已选意向 '+intent.label+' 当前暂不可办理，请刷新后确认或改选其他时段';
        }
      } else {
        result.textContent=nextWindow(items)?'最近可办理：'+nextWindow(items).period:'当前没有可办理时段';
      }
      const stillAvailable=Boolean(intent&&items.find(item=>item.id===intent.id)?.available);
      result.dataset.selected=stillAvailable?intent.id:'';
      summary.textContent=intent?('已选意向：'+intent.label+' '+intent.period+'，同行 '+intent.people+' 人（待确认）'):'';
      summary.dataset.intentSummary=intent?.id??'';
      confirmBar.hidden=!intent;
      renderList(list,items,intent);
    } catch (error) {
      result.textContent=error.message;
      result.dataset.selected='';
      summary.textContent='';
      summary.dataset.intentSummary='';
      confirmBar.hidden=true;
      list.replaceChildren();
      items=[];
      intent=null;
    }
    marker('slots-update-end');
  }

  function present(review,markName) {
    items=review.items;
    result.dataset.selected='';
    root.dataset.reviewStatus=review.status;
    if(review.status==='confirmed') {
      intent=review.snapshot;
      result.textContent='已确认 '+review.item.label+' '+review.item.period+
        '（余量 '+review.item.remaining+' · 仅供出行参考，不生成真实预约）';
      result.dataset.selected=intent.id;
    } else {
      intent=review.intent;
      const alternatives=review.alternatives.length
        ?'可办理的其他时段：'+review.alternatives.map(id=>items.find(item=>item.id===id).period).join('、')
        :'当前没有其他可办理时段';
      result.textContent=review.reason+'。'+alternatives;
    }
    summary.textContent=intent?('保留选择意图：'+intent.label+' '+intent.period+'，同行 '+intent.people+' 人'):'';
    summary.dataset.intentSummary=intent?.id??'';
    confirmBar.hidden=!intent;
    renderList(list,items,intent);
    marker(markName);
  }

  async function pullLatest(kind) {
    const generation=++token;
    const beginMark=kind==='confirm'?'slots-confirm-begin':'slots-sync-begin';
    const endMark=kind==='confirm'?'slots-confirm-end':'slots-sync-end';
    const countKey=kind==='confirm'?'confirmRequests':'refreshRequests';
    marker(beginMark);
    syncButton.disabled=true;
    confirmButton.disabled=true;
    root.dataset[countKey]=String(Number(root.dataset[countKey])+1);
    try {
      const fresh=await getJson('/data/windows/'+encodeURIComponent(service.id));
      if(generation===token) {
        latest=fresh;
        if(kind==='confirm') {
          if(!intent) throw new Error('请先选择一个时段');
          present(reviewSelection(latest,service,intent,criteriaNow()),endMark);
        } else {
          recompute();
          marker(endMark);
        }
      }
    } catch(error) {
      if(generation===token) {
        result.textContent='时段更新失败：'+error.message;
        result.dataset.selected='';
        marker(endMark);
      }
    } finally {
      if(generation===token) {
        syncButton.disabled=false;
        confirmButton.disabled=false;
      }
    }
  }

  controls.querySelector('#refresh-slots').addEventListener('click',recompute);
  syncButton.addEventListener('click',()=>void pullLatest('refresh'));
  confirmButton.addEventListener('click',()=>void pullLatest('confirm'));
  list.addEventListener('click',event=>{
    const id=event.target.closest('[data-choose]')?.dataset.choose;
    if (!id) return;
    try {
      const item=chooseWindow(items,id);
      intent=createIntent(item,Number(people.value));
      result.textContent='已选择 '+item.label+' '+item.period+'（仅供出行参考，确认前请刷新最新余量）';
      result.dataset.selected=id;
      summary.textContent='已选意向：'+item.label+' '+item.period+'，同行 '+intent.people+' 人（待确认）';
      summary.dataset.intentSummary=id;
      confirmBar.hidden=false;
      renderList(list,items,intent);
    } catch(error) {
      result.textContent=error.message;
      result.dataset.selected='';
    }
  });
  container.replaceChildren(root);
  recompute();
}
