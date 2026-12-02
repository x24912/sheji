// 验证【打包后】的应用能否真正启动并完成一次生成。
// 打包版与开发版的差异（CSP、asar 内路径、preload 解析）只有在真包里才会暴露，
// 所以这里必须针对 dist 里的可执行文件跑，而不是 dev server。
// 用法: node .review/verify-packaged.cjs
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const ROOT = path.join(__dirname, '..')
const EXE = path.join(ROOT, 'dist', 'win-unpacked', 'Diagram Studio 论文绘图工具.exe')
const PORT = 9333
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 断言登记：结论必须进退出码。
 *
 * 这个脚本以前把观测值只 `console.log` 出来，退出码永远是 0 ——
 * 成品到底行不行，只能靠人肉读 JSON。现在每条断言都计入，失败即非零退出。
 */
const checks = []
const check = (name, ok, detail) => {
  const pass = !!ok
  checks.push({ name, ok: pass, detail })
  console.log(`${pass ? '[通过]' : '[失败]'} ${name}${pass ? '' : ' → ' + JSON.stringify(detail)}`)
  return pass
}

async function main() {
  if (!fs.existsSync(EXE)) {
    console.log('!! 找不到打包产物: ' + EXE)
    process.exit(1)
  }
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-verify-'))
  /**
   * 用隐藏窗口模式启动成品：`DS_TEST_HIDDEN=1` 让主进程全程不 show() 窗口
   * （同时关掉后台 rAF 节流）。这样验证打包产物时屏幕上不会弹窗、也不会抢焦点 ——
   * 用户可能正在游戏/演示，而这个脚本本来只是自动化检查。
   * 想看窗口跑就 `DS_TEST_VISIBLE=1 node .review/verify-packaged.cjs`。
   */
  const hidden = process.env.DS_TEST_VISIBLE !== '1'
  /**
   * 从子进程环境里摘掉 `ELECTRON_RUN_AS_NODE`。
   *
   * 某些终端 / CI 会带着这个变量（DSH、VS Code 集成终端都可能），它会让 Electron
   * 退化成纯 Node 进程：不开窗口、不暴露调试端口，于是本脚本在 20s 后报
   * "未能在 20s 内暴露调试目标"— 这是环境造成的假失败，不是打包坏了。
   * `smoke.cjs` 早就有同样的处理，这里补齐，免得下次再排查一遍。
   */
  const childEnv = { ...process.env, DS_TEST_HIDDEN: hidden ? '1' : '0' }
  delete childEnv.ELECTRON_RUN_AS_NODE
  const child = spawn(
    EXE,
    [`--remote-debugging-port=${PORT}`, `--user-data-dir=${userDataDir}`, '--no-first-run'],
    { stdio: 'ignore', detached: false, env: childEnv }
  )
  console.log(hidden ? '[verify] 隐藏窗口模式（屏幕上不会出现窗口）' : '[verify] 可见窗口模式')

  let target = null
  for (let i = 0; i < 40; i++) {
    await sleep(500)
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`)
      const list = await res.json()
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (target) break
    } catch {
      /* 还没起来 */
    }
  }
  if (!target) {
    console.log('!! 打包应用未能在 20s 内暴露调试目标（可能启动失败）')
    try { child.kill() } catch {}
    process.exit(1)
  }
  console.log('窗口标题: ' + target.title)
  console.log('页面 URL: ' + target.url)

  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.onopen = res
    ws.onerror = rej
  })
  let id = 0
  const pending = new Map()
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    }
  }
  const send = (method, params) =>
    new Promise((res) => {
      const myId = ++id
      pending.set(myId, res)
      ws.send(JSON.stringify({ id: myId, method, params }))
    })

  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true
    })
    if (r.result && r.result.exceptionDetails) return { error: r.result.exceptionDetails.text }
    return r.result && r.result.result ? r.result.result.value : null
  }

  await send('Runtime.enable')
  await sleep(1500)

  /**
   * 隐藏窗口里 rAF 几乎不跑（Chromium 对从未显示的窗口不给合成帧），
   * 而画布的"指针位移合并刷新"依赖它 —— 不换掉的话下面的逐节点拖拽全是假失败。
   * 与 smoke.cjs 的安静模式用同一套替身：16ms 定时器顶替 rAF。
   */
  if (hidden) {
    await evaluate(`(() => {
      let seq = 0
      const timers = new Map()
      window.requestAnimationFrame = (cb) => {
        const key = ++seq
        timers.set(key, setTimeout(() => { timers.delete(key); cb(performance.now()) }, 16))
        return key
      }
      window.cancelAnimationFrame = (key) => {
        const t = timers.get(key)
        if (t !== undefined) { clearTimeout(t); timers.delete(key) }
      }
      return true
    })()`)
  }

  const boot = await evaluate(`(() => ({
    root: !!document.querySelector('#root'),
    buttons: document.querySelectorAll('button').length,
    textareas: document.querySelectorAll('textarea').length,
    hasApi: typeof window.api === 'object' && window.api !== null,
    version: (document.body.innerText.match(/v[0-9]+\\.[0-9]+\\.[0-9]+/) || [''])[0]
  }))()`)
  console.log('启动状态: ' + JSON.stringify(boot))
  const expectedVersion = 'v' + require(path.join(ROOT, 'package.json')).version
  check('成品能启动（#root / 按钮 / 输入框 / preload api 都在）', boot && boot.root === true && boot.buttons > 0 && boot.textareas > 0 && boot.hasApi === true, boot)
  check(`成品版本号与 package.json 一致（期望 ${expectedVersion}）`, boot && boot.version === expectedVersion, boot)

  const flow = await evaluate(`(async () => {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms))
    const ta = document.querySelector('textarea')
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    setter.call(ta, "CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='用户表';\\nCREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (id), FOREIGN KEY (user_id) REFERENCES users(id)) COMMENT='订单表';")
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    await sleep(200)
    const gen = Array.from(document.querySelectorAll('button')).find(b => /生成/.test(b.textContent))
    gen.click()
    await sleep(1000)
    return {
      nodes: document.querySelectorAll('svg [data-node-id]').length,
      edges: document.querySelectorAll('svg [data-edge-id]').length,
      status: (document.body.innerText.match(/已生成[^\\n]*/) || [null])[0]
    }
  })()`)
  console.log('生成流程: ' + JSON.stringify(flow))
  check('成品里 SQL→E-R 生成成功（有节点有连线）', flow && flow.nodes > 0 && flow.edges > 0, flow)

  // CSP 关键项：PNG 导出依赖 img-src data:，AI 生成依赖 connect-src
  const cspOk = await evaluate(`(async () => {
    const img = new Image()
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#f00"/></svg>'
    const ok = await new Promise((res) => {
      img.onload = () => res(true); img.onerror = () => res(false)
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    })
    return { dataUrlImage: ok }
  })()`)
  console.log('CSP 图片通路: ' + JSON.stringify(cspOk))
  // 打包版走的是 index.html 里的 CSP：img-src 没放通 data: 的话 PNG/图片导出会直接失败，
  // 而这件事在 dev server 下测不出来（那里没有 CSP）
  check('成品 CSP 放通 data: 图片（PNG 导出依赖它）', cspOk && cspOk.dataUrlImage === true, cspOk)

  // 成品里的拖拽必须真的可用：原生 HTML5 拖拽是否被拦住 + 连续拖动节点
  const drag = await evaluate(`(async () => {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms))
    const svg = document.querySelector('svg')

    /**
     * 量精度之前先关掉智能参考线。
     *
     * 参考线的语义就是"把图形吸到对齐位置"（阈值 6 屏幕像素）：拖到的位置只要
     * 离某个对齐点够近就会被拉过去 —— 那是**功能正确**的表现，却会让
     * "位移 = 指针增量"这条断言按几何巧合随机变红（实测 dy 会是 44 而不是 40）。
     * 量完再恢复原开关状态。
     */
    const guideToggle = document.querySelector('[data-setting="smartGuides"]')
    const guidesWereOn = guideToggle ? guideToggle.checked : null
    if (guideToggle && guideToggle.checked) {
      guideToggle.click()
      await sleep(200)
    }

    // 1) 原生拖拽是否被取消
    const probe = new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() })
    const nativeBlocked = !svg.dispatchEvent(probe)

    // 2) 连续拖动每个节点。
    //    位移用"节点自己的第一个 text 子元素"来量：文字一定跟着节点走，
    //    而它的包围盒不依赖节点自身尺寸 —— 节点被别的东西压住也不会把尺寸量错
    //    （早先直接量图形本体，节点被覆盖后量到的尺寸是错的，于是报出 199/566 这种假异常）。
    const groups = () => Array.from(document.querySelectorAll('svg [data-node-id]'))
    const moves = []
    for (const g of groups()) {
      const shape = g.querySelector('rect, ellipse, polygon, circle')
      const marker = g.querySelector('text')
      if (!shape || !marker) continue
      const before = marker.getBoundingClientRect()
      const sx = before.left + before.width / 2
      const sy = before.top + before.height / 2
      const dn = (t, x, y, b) =>
        // pointerId 用 7 而不是 1：画布手势只认"发起手势的那个指针"，
        // 用 1 会和真实鼠标（pointerId 也是 1）撞在一起 —— 物理光标只要动一下，
        // 就能把正在拖的节点拽到它那边去，位移断言随之随机红绿。
        shape.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 7, pointerType: 'mouse', button: 0, buttons: b }))
      dn('pointerdown', sx, sy, 1); await sleep(20)
      for (let i = 1; i <= 4; i++) { dn('pointermove', sx + 70 * i / 4, sy + 40 * i / 4, 1); await sleep(28) }
      dn('pointerup', sx + 70, sy + 40, 0); await sleep(120)
      const after = marker.getBoundingClientRect()
      moves.push({
        dx: Math.round(after.left - before.left),
        dy: Math.round(after.top - before.top)
      })
    }
    const allExact = moves.length > 0 && moves.every((m) => Math.abs(m.dx - 70) <= 3 && Math.abs(m.dy - 40) <= 3)
    if (guideToggle && guidesWereOn) {
      guideToggle.click()
      await sleep(150)
    }
    return {
      nativeDragBlocked: nativeBlocked,
      textSelection: String(window.getSelection() || ''),
      moves,
      allExact,
      guidesSwitchedOff: !!guideToggle
    }
  })()`)
  console.log('成品拖拽验证: ' + JSON.stringify(drag))
  check('成品里浏览器原生拖拽被拦住、且没有留下文字选区', drag && drag.nativeDragBlocked === true && drag.textSelection === '', drag)
  check('成品里每个节点都能拖动，位移 = 指针增量（±3px）', drag && drag.moves.length > 0 && drag.allExact === true, drag)
  check('测量前提自检：找到并关闭了智能参考线（否则精度里会混进吸附量）', drag && drag.guidesSwitchedOff === true, drag)

  const failed = checks.filter((c) => !c.ok)
  console.log(`断言汇总: ${checks.length - failed.length}/${checks.length} 通过`)
  for (const f of failed) console.log('  · 未通过：' + f.name)
  process.exitCode = failed.length ? 1 : 0

  try { ws.close() } catch {}
  try { child.kill() } catch {}
  await sleep(500)
  try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch {}
}

main().catch((e) => {
  console.log('!! 验证异常: ' + (e && e.stack ? e.stack : e))
  process.exit(1)
})
