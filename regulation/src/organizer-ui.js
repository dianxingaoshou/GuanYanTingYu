import {organizerRequest, organizerSuggestions} from './organizer.js';

const stages = ['summary','perspective','action'];
const stagePanels = ['organizer-facts','organizer-perspective','organizer-next-action'];
const targets = ['organizer-event','organizer-expression','organizer-action'];

export function mountOrganizer({api, getSession, isCloud, changed, finish, notify}) {
  const $ = id => document.getElementById(id);
  let displayed = null, sequence = 0, waiting = false, transitioning = false;

  function clearSuggestions() {
    sequence++;
    if (waiting) api.cancelOrganize();
    waiting = false;
    $('organizer-suggestions').replaceChildren();
    $('organizer-message').textContent = '';
    $('organizer-suggest').disabled = false;
  }

  function render(record) {
    const active = record?.activity==='organizer' && record.status==='running';
    $('organizer').hidden = !active;
    if (!active) { displayed=null; return; }
    const index = record.index;
    const key = `${record.id}/${index}`;
    if (displayed !== key) {
      clearSuggestions();
      displayed = key;
      const draft = record.workbench;
      $('organizer-original').textContent = record.context.situation;
      $('organizer-event').value = draft.facts;
      $('organizer-thought').value = draft.thought;
      $('organizer-expression').value = draft.perspective;
      $('organizer-action').value = draft.action;
    }
    stagePanels.forEach((id,i)=>{$(id).hidden=i!==index;});
    $('organizer-suggest').hidden = !isCloud();
    $('organizer-back').hidden = index===0;
    $('organizer-keep').hidden = index!==1 || !record.workbench.thought;
    $('organizer-skip').hidden = index===0;
    $('organizer-skip').textContent = index===2 ? '跳过行动并复测' : '跳过换个角度';
    $('organizer-handoff').hidden = index!==2;
    $('organizer-continue').textContent = index===2 ? '保存并复测' : '确认并继续';
  }

  function activeSession() {
    const session=getSession();
    return session?.record.status==='running' && session.record.activity==='organizer' ? session : null;
  }

  async function advance(choice) {
    const session=activeSession();
    if (!session || transitioning) return;
    const record=session.record, index=record.index, draft=record.workbench;
    let skipped = false;
    if (index===0) {
      const facts=$('organizer-event').value.trim(), thought=$('organizer-thought').value.trim();
      if (!facts) throw Error('请先写下你能确认的事。');
      if (facts!==draft.facts || thought!==draft.thought) Object.assign(draft,{perspective:'',perspectiveChoice:null,action:''});
      Object.assign(draft,{facts,thought});
    } else if (index===1) {
      const choiceText=choice==='keep' ? draft.thought : $('organizer-expression').value.trim();
      if (choice!=='skip' && !choiceText) throw Error('请写下你认可的表达，或选择跳过。');
      const perspective=choice==='skip' ? '' : choiceText;
      const decision=choice==='skip' ? 'skipped' : choice==='keep' ? 'kept' : 'confirmed';
      if (perspective!==draft.perspective || decision!==draft.perspectiveChoice) draft.action='';
      Object.assign(draft,{perspective,perspectiveChoice:decision});
      skipped=choice==='skip';
    } else {
      const action=$('organizer-action').value.trim();
      if (choice!=='skip' && !action) throw Error('请写下一小步，或选择跳过行动。');
      draft.action=choice==='skip' ? '' : action;
      skipped=choice==='skip';
    }
    clearSuggestions();
    transitioning=true;
    try {
      session.next(!skipped);
      if (index===2) await finish(choice==='handoff' ? draft.action : null);
      else await changed();
    } finally { transitioning=false; }
  }

  async function suggest() {
    const session=activeSession();
    if (!session || !isCloud() || waiting) return;
    const {index,workbench,context}=session.record;
    const stage=stages[index];
    const input=organizerRequest(stage,{...workbench,situation:context.situation});
    clearSuggestions();
    const revision=sequence;
    const token=session.token();
    waiting=true;
    $('organizer-suggest').disabled=true;
    $('organizer-message').textContent='正在准备本步骤的候选。';
    const stillCurrent=()=>revision===sequence && getSession()===session && session.matches(token);
    try {
      const {suggestions}=organizerSuggestions(await api.organize(input),stage);
      if (!stillCurrent()) return;
      $('organizer-message').textContent='点击候选可放入编辑框。核对和修改后，由你确认。';
      for (const text of suggestions) {
        const candidate=document.createElement('button');
        candidate.className='organizer-candidate';
        candidate.textContent=text;
        candidate.addEventListener('click',()=>{
          if (!stillCurrent()) return;
          $(targets[index]).value=text;
          $(targets[index]).focus();
        });
        $('organizer-suggestions').append(candidate);
      }
    } catch {
      if (stillCurrent()) $('organizer-message').textContent='暂时没有收到可用候选。你可以手动填写，或再试一次。';
    } finally {
      if (revision===sequence) {waiting=false;$('organizer-suggest').disabled=false;}
    }
  }

  const run = (id, callback)=>$(id).addEventListener('click',async()=>{
    try {await callback();} catch (error) {notify(error.message);}
  });
  run('organizer-suggest',suggest);
  run('organizer-continue',()=>advance('confirm'));
  run('organizer-keep',()=>advance('keep'));
  run('organizer-skip',()=>advance('skip'));
  run('organizer-handoff',()=>advance('handoff'));
  run('organizer-back',async()=>{
    const session=activeSession();
    if (!session || !session.record.index || transitioning) return;
    clearSuggestions();
    session.record.index--;
    session.record.version++;
    session.record.stepOutcomes.length=session.record.index;
    session.event('organizer_returned_to_step',{index:session.record.index});
    await changed();
  });
  return {render, clearSuggestions};
}
