const {app, BrowserWindow, ipcMain, dialog, safeStorage} = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const {resolveGatewayUrl} = require('./gateway-url.cjs');
if (process.env.STUDIO_TEST_DATA) app.setPath('userData', path.resolve(process.env.STUDIO_TEST_DATA));
let state, window, pending = new Map(), queue = Promise.resolve();
const voiceModes = ['local','gateway','system'];
const localVoiceUrl = 'http://127.0.0.1:8801/v1/audio/speech';
const localVoiceStyle = 'Use a warm Mandarin speaking voice as if talking gently to a close friend. Ask with light curiosity, pause briefly, and end softly.';
const defaults = () => ({records: [], memories: [], settings: {
  gateway: 'http://127.0.0.1:8787', token: '', cloud: false, persist: false, voiceMode: 'local'
}});
const dataPath = () => path.join(app.getPath('userData'), 'studio.json');
const sessionOnlyRecords = new Set();
const sessionOnlyMemories = new Set();
function visible() { return {...state, settings: {...state.settings, token: '', hasToken: !!state.settings.token, sessionOnlyRecordIds:[...sessionOnlyRecords], sessionOnlyMemoryIds:[...sessionOnlyMemories]}}; }
function persist() {
  if (!state.settings.persist) {
    for (const r of state.records) sessionOnlyRecords.add(r.id);
    for (const m of state.memories) sessionOnlyMemories.add(m.id);
  }
  const records = state.settings.persist ? state.records.filter(r => !sessionOnlyRecords.has(r.id)).map(r => {
    const copy = {...r};
    if (sessionOnlyRecords.has(copy.previousId)) delete copy.previousId;
    if (sessionOnlyRecords.has(copy.rootId)) delete copy.rootId;
    return copy;
  }) : [];
  const memories = state.settings.persist ? state.memories.filter(m => !sessionOnlyMemories.has(m.id) && !sessionOnlyRecords.has(m.recordId)) : [];
  const payload = JSON.stringify({...state, records, memories});
  queue = queue.catch(()=>{}).then(async () => {
    await fs.mkdir(path.dirname(dataPath()), {recursive: true});
    // 临时文件名带进程号和时间戳：另一个实例或上一轮残留都不会与本进程共用同一个文件。
    const temp = `${dataPath()}.${process.pid}.${Date.now()}.tmp`;
    try {
      await fs.writeFile(temp, payload, {mode: 0o600});
      await fs.rename(temp, dataPath());
    } catch (error) {
      await fs.rm(temp, {force: true}).catch(()=>{});
      throw error;
    }
  }); return queue;
}
async function remote(route, payload, scope = route) {
  if (!state.settings.cloud) throw Error('请先在设置中允许云端处理');
  const target = resolveGatewayUrl(state.settings.gateway, route);
  const controller = new AbortController(); pending.set(controller, scope);
  const timeout = setTimeout(()=>controller.abort(new Error('网关响应超时')), 45000);
  try {
    const token = state.settings.token ? safeStorage.decryptString(Buffer.from(state.settings.token, 'base64')) : '';
    let response;
    try {
      response = await fetch(target, {method: 'POST', headers: {'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})}, body: JSON.stringify(payload), signal: controller.signal, redirect: 'error'});
    } catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason;
      throw Error('无法连接规划网关，请检查网关是否运行及网络连接', {cause:error});
    }
    if (!response.ok) throw Error(`网关请求失败（${response.status}），请检查服务与配置`);
    const body = await response.text(); if (body.length > 12000000) throw Error('网关响应过大');
    return JSON.parse(body);
  } finally { clearTimeout(timeout); pending.delete(controller); }
}
function cancelRequests(route) {
  for (const [controller, pendingRoute] of pending) {
    if (!route || pendingRoute === route) controller.abort();
  }
}

async function speech(payload, scope) {
  const {text} = payload ?? {};
  if (typeof text !== 'string' || !text.trim() || text.length > 500) throw Error('语音文本无效');
  if (state.settings.voiceMode === 'gateway') return remote('/speech', {text}, scope);
  if (state.settings.voiceMode !== 'local') throw Error('当前使用系统语音');

  const controller = new AbortController();
  pending.set(controller, scope);
  const timeout = setTimeout(()=>controller.abort(), 25000);
  try {
    const response = await fetch(localVoiceUrl,{
      method:'POST', redirect:'error', signal:controller.signal,
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        model:'qwen3-tts-customvoice', voice:'serena', language:'zh',
        input:text, instructions:localVoiceStyle, response_format:'mp3'
      })
    });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) {
      controller.abort();
      throw Error('本机 Serena 返回了无效音频');
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > 8000000) {
        controller.abort();
        throw Error('本机语音响应过大');
      }
      chunks.push(chunk);
    }
    if (!bytes) throw Error('本机语音响应为空');
    return {audio:Buffer.concat(chunks).toString('base64'),mime:'audio/mpeg'};
  } finally {
    clearTimeout(timeout);
    pending.delete(controller);
  }
}

