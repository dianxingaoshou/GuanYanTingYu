import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveScene,relevantMemories} from '../src/memory.js';

test('手选情境与停用匹配优先，只有单一明确线索才推断',()=>{
  assert.equal(resolveScene('auto','报告的结果分析写不出来'),'report');
  assert.equal(resolveScene('auto','实验报告没写完'),null);
  assert.equal(resolveScene('presentation','我有点紧张'),'presentation');
  assert.equal(resolveScene('none','汇报前有点紧张'),null);
});

test('只选同活动、同情境、已确认的最多三条，旧的无情境偏好不发送',()=>{
  const entry = {activity:'task_split',sceneId:'report',confirmed:true};
  const memories = [1,2,3,4].map(n => ({...entry,date:`2026-11-0${n}`,text:`偏好 ${n}`}));
  memories.push({...entry,date:'2026-11-09',text:'待确认',confirmed:false},
    {...entry,date:'2026-11-09',text:'旧记录',sceneId:undefined},
    {...entry,date:'2026-11-09',text:'实验偏好',sceneId:'experiment'},
    {...entry,date:'2026-11-09',text:'休息偏好',activity:'break'});
  assert.deepEqual(relevantMemories(memories, entry).map(m=>m.text),['偏好 4','偏好 3','偏好 2']);
  assert.deepEqual(relevantMemories(memories,{...entry,sceneId:null}),[]);
});
