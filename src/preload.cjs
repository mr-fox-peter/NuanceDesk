const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  settingsStatus: () => ipcRenderer.invoke('settings:status'),
  saveKey: key => ipcRenderer.invoke('settings:save-key', key),
  clearKey: () => ipcRenderer.invoke('settings:clear-key'),
  listScreens: () => ipcRenderer.invoke('screens:list'),
  selectScreen: sourceId => ipcRenderer.invoke('screens:select', sourceId),
  clearScreenSelection: () => ipcRenderer.invoke('screens:clear-selection')
});
