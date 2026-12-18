const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  load: () => ipcRenderer.invoke('load'),
  save: data => ipcRenderer.invoke('save', data),
  plan: data => ipcRenderer.invoke('plan', data),
  speech: data => ipcRenderer.invoke('speech', data),
  memory: data => ipcRenderer.invoke('memory', data),
  organize: data => ipcRenderer.invoke('organize', data),
  dialogue: data => ipcRenderer.invoke('dialogue', data),
  dialogueSpeech: data => ipcRenderer.invoke('dialogue-speech', data),
  configure: data => ipcRenderer.invoke('configure', data),
  export: () => ipcRenderer.invoke('export'),
  cancel: () => ipcRenderer.send('cancel'),
  cancelSpeech: () => ipcRenderer.send('cancel-speech'),
  cancelOrganize: () => ipcRenderer.send('cancel-organize'),
  cancelDialogue: () => ipcRenderer.send('cancel-dialogue'),
  cancelDialogueSpeech: () => ipcRenderer.send('cancel-dialogue-speech')
});
