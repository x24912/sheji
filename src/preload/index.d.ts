export interface FileSaveResult {
  ok: boolean
  path?: string
  reason?: string
  /** reason="error" 时的具体错误信息（磁盘满、无权限等） */
  message?: string
}

export interface FileOpenResult {
  ok: boolean
  path?: string
  content?: string
  reason?: string
  message?: string
}

export interface Api {
  saveFile: (filename: string, content: string | Uint8Array) => Promise<FileSaveResult>
  openFile: () => Promise<FileOpenResult>
}

declare global {
  interface Window {
    api: Api
  }
}
