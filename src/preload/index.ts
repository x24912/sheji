import { contextBridge, ipcRenderer } from 'electron'

const api = {
  saveFile: (filename: string, content: string | Uint8Array): Promise<{ ok: boolean; path?: string; reason?: string }> =>
    ipcRenderer.invoke('file:save', filename, content),
  openFile: (): Promise<{ ok: boolean; path?: string; content?: string; reason?: string }> =>
    ipcRenderer.invoke('file:open')
}

contextBridge.exposeInMainWorld('api', api)

export type Api = typeof api
