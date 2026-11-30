const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  settingsStatus: () => ipcRenderer.invoke('settings:status'),
  saveKey: key => ipcRenderer.invoke('settings:save-key', key),
  clearKey: () => ipcRenderer.invoke('settings:clear-key'),
  privateContext: () => ipcRenderer.invoke('settings:private-context'),
  savePrivateContext: context => ipcRenderer.invoke('settings:save-private-context', context),
  listScreens: () => ipcRenderer.invoke('screens:list'),
  selectScreen: sourceId => ipcRenderer.invoke('screens:select', sourceId),
  clearScreenSelection: () => ipcRenderer.invoke('screens:clear-selection'),
  setMiniMode: enabled => ipcRenderer.invoke('window:set-mini-mode', enabled),
  setAlwaysOnTop: enabled => ipcRenderer.invoke('window:set-always-on-top', enabled)
});
