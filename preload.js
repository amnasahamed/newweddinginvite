/* ==========================================================================
   ELECTRON PRELOAD BRIDGE - SAFE SECURE IPC
   ========================================================================== */

import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  toggleDevTools: () => ipcRenderer.send('toggle-devtools'),
  readAssetBinary: (relPath) => ipcRenderer.invoke('read-asset-binary', relPath)
});
