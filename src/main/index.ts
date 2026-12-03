import { app, shell, BrowserWindow, ipcMain, dialog } from 'electron'
import { join } from 'path'
import { writeFile, readFile } from 'fs/promises'

/**
 * 隐藏窗口模式（`DS_TEST_HIDDEN=1`）。
 *
 * 给自动化验证用：`.review/verify-packaged.cjs` 要针对**打包后的成品**跑一遍
 * 启动 / 生成 / 导出 / 拖拽，默认会弹出一个真实窗口抢焦点 —— 用户正在游戏或开会时
 * 这是很糟糕的行为。置上这个环境变量后窗口全程不 show()，配合
 * `backgroundThrottling: false`（关掉后台 rAF 节流）与验证脚本注入的 rAF 替身，
 * 整条链路照样能跑完，而屏幕上什么都不会出现。
 *
 * 只在显式置了变量时生效，正常启动的行为一个字节都没变。
 */
const HIDDEN = process.env['DS_TEST_HIDDEN'] === '1'

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: '#f5f6f8',
    autoHideMenuBar: true,
    title: 'Diagram Studio 论文绘图工具 v0.9.3',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // 隐藏窗口里 Chromium 会把 rAF 压到几乎不跑，而画布的指针合并刷新依赖它
      backgroundThrottling: !HIDDEN
    }
  })

  if (!HIDDEN) mainWindow.on('ready-to-show', () => mainWindow.show())

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // dev 模式加载 Vite dev server；生产加载构建产物
  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// ---- 文件读写 IPC ----
/** 按扩展名给出保存对话框过滤器，避免另存时误写成其他格式 */
function filtersFor(ext: string): Array<{ name: string; extensions: string[] }> {
  switch (ext.toLowerCase()) {
    case 'svg':
      return [{ name: 'SVG 矢量图', extensions: ['svg'] }]
    case 'png':
      return [{ name: 'PNG 图片', extensions: ['png'] }]
    case 'drawio':
      return [{ name: 'draw.io 文件', extensions: ['drawio'] }]
    case 'dsproj':
      return [{ name: 'Diagram Studio 项目', extensions: ['dsproj'] }]
    default:
      return [{ name: '所有文件', extensions: ['*'] }]
  }
}

ipcMain.handle('file:save', async (_event, filename: string, content: string | Uint8Array) => {
  try {
    const ext = filename.includes('.') ? filename.split('.').pop()! : ''
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: '保存文件',
      defaultPath: join(app.getPath('documents'), filename),
      filters: filtersFor(ext)
    })
    if (canceled || !filePath) return { ok: false, reason: 'canceled' }
    const data = typeof content === 'string' ? Buffer.from(content, 'utf-8') : Buffer.from(content)
    await writeFile(filePath, data)
    return { ok: true, path: filePath }
  } catch (e) {
    // 磁盘满 / 无权限等写失败必须回报，否则界面会误报“已取消”
    return { ok: false, reason: 'error', message: (e as Error).message }
  }
})

ipcMain.handle('file:open', async () => {
  try {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: '打开文件',
      properties: ['openFile'],
      filters: [{ name: 'Diagram Studio 项目', extensions: ['dsproj', 'json'] }]
    })
    if (canceled || filePaths.length === 0) return { ok: false, reason: 'canceled' }
    const content = await readFile(filePaths[0], 'utf-8')
    return { ok: true, path: filePaths[0], content }
  } catch (e) {
    return { ok: false, reason: 'error', message: (e as Error).message }
  }
})

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) app.quit()

// 再次双击 exe 时聚焦已有窗口，而不是再开一个新窗口
app.on('second-instance', () => {
  const win = BrowserWindow.getAllWindows()[0]
  if (win) {
    if (win.isMinimized()) win.restore()
    win.focus()
  }
})

app.setAppUserModelId('com.diagramstudio.app')

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
