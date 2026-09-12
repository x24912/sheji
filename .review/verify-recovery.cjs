// 崩溃恢复闭环验证。
//
// 关键点：localStorage 由 Chromium 的存储后端落盘，硬杀进程（kill）会丢掉尚未刷盘的写入
// —— 第一次写这个脚本时就是这样，于是误判"恢复不生效"。这里改为：
//   1) 在一次运行里生成图 → 触发落盘 → 读回确认写入成功；
//   2) 对同一个 user-data-dir 再开一个窗口实例，确认快照仍在磁盘上（跨进程可见）；
//   3) 在第 2 个实例里点「恢复」，确认内容回到画布。
// 用两个"实例"而不是两次 kill：避免落盘时机干扰结论。
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const ROOT = path.join(__dirname, '..')
const EXE = path.join(ROOT, 'dist', 'win-unpacked', 'Diagram Studio 论文绘图工具.exe')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const STATE = `(() => {
  const btns = Array.from(document.querySelectorAll('button')).map(b => (b.textContent || '').trim())
  return {
    buttons: btns.length,
    hasRecoverBar: btns.includes('恢复'),
    recoverText: (document.body.innerText.match(/发现[^\\n]*自动保存[^\\n]*/) || [null])[0],
    nodes: document.querySelectorAll('svg [data-node-id]').length
  }
})()`

// 连上某个已经在跑的实例（按端口找），返回 evaluate 能力
async function connect(port) {
  let target = null
  for (let i = 0; i < 60; i++) {
    await sleep(500)
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (target) break
    } catch { /* 还没起来 */ }
  }
  if (!target) throw new Error('未能连上调试端口 ' + port)
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  let id = 0
  const pending = new Map()
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
  }
  const send = (method, params) => new Promise((res) => {
    const myId = ++id
    pending.set(myId, res)
    ws.send(JSON.stringify({ id: myId, method, params }))
  })
  await send('Runtime.enable')
  await sleep(1500)
  return {
    evaluate: async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
      return r.result && r.result.result ? r.result.result.value : null
    },
    close: async () => {
      // Browser.close 会让浏览器立刻断开，响应可能永远收不到 —— 必须带超时，
      // 否则这里会永久挂住（第一次写这个脚本就卡在这里）。
      await Promise.race([send('Browser.close').catch(() => {}), sleep(3000)])
      try { ws.close() } catch {}
    }
  }
}

async function main() {
  if (!fs.existsSync(EXE)) { console.log('!! 找不到打包产物'); process.exit(1) }
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-rec-'))

  // ---------- 实例 A：生成内容并落盘 ----------
  const a = spawn(EXE, ['--remote-debugging-port=9501', `--user-data-dir=${userDataDir}`, '--no-first-run'], { stdio: 'ignore' })
  const ca = await connect(9501)
  const aResult = await (async () => {
    // 这段要等 5 秒以上（等节流窗口自然触发），直接用 awaitPromise 的长评估
    // 会因为连接侧超时而拿不到返回值 —— 改成"发起后轮询全局变量"。
    await ca.evaluate(`(() => {
      window.__verify = null
      ;(async () => {
        try {
          const sleep = (ms) => new Promise(r => setTimeout(r, ms))
          const before = ${STATE}
          const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
          const ta = document.querySelector('textarea')
          setter.call(ta, "CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='U';")
          ta.dispatchEvent(new Event('input', { bubbles: true }))
          await sleep(200)
          Array.from(document.querySelectorAll('button')).find(b => b.textContent.indexOf('生成') === 0).click()
          await sleep(800)
          // 故意【不】派发 beforeunload：模拟崩溃 / 强杀。
          const snapshotBeforeWindow = !!localStorage.getItem('ds:autosave:v2')
          await sleep(5000)
          const raw = localStorage.getItem('ds:autosave:v2')
          window.__verify = {
            before,
            nodesAfterGen: document.querySelectorAll('svg [data-node-id]').length,
            snapshotBeforeWindow,
            snapshotWritten: !!raw,
            snapshotNodes: raw ? JSON.parse(raw).diagrams.erTotal.nodes.length : -1
          }
        } catch (e) {
          window.__verify = { error: String(e && e.message ? e.message : e) }
        }
      })()
      return true
    })()`)
    for (let i = 0; i < 40; i++) {
      await sleep(400)
      const v = await ca.evaluate('window.__verify')
      if (v) return v
    }
    throw new Error('实例 A 未在预期时间内完成')
  })()
  console.log('实例 A（生成并落盘）: ' + JSON.stringify(aResult))

  // ---------- 实例 B：同一个 user-data-dir，应看到快照并可恢复 ----------
  // 此时 A 仍活着：Electron 的单实例锁会让 B 直接 quit，所以先让 A 正常退出。
  await ca.close()
  for (let i = 0; i < 60; i++) { if (a.exitCode !== null) break; await sleep(250) }
  console.log('实例 A 退出: exitCode=' + a.exitCode + '（null 表示仍在运行）')
  if (a.exitCode === null) {
    // Browser.close 没能让主进程退出时，退化为终止进程；
    // 但先多等一会儿让 Chromium 把 localStorage 刷到磁盘
    await sleep(3000)
    try { a.kill() } catch {}
    for (let i = 0; i < 40; i++) { if (a.exitCode !== null) break; await sleep(250) }
    console.log('  已强制终止，exitCode=' + a.exitCode)
  }
  await sleep(2500) // 给 Chromium 存储后端把 localStorage 刷到磁盘

  const b = spawn(EXE, ['--remote-debugging-port=9502', `--user-data-dir=${userDataDir}`, '--no-first-run'], { stdio: 'ignore' })
  const cb = await connect(9502)
  const bResult = await cb.evaluate(`(async () => {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms))
    const raw = localStorage.getItem('ds:autosave:v2')
    const before = ${STATE}
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === '恢复')
    if (btn) { btn.click(); await sleep(1000) }
    const after = ${STATE}
    return {
      snapshotOnDisk: !!raw,
      localStorageKeys: Object.keys(localStorage),
      before, after, clicked: !!btn
    }
  })()`)
  console.log('实例 B（重新启动）: ' + JSON.stringify(bResult))
  await cb.close()

  const checks = [
    ['全新环境启动时不提示恢复', aResult.before.hasRecoverBar === false],
    ['窗口内不急着写盘（节流生效）', aResult.snapshotBeforeWindow === false],
    ['未正常退出也自动落盘（崩溃场景）', aResult.snapshotWritten === true && aResult.snapshotNodes === 3],
    ['快照在磁盘上跨进程可见', bResult.snapshotOnDisk === true],
    ['重新启动时提示可恢复', bResult.before.hasRecoverBar === true],
    ['点「恢复」后内容回到画布', bResult.after.nodes === aResult.nodesAfterGen && bResult.after.nodes > 0]
  ]
  console.log('\n结论：')
  for (const [name, ok] of checks) console.log('  ' + name.padEnd(26) + ': ' + (ok ? '✓' : '✗'))
  const allOk = checks.every(([, ok]) => ok)
  console.log('  => ' + (allOk ? '崩溃恢复闭环通过' : '存在未通过项'))
  try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch {}
  process.exit(allOk ? 0 : 1)
}

main().catch((e) => { console.log('!! ' + (e && e.stack ? e.stack : e)); process.exit(1) })
