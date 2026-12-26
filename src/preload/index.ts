import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

// Secure custom APIs for renderer
const api = {
  runSimulation: (netlist: string, analysisType?: string, workingDir?: string) =>
    ipcRenderer.invoke('simulation:run', { netlist, analysisType, workingDir }),
  stopSimulation: () => ipcRenderer.invoke('simulation:stop'),
  checkEngine: () => ipcRenderer.invoke('simulation:checkEngine'),
  openFile: () => ipcRenderer.invoke('file:open'),
  readFile: (filePath: string) => ipcRenderer.invoke('file:read', filePath),
  saveFile: (payload: { filePath?: string | null; content: string; defaultPath?: string }) =>
    ipcRenderer.invoke('file:save', payload),
  confirmClose: (filename: string) => ipcRenderer.invoke('file:confirmClose', filename),
  aiChat: (payload: any) => ipcRenderer.invoke('ai:chat', payload),
  deviceModels: {
    list: () => ipcRenderer.invoke('deviceModels:list'),
    get: (id: string) => ipcRenderer.invoke('deviceModels:get', id),
    toolchain: () => ipcRenderer.invoke('deviceModels:toolchain'),
    importModel: (input: any) => ipcRenderer.invoke('deviceModels:import', input),
    saveSource: (id: string, sourceCode: string, name?: string) =>
      ipcRenderer.invoke('deviceModels:saveSource', { id, sourceCode, name }),
    deleteModel: (id: string) => ipcRenderer.invoke('deviceModels:delete', id),
    compile: (id: string) => ipcRenderer.invoke('deviceModels:compile', id),
    characterize: (req: any) => ipcRenderer.invoke('deviceModels:characterize', req),
    exportBundle: (id: string) => ipcRenderer.invoke('deviceModels:exportBundle', id),
    pickSourceFile: () => ipcRenderer.invoke('deviceModels:pickSourceFile')
  }
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
