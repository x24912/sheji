// 用 Electron 把 .review/ 里的 SVG 渲染成 PNG，便于肉眼检查版面观感。
// 用法: node_modules\electron\dist\electron.exe .review/shot.cjs
const { app, BrowserWindow, nativeImage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const DIR = path.join(__dirname)
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.svg')).sort()
const SCALE = Number(process.env.SHOT_SCALE || 1)
const MAXW = Number(process.env.SHOT_MAXW || 2400)

app.disableHardwareAcceleration()
app.commandLine.appendSwitch('force-color-profile', 'srgb')

app.whenReady().then(async () => {
  for (const f of files) {
    const svg = fs.readFileSync(path.join(DIR, f), 'utf8')
    const mW = /width="(\d+(?:\.\d+)?)"/.exec(svg)
    const mH = /height="(\d+(?:\.\d+)?)"/.exec(svg)
    const w = Math.min(MAXW, Math.max(200, Math.ceil(Number(mW ? mW[1] : 800))))
    const h = Math.min(4000, Math.max(200, Math.ceil(Number(mH ? mH[1] : 600))))
    const scale = Math.min(SCALE, MAXW / w)
    const win = new BrowserWindow({
      width: Math.round(w * scale),
      height: Math.round(h * scale),
      // 宽高按"网页内容区"算：否则窗口标题栏/边框会吃掉几十像素，
      // 截出来的 PNG 右侧和底部会带滚动条、图也被裁掉一截
      useContentSize: true,
      show: false,
      backgroundColor: '#ffffff',
      webPreferences: { offscreen: false, backgroundThrottling: false }
    })
    await win.loadURL('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg))
    await new Promise((r) => setTimeout(r, 900))
    const img = await win.webContents.capturePage()
    const out = path.join(DIR, f.replace(/\.svg$/, '.png'))
    fs.writeFileSync(out, img.toPNG())
    const size = img.getSize()
    console.log(`${f} -> ${path.basename(out)} ${size.width}x${size.height}`)
    win.destroy()
  }
  app.quit()
})

app.on('window-all-closed', () => {})
