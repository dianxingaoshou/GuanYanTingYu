// Same Promise surface as desktop/preload.cjs. Qt supplies the transport
// before module execution. Plain Electron continues to use its preload.
export async function connectDesktop() {
  if (window.desktop) return window.desktop;
  if (!window.qt?.webChannelTransport || !window.QWebChannel) {
    throw Error('请从桌面助手启动调节工作台。');
  }
  document.documentElement.classList.add('embedded');
  const bridge = await new Promise(resolve => {
    new window.QWebChannel(window.qt.webChannelTransport, channel => resolve(channel.objects.studio));
  });
  let serial = 0;
  const pending = new Map();
  bridge.reply.connect((key, raw) => {
    const ticket = pending.get(key);
    if (!ticket) return;
    pending.delete(key);
    const {value, error} = JSON.parse(raw);
    if (error) ticket.reject(new Error(error));
    else ticket.resolve(value);
  });
  const call = (method, payload = null) => new Promise((resolve, reject) => {
    const key = String(++serial);
    const json = JSON.stringify(payload);
    pending.set(key, {resolve, reject});
    bridge.request(key, method, json);
  });
  const api = {
    embedded: true,
    onOpen: handler => bridge.opened.connect(raw => handler(JSON.parse(raw))),
    onVoice: handler => bridge.voiceEvent.connect(raw => handler(JSON.parse(raw))),
    cancel: () => bridge.cancel(''),
    cancelSpeech: () => bridge.cancel('speech'),
    cancelOrganize: () => bridge.cancel('organize'),
    cancelDialogue: () => {bridge.cancel('dialogue');bridge.cancel('demoDialogue');},
    cancelDialogueSpeech: () => bridge.cancel('dialogueSpeech')
  };
  for (const method of ['load','ready','save','export','configure','profile','connection','plan','organize','memory',
    'dialogue','demoDialogue','speech','dialogueSpeech','prepareVoice','warmSpeech','returnToRecognition','microphones','voiceInput','voiceSpace']) {
    api[method] = payload => call(method, payload);
  }
  window.desktop = Object.freeze(api);
  return api;
}
