import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('desktop', {
  listen: (cb: (data: unknown)=>void) => {
    ipcRenderer.on('widget:data', (_event, data) => cb(data));
    ipcRenderer.send('widget:ready');
  },
  act: (owner: number, action: string, id: string) => ipcRenderer.invoke('widget:action', owner, action, id),
});
