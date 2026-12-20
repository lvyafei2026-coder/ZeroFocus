const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("zeroFocusDesktop", {
  getInfo: () => ipcRenderer.invoke("desktop:get-info"),
});
