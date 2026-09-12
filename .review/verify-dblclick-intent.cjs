// 最终确认：严格按用户描述的两条意图验证打包成品。
//   意图A 双击空白 → 新建一个节点（并进入改字）
//   意图B 双击已有标签/属性 → 改那一个，节点总数不变
//
// 关键：每轮都重新读取节点位置。之前把位置缓存下来重复使用，
// 前一次双击若真的多建了节点、布局随之变化，后面的坐标就是过期的，
// 会报出"误建节点"的假异常（排查时被这个坑过一次）。
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const ROOT = path.join(__dirname, '..')
const EXE = path.join(ROOT, 'dist', 'win-unpacked', 'Diagram Studio 论文绘图工具.exe')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const CASES = [
  { name: '单表 E-R 总图', tab: 'ER总图', ph: '建表 SQL', text: "CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='U';" },
  { name: '双表 E-R 总图', tab: 'ER总图', ph: '建表 SQL', text: "CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='U';\nCREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (id), FOREIGN KEY (user_id) REFERENCES users(id)) COMMENT='O';" },
  { name: 'ERD 图', tab: 'ERD图', ph: '建表 SQL', text: "CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='U';\nCREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (id)) COMMENT='O';" },
  { name: '功能结构图', tab: '功能结构图', ph: '功能结构', text: '系统\n    模块A\n        功能1\n    模块B\n        功能2' },
  { name: '用例图', tab: '用例图', ph: '第一层为角色', text: '普通用户\n    浏览商品\n    加入购物车\n管理员\n    登录后台' },
  { name: '流程图', tab: '流程图', ph: '输入流程文本', text: '开始\n输入数据\n是否合法？\n    是-1\n        处理\n    否-1\n        报错' }
]

async function main() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-final2-'))
  const child = spawn(EXE, ['--remote-debugging-port=9961', `--user-data-dir=${userDataDir}`, '--no-first-run'], { stdio: 'ignore' })
  let target = null
  for (let i = 0; i < 60; i++) {
    await sleep(500)
    try {
      const list = await (await fetch('http://127.0.0.1:9961/json/list')).json()
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (target) break
    } catch { /* wait */ }
  }
  if (!target) { try { child.kill() } catch {} ; console.log('!! 未连上'); process.exit(1) }

  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  let id = 0
  const pending = new Map()
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
  const send = (method, params) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })) })
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.result && r.result.exceptionDetails) return { __err: String(r.result.exceptionDetails.text) }
    return r.result && r.result.result ? r.result.result.value : null
  }
  await send('Runtime.enable')
  await sleep(1500)

  const click = async (x, y, n) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: n })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: n })
  }
  const dbl = async (x, y) => { await click(x, y, 1); await sleep(70); await click(x, y, 2); await sleep(520) }
  const nodeCount = () => ev(`document.querySelectorAll('svg [data-node-id]').length`)
  const taCount = () => ev(`document.querySelectorAll('textarea').length`)
  // 每次现读：节点在屏幕上的位置 + 它的第一个文字位置
  const readNodes = () => ev(`(() => Array.from(document.querySelectorAll('svg [data-node-id]')).map(g => {
    const s = g.querySelector('rect, ellipse, polygon, circle')
    if (!s) return null
    const b = s.getBoundingClientRect()
    const t = Array.from(g.querySelectorAll('text')).map(x => x.getBoundingClientRect()).filter(r => r.width > 0)
    return { id: g.getAttribute('data-node-id'), shape: s.tagName,
      label: Array.from(g.querySelectorAll('text')).map(x=>x.textContent).join('/').slice(0,12),
      cx: Math.round(b.left + b.width/2), cy: Math.round(b.top + b.height/2),
      tcx: t.length ? Math.round(t[0].left + t[0].width/2) : null,
      tcy: t.length ? Math.round(t[0].top + t[0].height/2) : null,
      inside: b.left > 380 && b.top > 90 && b.right < 1400 && b.bottom < 820 }
  }).filter(Boolean).filter(n => n.inside))()`)

  let aOk = 0, aTotal = 0, bOk = 0, bTotal = 0
  for (const c of CASES) {
    await ev(`(() => { const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === ${JSON.stringify(c.tab)}); if (b) b.click(); return true })()`)
    await sleep(400)
    await ev(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms))
      const tas = Array.from(document.querySelectorAll('textarea'))
      const ta = tas.find(t => (t.placeholder || '').includes(${JSON.stringify(c.ph)}))
      if (!ta) return false
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
      setter.call(ta, ${JSON.stringify(c.text)})
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      await sleep(250)
      const g = Array.from(document.querySelectorAll('button')).find(b => b.textContent.indexOf('生成') === 0)
      if (g) g.click()
      await sleep(1200)
      return true
    })()`)

    // 意图B：按 id 逐个验证（位置每次现读）
    const ids = (await readNodes() || []).map((n) => n.id)
    for (const nodeId of ids) {
      const list = await readNodes() || []
      const n = list.find((x) => x.id === nodeId)
      if (!n) continue // 节点已被前一步改动，跳过
      for (const [px, py, tag] of [[n.cx, n.cy, '图形中心'], [n.tcx, n.tcy, '文字']]) {
        if (px == null || py == null) continue
        bTotal++
        const base = await taCount()
        const before = await nodeCount()
        await dbl(px, py)
        const after = await nodeCount()
        const opened = (await taCount()) > base
        if (after === before && opened) bOk++
        else {
          const why = after !== before ? `误建节点 ${before}->${after}` : '编辑器未打开'
          console.log(`  ✗ ${c.name} ${n.shape} ${n.label} 双击${tag}(${px},${py}) ${why}`)
        }
        await ev(`(() => { const t = Array.from(document.querySelectorAll('textarea'))[${base}]; if (t) t.blur(); return true })()`)
        await sleep(260)
      }
    }

    // 意图A：双击远处空白 → 新建 1 个
    aTotal++
    const blank = await ev(`(() => { const s = document.querySelector('svg'); const b = s.getBoundingClientRect(); return { x: Math.round(b.right - 55), y: Math.round(b.bottom - 55) } })()`)
    const nb = await nodeCount()
    await dbl(blank.x, blank.y)
    const na = await nodeCount()
    if (na === nb + 1) aOk++
    else console.log(`  ✗ ${c.name} 双击空白 期望新建 1 个，实际 ${na - nb}`)
    await ev(`(() => { const tas = Array.from(document.querySelectorAll('textarea')); const t = tas[tas.length-1]; if (t) t.blur(); return true })()`)
    await sleep(300)
  }

  console.log(`\n意图B（双击已有标签/属性 → 改那一个，不新建）: ${bOk}/${bTotal}`)
  console.log(`意图A（双击空白 → 新建 1 个节点）            : ${aOk}/${aTotal}`)
  const ok = bOk === bTotal && aOk === aTotal
  console.log(ok ? '\n=> 两条意图均符合预期 ✓' : '\n=> 存在不符合预期项 ✗')

  try { ws.close() } catch {}
  try { child.kill() } catch {}
  await sleep(700)
  try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch {}
  process.exit(ok ? 0 : 1)
}

main().catch((e) => { console.log('!! ' + (e && e.stack ? e.stack : e)); process.exit(1) })
