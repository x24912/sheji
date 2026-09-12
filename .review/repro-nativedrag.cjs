// 复现：从节点的【文字】上按下并拖动时，Chromium 会走原生 HTML5 拖拽
// （出现"禁止"光标 + 半透明虚影 + 松手回弹），自定义的 pointer 拖拽因此失效。
const { app, BrowserWindow } = require('electron')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    show: false,
    webPreferences: { preload: path.join(ROOT, 'out', 'preload', 'index.js'), contextIsolation: true, sandbox: false }
  })

  await win.loadFile(path.join(ROOT, 'out', 'renderer', 'index.html'))
  await new Promise((r) => setTimeout(r, 1200))

  const script = `(async () => {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms))
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    const ta = document.querySelector('textarea')
    setter.call(ta, "CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='U';\\nCREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (id)) COMMENT='O';")
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    await sleep(200)
    Array.from(document.querySelectorAll('button')).find(b => b.textContent.indexOf('\\u751f\\u6210') === 0).click()
    await sleep(900)

    const svg = document.querySelector('svg')

    // 监听原生拖拽/选择相关事件：一旦触发就说明被浏览器接管了
    const fired = []
    for (const ev of ['dragstart', 'drag', 'dragend', 'selectstart']) {
      svg.addEventListener(ev, (e) => fired.push({ ev, target: (e.target && e.target.tagName) || '?', defaultPrevented: e.defaultPrevented }), true)
      document.addEventListener(ev, (e) => fired.push({ ev: 'doc:' + ev, target: (e.target && e.target.tagName) || '?', defaultPrevented: e.defaultPrevented }), true)
    }

    // 找一个「文字」元素的中心（节点标签文字）
    const texts = Array.from(document.querySelectorAll('svg [data-node-id] text'))
    const el = texts.find(t => /users|orders/.test(t.textContent || '')) || texts[0]
    const b = el.getBoundingClientRect()
    const cx = b.left + b.width / 2
    const cy = b.top + b.height / 2

    // 1) 元素是否被判为可拖
    const probe = svg.querySelector('[data-node-id] rect, [data-node-id] ellipse, [data-node-id] polygon')
    const attrs = {
      textDraggable: el.getAttribute('draggable'),
      svgDraggable: svg.getAttribute('draggable'),
      shapeDraggable: probe ? probe.getAttribute('draggable') : null,
      shapeTag: probe ? probe.tagName : null,
      svgUserSelect: getComputedStyle(svg).userSelect,
      bodyUserSelect: getComputedStyle(document.body).userSelect,
      textUserSelect: getComputedStyle(el).userSelect
    }

    // 2) 真实拖拽：按下 → 移动若干步 → 松手，监听原生事件是否被触发
    const dn = (t, x, y, btns) => svg.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, buttons: btns }))
    dn('pointerdown', cx, cy, 1)
    await sleep(30)
    // 手工派发 dragstart（CDP 才能产生真正的原生拖拽；这里先看它是否可取消）
    const ds = new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() })
    const notCanceled = svg.dispatchEvent(ds)
    const dragstartPrevented = !notCanceled

    const posBefore = svg.querySelector('[data-node-id] text').getBoundingClientRect()
    for (let i = 1; i <= 4; i++) { dn('pointermove', cx + 20 * i, cy + 10 * i, 1); await sleep(30) }
    const movedEl = document.querySelectorAll('svg [data-node-id]')[0]
    const posAfter = movedEl.getBoundingClientRect()
    dn('pointerup', cx + 80, cy + 40, 0)

    return {
      attrs,
      dragstartPrevented,
      selection: String(window.getSelection() || ''),
      nodeMovedBy: Math.round(posAfter.left - posBefore.left),
      fired
    }
  })()`

  const out = await win.webContents.executeJavaScript(script)
  console.log('元素属性: ' + JSON.stringify(out.attrs))
  console.log('dragstart 是否被取消: ' + out.dragstartPrevented)
  console.log('当前文本选择: "' + out.selection + '"')
  console.log('节点位移: ' + out.nodeMovedBy + 'px')
  console.log('触发过的原生事件: ' + JSON.stringify(out.fired))
  app.quit()
})

app.on('window-all-closed', () => {})
