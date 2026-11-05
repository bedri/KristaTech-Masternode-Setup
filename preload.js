const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  generateKeys: () => ipcRenderer.invoke('generate-keys'),
  startInstallation: (config) => ipcRenderer.invoke('start-installation', config),
  getLocalBalance: () => ipcRenderer.invoke('get-local-balance'),
  sendCollateral: (alias) => ipcRenderer.invoke('send-collateral', alias),
  getTxConfirmations: (txid) => ipcRenderer.invoke('get-tx-confirmations', txid),
  onInstallLog: (callback) => ipcRenderer.on('install-log', (_event, value) => callback(value)),
  onInstallProgress: (callback) => ipcRenderer.on('install-progress', (_event, value) => callback(value)),
  removeListeners: () => {
    ipcRenderer.removeAllListeners('install-log');
    ipcRenderer.removeAllListeners('install-progress');
  }
});
