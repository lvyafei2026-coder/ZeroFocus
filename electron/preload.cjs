const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("zeroFocusDesktop", {
  getInfo: () => ipcRenderer.invoke("desktop:get-info"),
  openPath: (target) => ipcRenderer.invoke("desktop:open-path", target),
  saveUrl: (url, filename) => ipcRenderer.invoke("desktop:save-url", { url, filename }),
});
