import { contextBridge, ipcRenderer } from 'electron';
import type { API } from '../contracts.ts';

const invoke: API = (action, value) => ipcRenderer.invoke('hugo-manager', action, value);
contextBridge.exposeInMainWorld('manager', invoke);
contextBridge.exposeInMainWorld('managerEvents', {
  onConfirmClose(listener: () => void) {
    const handler = () => listener();
    ipcRenderer.on('app:confirm-close', handler);
    return () => { ipcRenderer.removeListener('app:confirm-close', handler); };
  }
});
