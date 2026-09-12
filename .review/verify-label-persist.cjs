// 在打包成品里验证"改完标签，标签是否真的变成新文字"，
// 覆盖六种图 + 不同类型的节点。
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const ROOT = path.join(__dirname, '..')
const EXE = path.join(ROOT, 'dist', 'win-unpacked', 'Diagram Studio 论文绘图工具.exe')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const CASES = [
  { name: 'ER总图·实体', tab: 'ER总图', ph: '建表 SQL',
    text: "CREATE TABLE order_items (id int NOT NULL, num int, PRIMARY KEY (id)) COMMENT='订单明细表';\nCREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (id)) COMMENT='订单表';",
    pick: (t) => t.includes('order_items') },
  { name: 'ERD·表', tab: 'ERD图', ph: '建表 SQL',
    text: "CREATE TABLE order_items (id int NOT NULL, num int, PRIMARY KEY (id)) COMMENT='订单明细表';\nCREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (id)) COMMENT='订单表';",
    pick: (t) => t.includes('order_items') },
  { name: 'ER图·实体', tab: 'ER图', ph: '建表 SQL',
    text: "CREATE TABLE order_items (id int NOT NULL, num int, PRIMARY KEY (id)) COMMENT='订单明细表';\nCREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (id)) COMMENT='订单表';",
    pick: (t) => t.includes('order_items') },
  { name: '结构图·节点', tab: '功能结构图', ph: '功能结构', text: '系统\n    模块A\n        功能1\n    模块B',
    pick: (t) => t.includes('模块A') },
  { name: '用例图·用例', tab: '用例图', ph: '第一层为角色', text: '普通用户\n    浏览商品\n    加入购物车',
    pick: (t) => t.includes('浏览商品') },
  { name: '用例图·角色', tab: '用例图', ph: '第一层为角色', text: '普通用户\n    浏览商品\n    加入购物车',
    pick: (t) => t.includes('普通用户') },
  { name: '流程图·节点', tab: '流程图', ph: '输入流程文本', text: '开始\n输入数据\n是否合法？\n    是-1\n        处理',
    pick: (t) => t.includes('输入数据') }
]

