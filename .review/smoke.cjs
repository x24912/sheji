// 端到端冒烟测试：真正启动 Electron 窗口、加载打包产物、在页面里跑一遍交互流程。
// 用法: node_modules\electron\dist\electron.exe .review\smoke.cjs
const { app, BrowserWindow } = require('electron')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
app.disableHardwareAcceleration()

const results = []
const log = (s) => {
  results.push(s)
  console.log(s)
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    show: false,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(ROOT, 'out', 'preload', 'index.js'),
      contextIsolation: true,
      sandbox: false
    }
  })

  const jsErrors = []
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) jsErrors.push(message)
  })
  win.webContents.on('render-process-gone', (_e, d) => log(`!! renderer 崩溃: ${JSON.stringify(d)}`))

  try {
    await win.loadFile(path.join(ROOT, 'out', 'renderer', 'index.html'))
    await new Promise((r) => setTimeout(r, 1200))

    const probe = await win.webContents.executeJavaScript(
      `(() => {
        const q = (s) => document.querySelector(s)
        const text = document.body.innerText
        return {
          hasRoot: !!q('#root'),
          rootChildren: q('#root') ? q('#root').children.length : 0,
          svgCount: document.querySelectorAll('svg').length,
          textareaCount: document.querySelectorAll('textarea').length,
          buttonCount: document.querySelectorAll('button').length,
          title: text.slice(0, 60),
          hasApi: typeof window.api === 'object' && window.api !== null,
          hasSaveFile: typeof (window.api && window.api.saveFile) === 'function'
        }
      })()`
    )
    log('初始渲染: ' + JSON.stringify(probe))

    // 真实交互：填入 SQL → 点生成 → 看画布是否出节点
    const flow = await win.webContents.executeJavaScript(
      `(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms))
        const ta = document.querySelector('textarea')
        if (!ta) return { error: '找不到输入框' }
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
        const sql = "CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='用户表';\\nCREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (id), FOREIGN KEY (user_id) REFERENCES users(id)) COMMENT='订单表';"
        setter.call(ta, sql)
        ta.dispatchEvent(new Event('input', { bubbles: true }))
        await sleep(150)
        const genBtn = Array.from(document.querySelectorAll('button')).find(b => /生成/.test(b.textContent))
        if (!genBtn) return { error: '找不到生成按钮' }
        genBtn.click()
        await sleep(900)
        const nodes = document.querySelectorAll('svg [data-node-id]')
        const edges = document.querySelectorAll('svg [data-edge-id]')
        const status = document.body.innerText.match(/已生成[^\\n]*/) 
        return { nodes: nodes.length, edges: edges.length, status: status ? status[0] : null }
      })()`
    )
    log('生成流程: ' + JSON.stringify(flow))

    // 标签页切换：逐个点过去，确认都能渲染
    const tabs = await win.webContents.executeJavaScript(
      `(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms))
        const names = ['ER总图','ER图','ERD图','功能结构图','用例图','流程图']
        const out = []
        for (const n of names) {
          const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === n)
          if (!b) { out.push(n + ':缺按钮'); continue }
          b.click()
          await sleep(350)
          out.push(n + ':' + document.querySelectorAll('svg [data-node-id]').length + '节点')
        }
        return out
      })()`
    )
    log('标签页切换: ' + JSON.stringify(tabs))

    // 缩放 / 适应窗口 / 撤销 是否可用
    const ops = await win.webContents.executeJavaScript(
      `(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms))
        const click = (re) => { const b = Array.from(document.querySelectorAll('button')).find(x => re.test(x.textContent)); if (b) b.click(); return !!b }
        const out = {}
        out.fit = click(/适应窗口/)
        await sleep(250)
        out.zoomIn = click(/^\\+$/)
        out.zoomOut = click(/^−$/)
        await sleep(200)
        out.undo = click(/^撤销$/)
        out.redo = click(/^重做$/)
        out.settings = click(/^设置$/)
        await sleep(300)
        out.modalOpen = document.querySelectorAll('input[type="password"], input[type="text"]').length
        return out
      })()`
    )
    log('工具栏操作: ' + JSON.stringify(ops))

    // 导出链路：在真实渲染进程里跑 SVG → PNG，确认投影滤镜不会让图片加载失败
    const exp = await win.webContents.executeJavaScript(
      `(async () => {
        const btns = Array.from(document.querySelectorAll('button'))
        const out = {}
        // 回到 ER 总图（有内容的那张）
        const t = btns.find(x => x.textContent.trim() === 'ER总图'); if (t) t.click()
        await new Promise(r => setTimeout(r, 400))
        const svgEl = document.querySelector('svg')
        out.svgNodes = svgEl ? svgEl.querySelectorAll('[data-node-id]').length : 0
        // 直接验证 PNG 转码：用页面里已加载的等效逻辑
        const svgString = (() => {
          // 从 window 拿不到导出函数，改从 DOM 反推：这里只验证 filter/marker 能被图片解码
          const clone = svgEl.cloneNode(true)
          clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
          clone.setAttribute('width', '600')
          clone.setAttribute('height', '400')
          return new XMLSerializer().serializeToString(clone)
        })()
        const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgString)
        const img = new Image()
        const ok = await new Promise((res) => {
          img.onload = () => res({ w: img.naturalWidth, h: img.naturalHeight })
          img.onerror = () => res(null)
          img.src = url
        })
        out.decodeWithFilters = ok
        return out
      })()`
    )
    log('导出链路: ' + JSON.stringify(exp))

    log('控制台错误数: ' + jsErrors.length)
    if (jsErrors.length) log('错误样本: ' + JSON.stringify(jsErrors.slice(0, 5)))
  } catch (e) {
    log('!! 冒烟测试异常: ' + (e && e.stack ? e.stack : e))
  }

  require('node:fs').writeFileSync(path.join(__dirname, 'smoke-result.txt'), results.join('\n'), 'utf8')
  app.quit()
})

app.on('window-all-closed', () => {})
