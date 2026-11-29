const { contextBridge, ipcRenderer } = require('electron');

// Expor API segura para o renderer (Context Isolation ativo)
contextBridge.exposeInMainWorld('bookOSApi', {
  invoke: (channel, args) => ipcRenderer.invoke(channel, args),
  on: (channel, listener) => {
    const wrappedListener = (event, ...rest) => listener(...rest);
    ipcRenderer.on(channel, wrappedListener);
    return () => ipcRenderer.removeListener(channel, wrappedListener);
  }
});
