const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('noneknoDesktop', {
  pickFolder: () => ipcRenderer.invoke('nonekno:pick-folder'),
});
