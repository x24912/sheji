// 拖拽回归验证：连续拖动多个节点、从文字上按下拖动、打开就地编辑器后再拖。
// 用法: node_modules\electron\dist\electron.exe .review\repro-drag.cjs
const { app, BrowserWindow } = require('electron')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
app.disableHardwareAcceleration()

const SCRIPT = `(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms))
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
  const ta = document.querySelector('textarea')
  setter.call(ta, "CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='U';\\nCREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (id)) COMMENT='O';")
  ta.dispatchEvent(new Event('input', { bubbles: true }))
  await sleep(200)
  Array.from(document.querySelectorAll('button')).find(b => b.textContent.indexOf('\\u751f\\u6210') === 0).click()
  await sleep(900)

  const svg = document.querySelector('svg')
  // 量图形本体的包围盒；跳过尺寸为 0 的（text 节点没有图形）
  const info = () => Array.from(document.querySelectorAll('svg [data-node-id]')).map(el => {
    const shape = el.querySelector('rect, ellipse, polygon, circle')
    const b = (shape || el).getBoundingClientRect()
    if (b.width < 2 || b.height < 2) return null
    return { id: el.getAttribute('data-node-id'), cx: b.left + b.width / 2, cy: b.top + b.height / 2, kind: shape ? shape.tagName : 'none', el: shape || el, g: el }
  }).filter(Boolean)

  const dn = (target, t, x, y, btns) => target.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, buttons: btns }))

  // 从节点【文字】上按下并拖动：模拟用户抓字移动节点的习惯动作
  const dragByText = async (node, dx, dy) => {
    const label = node.g.querySelector('text')
    const b = (label || node.el).getBoundingClientRect()
    const sx = b.left + b.width / 2
    const sy = b.top + b.height / 2
    const t = label || node.el
    dn(t, 'pointerdown', sx, sy, 1)
    await sleep(20)
    for (let i = 1; i <= 4; i++) { dn(t, 'pointermove', sx + dx * i / 4, sy + dy * i / 4, 1); await sleep(30) }
    dn(t, 'pointerup', sx + dx, sy + dy, 0)
    await sleep(150)
  }

  const drag = async (node, dx, dy) => {
    // 关键：pointerdown 必须落在节点【图形元素】上，事件才能冒泡到节点的委托处理器。
    // 派发到 <svg> 会被当成"按住空白处"——那是平移画布，不是拖节点
    // （这一点本身就是我早期测试误报"位移 270px"的原因）。
    const el = node.el
    dn(el, 'pointerdown', node.cx, node.cy, 1)
    await sleep(20)
    for (let i = 1; i <= 4; i++) { dn(el, 'pointermove', node.cx + dx * i / 4, node.cy + dy * i / 4, 1); await sleep(30) }
    dn(el, 'pointerup', node.cx + dx, node.cy + dy, 0)
    await sleep(150)
  }

  const dblclickNode = async (node) => {
    const opts = { bubbles: true, cancelable: true, clientX: node.cx, clientY: node.cy }
    node.el.dispatchEvent(new PointerEvent('pointerdown', { ...opts, pointerId: 1, button: 0, buttons: 1 }))
    node.el.dispatchEvent(new PointerEvent('pointerup', { ...opts, pointerId: 1, button: 0, buttons: 0 }))
    node.el.dispatchEvent(new MouseEvent('dblclick', opts))
    await sleep(250)
  }

  const out = {}

  // 1) 连续拖动多个不同节点
  {
    const moves = []
    for (const t of info()) {
      const before = info().find(n => n.id === t.id)
      await drag(before, 70, 40)
      const after = info().find(n => n.id === t.id)
      moves.push(Math.round(Math.hypot(after.cx - before.cx, after.cy - before.cy)))
    }
    out['1 连续拖动全部节点'] = { 期望: 81, 实测: moves }
  }

  // 2) 从节点的文字上按下拖动（用户最自然的抓法）
  {
    const moves = []
    for (const t of info().slice(0, 5)) {
      const before = info().find(n => n.id === t.id)
      await dragByText(before, 60, 30)
      const after = info().find(n => n.id === t.id)
      moves.push(Math.round(Math.hypot(after.cx - before.cx, after.cy - before.cy)))
    }
    out['2 抓文字拖动节点'] = { 期望: 67, 实测: moves }
  }

  // 3) 打开就地编辑器后，再拖另一个节点（先拖一次，复现"拖完一个再拖下一个"）
  {
    const firstTarget = info()[3]
    await drag(info().find(n => n.id === firstTarget.id), 50, 30)
    const editTarget = info()[0]
    await dblclickNode(editTarget)
    out['3 编辑器是否打开'] = document.querySelectorAll('textarea').length > 2
    const other = info()[5]
    const before = info().find(n => n.id === other.id)
    await drag(before, 70, 40)
    const after = info().find(n => n.id === other.id)
    out['3 编辑中拖另一节点'] = { 期望: 81, 实测: Math.round(Math.hypot(after.cx - before.cx, after.cy - before.cy)) }
    out['3 编辑器已关闭'] = document.querySelectorAll('textarea').length <= 2
  }

  // 4) 原生拖拽是否已被拦住
  {
    const probe = new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() })
    const notCanceled = svg.dispatchEvent(probe)
    out['4 原生拖拽已拦截'] = !notCanceled
    out['4 文本选择'] = String(window.getSelection() || '')
  }

  return out
})()`

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    show: false,
    backgroundColor: '#fff',
    webPreferences: { preload: path.join(ROOT, 'out', 'preload', 'index.js'), contextIsolation: true, sandbox: false }
  })

  const errors = []
  win.webContents.on('console-message', (...args) => {
    for (const a of args) {
      if (typeof a === 'number' && a >= 2) continue
      if (a && typeof a === 'object' && typeof a.level === 'number' && a.level >= 2) errors.push(String(a.message))
    }
  })

  try {
    await win.loadFile(path.join(ROOT, 'out', 'renderer', 'index.html'))
    await new Promise((r) => setTimeout(r, 1200))
    const out = await win.webContents.executeJavaScript(SCRIPT)
    for (const [k, v] of Object.entries(out)) {
      console.log(`${k}: ${JSON.stringify(v)}`)
    }
    console.log('控制台错误: ' + errors.length)
  } catch (e) {
    console.log('!! 脚本异常: ' + (e && e.message ? e.message : e))
  }
  app.quit()
})

app.on('window-all-closed', () => {})
