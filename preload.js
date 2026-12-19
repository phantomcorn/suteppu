const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('station', {
  levels: () => ipcRenderer.invoke('levels'),
});
