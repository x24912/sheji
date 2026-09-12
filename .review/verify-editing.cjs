// 在打包成品里对【六种图】逐一用真实鼠标双击节点，验证改字闭环：
// 双击 → 编辑器打开（预填当前文字、全选）→ 输入 → 回车 → 节点文字真的变了。
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const ROOT = path.join(__dirname, '..')
const EXE = path.join(ROOT, 'dist', 'win-unpacked', 'Diagram Studio 论文绘图工具.exe')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const SQL_1 = "CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='U';"
const SQL_2 =
  "CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='U';\n" +
  "CREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (id), FOREIGN KEY (user_id) REFERENCES users(id)) COMMENT='O';"
const STRUCT = '在线购物系统\n    用户管理\n        用户注册\n        用户登录\n    商品管理\n        商品发布'
const USECASE = '普通用户\n    浏览商品\n    加入购物车\n    下单购买\n管理员\n    登录后台\n    商品管理'
const FLOW = '开始下单\n选择商品\n库存是否充足？\n    是-1\n        生成订单\n    否-1\n        提示库存不足'

// textarea 顺序按 InputPanel 的实际渲染顺序：
//   ER 类      → [0] 建表 SQL      [1] 关系描述
//   结构图     → [0] 功能结构文本
//   用例图     → [0] 系统标题(单行) [1] 用例文本
//   流程图     → [0] 流程文本
const CASES = [
  { name: 'ER总图（单表）', tab: 'ER总图', sql: SQL_1, textarea: 0 },
  { name: 'ER总图（双表）', tab: 'ER总图', sql: SQL_2, textarea: 0 },
  { name: 'ER图（分表）', tab: 'ER图', sql: SQL_2, textarea: 0 },
  { name: 'ERD图', tab: 'ERD图', sql: SQL_2, textarea: 0 },
  { name: '功能结构图', tab: '功能结构图', sql: STRUCT, textarea: 0 },
  { name: '用例图', tab: '用例图', sql: USECASE, textarea: 1 },
  { name: '流程图', tab: '流程图', sql: FLOW, textarea: 0 }
]

async function main() {
  if (!fs.existsSync(EXE)) { console.log('!! 找不到打包产物'); process.exit(1) }
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-editall-'))
  const child = spawn(EXE, ['--remote-debugging-port=9801', `--user-data-dir=${userDataDir}`, '--no-first-run'], { stdio: 'ignore' })

  let target = null
  for (let i = 0; i < 60; i++) {
    await sleep(500)
    try {
      const list = await (await fetch('http://127.0.0.1:9801/json/list')).json()
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (target) break
    } catch { /* 还没起来 */ }
  }
  if (!target) { try { child.kill() } catch {} ; console.log('!! 未能连上'); process.exit(1) }

  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  let id = 0
  const pending = new Map()
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
  }
  const send = (method, params) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.result && r.result.exceptionDetails) return { __err: r.result.exceptionDetails.text }
    return r.result && r.result.result ? r.result.result.value : null
  }
  await send('Runtime.enable')
  await sleep(1500)

  const click = async (x, y, clickCount) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount })
  }

  const results = []
  for (const c of CASES) {
    // 切标签
    await evaluate(`(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === ${JSON.stringify(c.tab)})
      if (b) b.click()
      return !!b
    })()`)
    await sleep(400)

    // 填输入并生成
    await evaluate(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms))
      const tas = Array.from(document.querySelectorAll('textarea'))
      const ta = tas[${c.textarea}] || tas[0]
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
      setter.call(ta, ${JSON.stringify(c.sql)})
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      await sleep(200)
      const gen = Array.from(document.querySelectorAll('button')).find(b => b.textContent.indexOf('生成') === 0)
      if (gen) gen.click()
      await sleep(1000)
    })()`)

    // 找一个"视野内"的节点
    const info = await evaluate(`(() => {
      const svg = document.querySelector('svg')
      const inView = Array.from(document.querySelectorAll('svg [data-node-id]')).map(g => {
        const shape = g.querySelector('rect, ellipse, polygon, circle')
        if (!shape) return null
        const b = shape.getBoundingClientRect()
        const cx = b.left + b.width / 2, cy = b.top + b.height / 2
        const inside = b.width > 4 && b.height > 4 && cx > 10 && cx < window.innerWidth - 10 && cy > 10 && cy < window.innerHeight - 10
        return { label: (g.textContent || '').trim().slice(0, 14), cx: Math.round(cx), cy: Math.round(cy), inside }
      }).filter(Boolean)
      return { total: inView.length, inView: inView.filter(n => n.inside).length, first: inView.find(n => n.inside) || inView[0] || null }
    })()`)

    if (!info || !info.first) {
      results.push({ 图: c.name, 节点: 0, 结果: '无节点（生成可能失败）' })
      continue
    }

    // 基线：生成后、双击前的 textarea 数量（就地编辑器 = 基线 + 1）。
    // 不能写死 > 2 —— 功能结构图/流程图默认只有 1 个 textarea，
    // 编辑器打开后是 2，用 2 > 2 判断会得出"没打开"的错误结论。
    const baseline = await evaluate(`document.querySelectorAll('textarea').length`)

    const before = info.first.label
    await click(info.first.cx, info.first.cy, 1)
    await sleep(70)
    await click(info.first.cx, info.first.cy, 2)
    await sleep(500)

    const opened = await evaluate(`(() => {
      const tas = Array.from(document.querySelectorAll('textarea'))
      const base = ${baseline}
      return {
        count: tas.length,
        baseline: base,
        opened: tas.length > base,
        value: tas.length > base ? tas[base].value : null
      }
    })()`)

    let saved = null
    if (opened && opened.opened) {
      await evaluate(`(() => { const tas = Array.from(document.querySelectorAll('textarea')); const ta = tas[${baseline}]; ta.focus(); ta.select(); return true })()`)
      for (const ch of 'XyZ') await send('Input.dispatchKeyEvent', { type: 'char', text: ch })
      await sleep(150)
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
      await sleep(500)
      saved = await evaluate(`(() => {
        const gs = Array.from(document.querySelectorAll('svg [data-node-id]'))
        return { closed: document.querySelectorAll('textarea').length <= ${baseline}, labels: gs.map(g => (g.textContent || '').trim().slice(0, 16)) }
      })()`)
    }

    const ok = !!(opened && opened.opened) && !!(saved && saved.closed) && !!(saved && saved.labels.some((l) => l.includes('XyZ')))
    results.push({
      图: c.name,
      节点: info.total,
      视野内: info.inView,
      双击前: before,
      编辑器打开: opened ? opened.opened : false,
      预填值: opened ? opened.value : null,
      保存后含新字: saved ? saved.labels.some((l) => l.includes('XyZ')) : false,
      结果: ok ? '✓ 可编辑' : '✗ 不可编辑'
    })
  }

  console.log('\n=== 六种图双击改字验证 ===')
  for (const r of results) console.log(JSON.stringify(r))
  const passed = results.filter((r) => r.结果 === '✓ 可编辑').length
  console.log(`\n通过 ${passed}/${results.length}`)

  try { ws.close() } catch {}
  try { child.kill() } catch {}
  await sleep(800)
  try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch {}
  process.exit(passed === results.length ? 0 : 1)
}

main().catch((e) => { console.log('!! ' + (e && e.stack ? e.stack : e)); process.exit(1) })
