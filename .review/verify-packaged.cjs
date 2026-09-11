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

async function main() {
  if (!fs.existsSync(EXE)) {
    console.log('!! 找不到打包产物: ' + EXE)
    process.exit(1)
  }
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-verify-'))
  const child = spawn(
    EXE,
    [`--remote-debugging-port=${PORT}`, `--user-data-dir=${userDataDir}`, '--no-first-run'],
    { stdio: 'ignore', detached: false }
  )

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

  const boot = await evaluate(`(() => ({
    root: !!document.querySelector('#root'),
    buttons: document.querySelectorAll('button').length,
    textareas: document.querySelectorAll('textarea').length,
    hasApi: typeof window.api === 'object' && window.api !== null,
    version: (document.body.innerText.match(/v[0-9]+\\.[0-9]+\\.[0-9]+/) || [''])[0]
  }))()`)
  console.log('启动状态: ' + JSON.stringify(boot))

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

  try { ws.close() } catch {}
  try { child.kill() } catch {}
  await sleep(500)
  try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch {}
}

main().catch((e) => {
  console.log('!! 验证异常: ' + (e && e.stack ? e.stack : e))
  process.exit(1)
})