// 读不出档案时先另存备份再以空档案启动：否则损坏的文件会让应用再也打不开。
class StartupAbort extends Error {}
let startupNotice = null;
async function backupUnreadable(reason) {
  const backup = `${dataPath()}.broken-${Date.now()}`;
  try {
    await fs.rename(dataPath(), backup);
  } catch {
    dialog.showErrorBox('记录读取失败',
      `无法读取 ${dataPath()}（${reason}）。\n也无法备份该文件，应用将退出。请先手动备份，再删除或改名后重新启动。`);
    throw new StartupAbort('记录文件无法读取');
  }
  startupNotice = {type: 'warning', title: '记录读取失败',
    message: '原记录文件无法读取，已另存备份。',
    detail: `备份文件：${backup}\n应用将以空档案启动，之后的保存不会覆盖这份备份。`,
    buttons: ['知道了']};
}
async function loadState() {
  state = defaults();
  let text;
  try {
    text = await fs.readFile(dataPath(), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return;
    await backupUnreadable('读取失败');
    return;
  }
  let saved;
  try {
    saved = JSON.parse(text);
  } catch {
    await backupUnreadable('不是有效的 JSON');
    return;
  }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    await backupUnreadable('结构不是本应用的档案');
    return;
  }
  // 字段存在但不是数组（包括 null、对象）同样视为损坏：先备份，避免之后保存直接覆盖原文件。
  const wrongRecords = 'records' in saved && !Array.isArray(saved.records);
  const wrongMemories = 'memories' in saved && !Array.isArray(saved.memories);
  if (wrongRecords || wrongMemories) {
    await backupUnreadable('结构不是本应用的档案');
    return;
  }
  const settings = saved.settings && typeof saved.settings === 'object' ? saved.settings : {};
  state = {...state, records: saved.records ?? [], memories: saved.memories ?? [], settings: {...state.settings, ...settings}};
  if (!voiceModes.includes(state.settings.voiceMode)) state.settings.voiceMode = 'local';
}

async function start() {
  await loadState();
  // 未结束活动恢复为中止，不自动播放或把关闭应用视为完成。
  for (const r of state.records) {
    if (!r || typeof r !== 'object') continue;
    if (!Array.isArray(r.events)) r.events = [];
    if (['ready','running'].includes(r.status)) {
      delete r.suspendedAt; r.status='cancelled'; r.endedAt=new Date().toISOString();
      r.version = (Number.isInteger(r.version) ? r.version : 0) + 1;
      r.events.push({at:r.endedAt,type:'interrupted_by_exit'});
    }
  }
  ipcMain.handle('load', () => visible());
  ipcMain.handle('save', async (_, data) => {
    if (!Array.isArray(data.records) || !Array.isArray(data.memories) || JSON.stringify(data).length > 5000000) throw Error('记录格式或大小不合法');
    state.records = data.records; state.memories = data.memories; await persist(); return true;
  });
  ipcMain.handle('configure', async (_, settings) => {
    const next = {...state.settings, gateway: String(settings.gateway || '').trim(), cloud: settings.cloud === true, persist: settings.persist === true};
    if (voiceModes.includes(settings.voiceMode)) next.voiceMode = settings.voiceMode;
    if (settings.token) {
      if (!safeStorage.isEncryptionAvailable()) throw Error('系统凭据加密不可用');
      next.token = safeStorage.encryptString(settings.token).toString('base64');
    }
    if (settings.clearToken) next.token = '';
    state.settings = next; await persist(); return visible().settings;
  });
  ipcMain.handle('plan', (_, payload) => remote('/plan', payload));
  ipcMain.handle('speech', (_, payload) => speech(payload, '/speech'));
  ipcMain.handle('memory', (_, payload) => remote('/memory', payload));
  ipcMain.handle('organize', (_, payload) => remote('/organize', payload));
  ipcMain.handle('dialogue', (_, payload) => remote('/dialogue', payload));
  ipcMain.handle('dialogue-speech', (_, payload) => speech(payload, 'dialogue-speech'));
  ipcMain.on('cancel', () => cancelRequests());
  ipcMain.on('cancel-speech', () => cancelRequests('/speech'));
  ipcMain.on('cancel-organize', () => cancelRequests('/organize'));
  ipcMain.on('cancel-dialogue', () => cancelRequests('/dialogue'));
  ipcMain.on('cancel-dialogue-speech', () => cancelRequests('dialogue-speech'));
  ipcMain.handle('export', async () => {
    const result = await dialog.showSaveDialog(window, {defaultPath: 'regulation-records.json', filters:[{name:'JSON',extensions:['json']}]});
    if (result.canceled) return false;
    await fs.writeFile(result.filePath, JSON.stringify({records:state.records,memories:state.memories},null,2)); return true;
  });
  window = new BrowserWindow({width:1180,height:830,minWidth:940,minHeight:700,backgroundColor:'#f6f7f3',autoHideMenuBar:true,
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate', e=>e.preventDefault());
  await window.loadFile(path.join(__dirname,'../src/index.html'));
  // 备份提示放在窗口之后，避免在界面出现前阻塞启动。
  if (startupNotice) { dialog.showMessageBox(window, startupNotice).catch(()=>{}); startupNotice = null; }
}

// 单实例：两个进程各持一份内存态、共用同一个 studio.json，后保存的会静默覆盖先前的记录。
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
  app.whenReady().then(start).catch(error => {
    if (!(error instanceof StartupAbort)) dialog.showErrorBox('应用启动失败', `${error?.message ?? error}`);
    app.quit();
  });
} else {
  app.quit();
}
app.on('window-all-closed', () => { cancelRequests(); app.quit(); });