async function main() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-label-'))
  const child = spawn(EXE, ['--remote-debugging-port=9971', `--user-data-dir=${userDataDir}`, '--no-first-run'], { stdio: 'ignore' })
  let target = null
  for (let i = 0; i < 60; i++) {
    await sleep(500)
    try {
      const list = await (await fetch('http://127.0.0.1:9971/json/list')).json()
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

  let pass = 0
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

    // 整张图稳定下来再开始操作：切换标签/生成后"适应窗口"会改视口，
    // 位置在几百毫秒内还会动，此时取到的坐标点下去会落空
    // （这让 ER图 / 用例图·角色 两个用例出现过假失败）。
    await sleep(900)

    // 找目标节点
    const t = await ev(`(() => {
      const gs = Array.from(document.querySelectorAll('svg [data-node-id]'))
      for (const g of gs) {
        const txt = Array.from(g.querySelectorAll('text')).map(x => x.textContent).join('|')
        if (!(${c.pick.toString()})(txt)) continue
        const s = g.querySelector('rect, ellipse, polygon, circle')
        if (!s) continue
        const b = s.getBoundingClientRect()
        if (b.width < 4 || b.height < 4) continue
        return { id: g.getAttribute('data-node-id'), domText: txt, before: txt, cx: Math.round(b.left+b.width/2), cy: Math.round(b.top+b.height/2) }
      }
      return null
    })()`)
    if (!t) { console.log(`  ✗ ${c.name}: 找不到目标节点`); continue }

    // 双击 → Ctrl+A → 输入新文字 → 回车
    // 基线要现读：结构图/流程图默认只有 1 个 textarea，写死 >2 会误判"未打开"
    const baseTa = await ev(`document.querySelectorAll('textarea').length`)
    let after = null
    for (let attempt = 0; attempt < 4; attempt++) {
      // 每次重新取位置：切换标签后"适应窗口"会改视口，旧坐标会点空
      const pos = (await ev(`(() => {
        const g = document.querySelector('svg [data-node-id="${t.id}"]')
        if (!g) return null
        const s = g.querySelector('rect, ellipse, polygon, circle')
        if (!s) return null
        const b = s.getBoundingClientRect()
        return { cx: Math.round(b.left + b.width/2), cy: Math.round(b.top + b.height/2) }
      })()`)) || { cx: t.cx, cy: t.cy }
      await click(pos.cx, pos.cy, 1); await sleep(80); await click(pos.cx, pos.cy, 2); await sleep(650)
      if ((await ev(`document.querySelectorAll('textarea').length`)) <= baseTa) {
        await sleep(400)
        continue
      }
      // 编辑器已开：立刻改字并回车，再读结果
      await ev(`(() => { const tas = Array.from(document.querySelectorAll('textarea')); const ta = tas[tas.length-1]; ta.focus(); ta.select(); return true })()`)
      await sleep(120)
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 })
      await sleep(90)
      for (const ch of '改好了ZZ') await send('Input.dispatchKeyEvent', { type: 'char', text: ch })
      await sleep(260)
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
      await sleep(750)
      // 按文字查找，而不是按节点 id：
      // 生成/切标签后视口会重算，旧 DOM 节点被替换，按 id 查会得到"节点不见了"的假象
      // （早期版本因此误判成"没保存"）。
      after = await ev(`(() => {
        const hit = Array.from(document.querySelectorAll('svg [data-node-id]'))
          .map(g => Array.from(g.querySelectorAll('text')).map(x => x.textContent).join('|'))
          .filter(s => s.includes('改好了ZZ'))
        return hit.length ? hit[0] : 'EDITED_TEXT_NOT_FOUND'
      })()`)
      if (typeof after === 'string' && after.includes('改好了ZZ')) break
      await sleep(300)
    }
    if (after === null || typeof after !== 'string' || !after.includes('改好了ZZ')) {
      console.log(`  ✗ ${c.name}: 编辑器未打开或未保存（${JSON.stringify(t.before)} → ${JSON.stringify(after)}）`)
      continue
    }
    // 再点一次「生成」：手工改的文字必须还在（用户报的就是这个）
    await ev(`(() => { Array.from(document.querySelectorAll('button')).find(b => b.textContent.indexOf('生成') === 0).click(); return true })()`)
    await sleep(1200)
    const afterRegen = await ev(`(() => {
      const gs = Array.from(document.querySelectorAll('svg [data-node-id]'))
      const hit = gs.map(g => Array.from(g.querySelectorAll('text')).map(x => x.textContent).join('|')).filter(s => s.includes('改好了ZZ'))
      return hit.length ? hit[0] : 'EDITED_TEXT_LOST'
    })()`)

    const okImmediate = typeof after === 'string' && after.includes('改好了ZZ')
    const okRegen = typeof afterRegen === 'string' && afterRegen.includes('改好了ZZ')
    if (okImmediate && okRegen) pass++
    console.log(
      `  ${okImmediate && okRegen ? '✓' : '✗'} ${c.name.padEnd(12)} 原=${JSON.stringify(t.before).padEnd(26)} 改后=${JSON.stringify(after).padEnd(22)} 再生成后=${JSON.stringify(afterRegen)}`
    )

    // 清理：把该节点改回可用状态，避免影响后续用例
    await ev(`(() => { const tas = Array.from(document.querySelectorAll('textarea')); const t = tas[tas.length-1]; if (t) t.blur(); return true })()`)
    await sleep(250)
  }

  console.log(`\n通过 ${pass}/${CASES.length}`)
  try { ws.close() } catch {}
  try { child.kill() } catch {}
  await sleep(700)
  try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch {}
  process.exit(pass === CASES.length ? 0 : 1)
}

main().catch((e) => { console.log('!! ' + (e && e.stack ? e.stack : e)); process.exit(1) })
