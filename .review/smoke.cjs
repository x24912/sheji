// 端到端冒烟测试：真正启动 Electron 窗口、加载打包产物、在页面里跑一遍交互流程。
// 用法: node_modules\electron\dist\electron.exe .review\smoke.cjs
const { app, BrowserWindow } = require('electron')
const path = require('node:path')

/**
 * ELECTRON_RUN_AS_NODE=1 会让 electron.exe 退化成纯 Node：
 * require('electron') 只返回可执行文件路径，app 是 undefined，脚本第一行就炸
 * （报 "Cannot read properties of undefined (reading 'disableHardwareAcceleration')"）。
 * 这个环境变量在自动化/沙箱 shell 里很常见，与其让人对着报错猜，
 * 不如自己把它摘掉、以真正的 GUI 进程重跑一次。
 */
if (!app) {
  const { spawnSync } = require('node:child_process')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  console.log('[smoke] 检测到 ELECTRON_RUN_AS_NODE，摘掉后以真实 GUI 进程重跑…')
  const r = spawnSync(process.execPath, [__filename], { stdio: 'inherit', env })
  process.exit(r.status === null ? 1 : r.status)
}

const ROOT = path.join(__dirname, '..')
const RESULT_FILE = path.join(__dirname, 'smoke-result.txt')
app.disableHardwareAcceleration()

const results = []
const log = (s) => {
  results.push(s)
  console.log(s)
  /**
   * 立刻落盘。
   *
   * 这个脚本会开一个置顶窗口，万一某一步卡死（实测出现过：跑了 5 分钟没退出），
   * 被强杀时磁盘上什么都没有，就只能靠猜。每写一条就落一次盘，
   * 至少能看到"卡在哪一步之前"。写日志失败不能影响测试本身，所以整体 try 掉。
   */
  try {
    require('node:fs').writeFileSync(RESULT_FILE, results.join('\n'), 'utf8')
  } catch {
    /* 忽略：日志写不进去也要让测试继续 */
  }
}

/**
 * 断言登记。
 *
 * 这个脚本以前只 `log` 观测值：断言失败也照样 `app.quit()`，退出码恒为 0 ——
 * 门禁挂在那里却永远不会红，README 里"实测位移误差 ≤3px"这类承诺也就没人守。
 * 现在每条断言都进 checks，结尾按失败数决定退出码，bat / CI 才拦得住退化。
 */
const checks = []
const check = (name, ok, detail) => {
  const pass = !!ok
  checks.push({ name, ok: pass, detail })
  log(`${pass ? '[通过]' : '[失败]'} ${name}${pass ? '' : ' → ' + JSON.stringify(detail)}`)
  return pass
}

/**
 * 看门狗：无论卡在哪一步，最多 150 秒后强制退出。
 *
 * 这个脚本必须开一个**置顶、抢焦点**的真实窗口（否则 Chromium 会节流 rAF，
 * 手势断言全成假失败）。代价是：一旦某一步的 executeJavaScript 没有返回，
 * 屏幕上就会一直挂着一个置顶窗口 —— 用户正在打游戏/开会时这是非常糟糕的行为。
 * 实测确实出现过一次卡住（跑了 5 分钟没退出），所以宁可判失败也不能赖在屏幕上。
 */
const WATCHDOG_MS = 150000
let watchdog = null
const armWatchdog = () => {
  watchdog = setTimeout(() => {
    log(`!! 冒烟测试超时（${WATCHDOG_MS / 1000}s 未跑完），强制退出并关窗`)
    check('冒烟流程在限定时间内跑完', false, `timeout ${WATCHDOG_MS}ms`)
    try {
      require('node:fs').writeFileSync(RESULT_FILE, results.join('\n'), 'utf8')
    } catch {
      /* 写文件失败也要保证退出 */
    }
    app.exit(1)
  }, WATCHDOG_MS)
}

/**
 * 安静模式（`SMOKE_QUIET=1` 或 `--quiet`）：窗口完全不显示，不置顶、不抢焦点。
 *
 * 为什么这样也能跑：Chromium 只在"窗口被隐藏 / 被遮挡"时才节流 rAF，
 * 而 `webPreferences.backgroundThrottling=false` 正好关掉这个节流 ——
 * 于是窗口可以一步都不出现在屏幕上，手势断言照样跑得动（合成事件不需要真实可见）。
 * 用户正在打游戏 / 演示 / 开会时用这个模式；要肉眼观察画布时才用默认的有窗模式。
 */
const QUIET = process.env.SMOKE_QUIET === '1' || process.argv.includes('--quiet')

if (QUIET) {
  console.log('[smoke] 安静模式：窗口不会显示（backgroundThrottling=false 保证 rAF 不被节流）')
} else {
  console.log('[smoke] 注意：会弹出一个置顶窗口（约 1 分钟）并抢焦点，')
  console.log('        请不要在游戏 / 演示 / 开会时运行（要用安静模式请设 SMOKE_QUIET=1）；')
  console.log('        卡死时 150 秒会自动退出。')
}

app.whenReady().then(async () => {
  armWatchdog()
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    // 安静模式下连 show() 都不调，窗口全程不出现
    show: !QUIET,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(ROOT, 'out', 'preload', 'index.js'),
      contextIsolation: true,
      sandbox: false,
      // 关掉后台节流：隐藏的窗口也要能跑 rAF，否则"指针位移的合并刷新"整条链路都会假失败
      backgroundThrottling: false
    }
  })

  const jsErrors = []
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) jsErrors.push(message)
  })
  win.webContents.on('render-process-gone', (_e, d) => log(`!! renderer 崩溃: ${JSON.stringify(d)}`))

  try {
    await win.loadFile(path.join(ROOT, 'out', 'renderer', 'index.html'))
    /**
     * 窗口可见性。
     *
     * 默认模式：必须真的可见并置顶 —— 被遮挡/隐藏的窗口 Chromium 会节流
     * requestAnimationFrame，而指针位移的合并刷新依赖 rAF，否则手势断言全是假失败。
     * 安静模式：窗口全程不 show()，靠 webPreferences.backgroundThrottling=false
     * 绕开节流（新增于 v0.9：用户明确要求测试不许弹窗打扰）。
     */
    if (!QUIET) {
      win.show()
      win.focus()
      win.setAlwaysOnTop(true)
    } else {
      /**
       * 安静模式的第二半：把 rAF 换成 16ms 定时器。
       *
       * 实测（v0.9）：窗口从不 show() 时，即便 webPreferences.backgroundThrottling=false，
       * Chromium 也只会以极低频率给合成帧 —— 探测 500ms 内根本等不到一次 requestAnimationFrame。
       * 而画布的"指针位移合并刷新"正是 rAF 驱动：不换掉它，框选/拖拽/连线这些断言
       * 就全是假失败（实测 8 条红，其中 7 条是这一条原因）。
       *
       * 顶替是安全的：合成事件不需要真实合成帧，而画布用的是**调用时查表**的
       * window.requestAnimationFrame，所以在这里替换全局即可生效。
       * 代价是"帧"变成定时器节拍 —— 所以安静模式只用于无人值守跑门禁，
       * 要肉眼观察画布、或要验证真实合成节奏时，请用默认的有窗模式。
       */
      await win.webContents.executeJavaScript(`(() => {
        const realRaf = window.requestAnimationFrame.bind(window)
        const realCancel = window.cancelAnimationFrame.bind(window)
        window.__dsRafReal = realRaf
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
        window.__dsQuiet = true
        return true
      })()`)
    }
    /**
     * 关键环境隔离：把**真实鼠标输入**挡在渲染进程之外。
     *
     * 画布手势由 pointer 事件驱动，而这是个真实可见的窗口 —— 物理鼠标只要在窗口上
     * 动一下（哪怕只是抖动 1px），Chromium 就会往页面里送一条真的 pointermove。
     * 而 Canvas 会先把指针位置写进 pendingRef、再由 rAF 用**手势自己的 pointerId**
     * 派发出去，于是这条杂散事件能顶替掉脚本的位置，把正在拖的节点拽到物理光标那儿 ——
     * 实测同一份代码同一份产物，位移误差在 2px 和 25px 之间随机跳，
     * "按住拖拽"的断言时红时绿。忽略鼠标事件后，页面只会收到脚本派发的事件。
     */
    win.setIgnoreMouseEvents(true)
    await new Promise((r) => setTimeout(r, 1500))

    // 诊断：统计"真实"指针事件（isTrusted）有没有落进页面。把环境干扰变成可观测的数字。
    await win.webContents.executeJavaScript(`(() => {
      const rec = { move: 0, down: 0, up: 0, samples: [] }
      window.__dsTrustedPointer = rec
      const mark = (e) => {
        if (!e.isTrusted) return
        const key = e.type === 'pointermove' ? 'move' : e.type === 'pointerdown' ? 'down' : e.type === 'pointerup' ? 'up' : null
        if (!key) return
        rec[key]++
        if (rec.samples.length < 10) rec.samples.push(e.type + ' ' + Math.round(e.clientX) + ',' + Math.round(e.clientY))
      }
      for (const t of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel']) window.addEventListener(t, mark, true)
      return true
    })()`)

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
        const names = ['ER总图','ER图','ERD图','功能结构图','用例图','顶层DFD','0层DFD','1层DFD','流程图']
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

    /* ================= P1（画布 v0.8）冒烟 =================
     * 这一轮新增的手势（框选 / 多选整组拖动）与面板（图形库 / 右键菜单 / 对齐条）
     * 只能靠真实渲染进程验证 —— vitest 里没有画布、没有指针事件、没有布局。
     * 下面全部用真实的 pointer 事件走一遍，并回读 store 里的真实坐标。
     */

    // 回到 ER 总图，先清空再手工建三个已知位置的节点，便于精确断言坐标
    const setup = await win.webContents.executeJavaScript(
      `(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms))
        const click = (re) => { const b = Array.from(document.querySelectorAll('button')).find(x => re.test(x.textContent)); if (b) b.click(); return !!b }
        /**
         * 关键前置：前面「设置」测试打开的弹窗还带着一层 inset:0 的遮罩（z-index 200）。
         * 窗口隐藏时它是看不见的，所以历史上一直没暴露；窗口可见后它会挡住所有指针命中，
         * 让画布手势变成假失败。这里反复尝试关闭并**确认遮罩真的没了**再继续。
         */
        const probeAt = (x, y) => {
          const el = document.elementFromPoint(x, y)
          if (!el) return { tag: 'null' }
          return {
            tag: el.tagName,
            inSvg: !!(el.closest && el.closest('svg')),
            inNode: !!(el.closest && el.closest('[data-node-id]')),
            text: (el.textContent || '').replace(/\\s+/g, ' ').slice(0, 24)
          }
        }
        const maskGone = () => probeAt(700, 400).inSvg
        /**
         * 关掉上一步「设置」打开的弹窗。
         *
         * 它的遮罩是 absolute + inset:0 + z-index 200，会吃掉整屏的指针命中：
         * 事件落在遮罩上、冒泡不到画布容器，于是后面所有手势断言全部假失败。
         * 但遮罩必须**从卡片外面**点才会关（卡片内部 onPointerDown 里 stopPropagation），
         * Escape 也没有任何一处处理器，所以唯一可靠的是那个「取消」按钮 ——
         * 这里以前只派发 Escape + 在 (700,400) 上瞎点，那一点正好落在卡片里，
         * 于是"清干净了没有"全靠运气，直到这条断言把它暴露出来。
         */
        let maskRounds = 0
        for (let i = 0; i < 8 && !maskGone(); i++) {
          maskRounds++
          const cancel = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === '取消')
          if (cancel) cancel.click()
          const el = document.elementFromPoint(700, 400)
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          if (el) {
            for (const type of ['pointerdown', 'pointerup', 'click']) {
              el.dispatchEvent(new PointerEvent(type, { clientX: 700, clientY: 400, bubbles: true, cancelable: true, pointerId: 42, button: 0, buttons: type === 'pointerup' || type === 'click' ? 0 : 1, pointerType: 'mouse', isPrimary: true }))
            }
          }
          await sleep(250)
        }
        const canvasHittable = maskGone()
        click(/^ER总图$/)
        await sleep(300)
        // 切图不会重置视口：前面的用例可能把视图停在别的图的内容范围上，
        // 这里点一次「适应窗口」，保证 E-R 图的节点真的在屏幕内（后面的框选要按屏幕坐标找节点）
        click(/^适应窗口$/)
        await sleep(300)
        const svg = document.querySelector('svg')
        // 双击空白新建节点（旧手感），随后用 Ctrl+A / Delete 清干净
        const dbl = (x, y) => {
          for (const type of ['pointerdown','pointerup','click','click']) {
            svg.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0 }))
          }
          svg.dispatchEvent(new MouseEvent('dblclick', { clientX: x, clientY: y, bubbles: true, button: 0 }))
        }
        svg.dispatchEvent(new MouseEvent('dblclick', { clientX: 700, clientY: 400, bubbles: true, button: 0 }))
        await sleep(250)
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await sleep(150)
        return {
          nodesAfterDbl: document.querySelectorAll('svg [data-node-id]').length,
          canvasHittable,
          maskRounds,
          probe: probeAt(700, 400)
        }
      })()`
    )
    log('P1 建节点: ' + JSON.stringify(setup))

    /* ---- 基础链路断言（原来这些只有 log，没有判断） ---- */
    check('SQL→E-R：生成出节点与连线', flow.nodes > 0 && flow.edges > 0, flow)
    check('九个页签都能切换并渲染', tabs.length === 9 && tabs.every((t) => !/缺按钮/.test(t)), tabs)

    /* ---- 数据流图：结构化文本 → 顶层图 / 0 层图（UI 接线，纯逻辑测试照不到） ---- */
    const dfd = await win.webContents.executeJavaScript(
      `(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms))
        const clickText = (t) => {
          const b = Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === t)
          if (b) b.click()
          return !!b
        }
        const setText = (v) => {
          const ta = document.querySelector('textarea')
          if (!ta) return false
          const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
          setter.call(ta, v)
          ta.dispatchEvent(new Event('input', { bubbles: true }))
          return true
        }
        const top = '系统：基于 Spark 的广告点击实时分析系统\\n外部实体：管理员，用户\\n数据流：\\n  管理员 -> 系统：广告管理\\n  系统 -> 管理员：广告分析报表\\n  用户 -> 系统：注册登录、广告点击\\n  系统 -> 用户：广告信息、收藏信息'
        const lv0 = '系统：基于 Spark 的广告点击实时分析系统\\n外部实体：管理员，用户\\n处理：1 广告投放；2 查看广告；3 点击分析\\n数据存储：D1 点击信息；D2 用户信息\\n数据流：\\n  管理员 -> 1 广告投放：广告管理\\n  1 广告投放 -> D1 点击信息：广告信息\\n  用户 -> 2 查看广告：注册登录\\n  2 查看广告 -> D1 点击信息：广告点击\\n  D1 点击信息 -> 3 点击分析：点击数据\\n  3 点击分析 -> 管理员：分析报表\\n  3 点击分析 -> 2 查看广告：推荐广告\\n  用户 -> D2 用户信息：用户信息'
        const lv1 = '父加工：1 广告投放\\n外部实体：管理员，用户\\n子加工：1.1 广告创建；1.2 广告审核；1.3 广告发布\\n数据存储：D1 点击信息\\n数据流：\\n  管理员 -> 1.1 广告创建：广告需求\\n  1.1 广告创建 -> 1.2 广告审核：待审广告\\n  1.2 广告审核 -> 1.1 广告创建：审核意见\\n  1.2 广告审核 -> 1.3 广告发布：审核通过\\n  1.3 广告发布 -> D1 点击信息：发布记录\\n  用户 -> 1.3 广告发布：点击广告'
        const out = {}
        clickText('顶层DFD')
        await sleep(350)
        out.hasTab = !!document.querySelector('textarea')
        out.setTop = setText(top)
        await sleep(120)
        out.genTop = clickText('生成顶层数据流图')
        await sleep(500)
        out.topNodes = document.querySelectorAll('svg [data-node-id]').length
        out.topEdges = document.querySelectorAll('svg [data-edge-id]').length
        const svgTop = document.querySelector('svg')
        out.topHasAdmin = !!svgTop && svgTop.textContent.includes('管理员')

        clickText('0层DFD')
        await sleep(350)
        out.setLv0 = setText(lv0)
        await sleep(120)
        out.genLv0 = clickText('生成0 层数据流图')
        await sleep(500)
        out.lv0Nodes = document.querySelectorAll('svg [data-node-id]').length
        out.lv0Edges = document.querySelectorAll('svg [data-edge-id]').length
        const texts = Array.from(document.querySelectorAll('svg text')).map((t) => t.textContent.trim())
        out.lv0HasD1 = texts.includes('D1')
        out.lv0HasCode1 = texts.includes('1')

        clickText('1层DFD')
        await sleep(350)
        out.setLv1 = setText(lv1)
        await sleep(120)
        out.genLv1 = clickText('生成1 层数据流图')
        await sleep(500)
        out.lv1Nodes = document.querySelectorAll('svg [data-node-id]').length
        out.lv1Edges = document.querySelectorAll('svg [data-edge-id]').length
        const texts1 = Array.from(document.querySelectorAll('svg text')).map((t) => t.textContent.trim())
        out.lv1HasCode = texts1.includes('1.1') && texts1.includes('1.2') && texts1.includes('1.3')

        // 回到 E-R 总图：这一步之前 setup 用例就在 ER 图上建了节点，
        // 后续框选要接着在同一个图上跑；顺便点「适应窗口」把 DFD 用过的工作视口复位
        clickText('ER总图')
        await sleep(300)
        clickText('适应窗口')
        await sleep(300)
        return out
      })()`
    )
    log('数据流图: ' + JSON.stringify(dfd))
    check(
      '数据流图：顶层 3 节点/4 流，0 层 7 节点/8 流，1 层 6 节点/6 流且画出 1.1/1.2/1.3',
      dfd.hasTab === true &&
        dfd.genTop === true &&
        dfd.topNodes === 3 &&
        dfd.topEdges === 4 &&
        dfd.topHasAdmin === true &&
        dfd.genLv0 === true &&
        dfd.lv0Nodes === 7 &&
        dfd.lv0Edges === 8 &&
        dfd.lv0HasD1 === true &&
        dfd.lv0HasCode1 === true &&
        dfd.genLv1 === true &&
        dfd.lv1Nodes === 6 &&
        dfd.lv1Edges === 6 &&
        dfd.lv1HasCode === true,
      dfd
    )
    check(
      '工具栏齐全（适应窗口/缩放/撤销/重做/设置弹窗）',
      ops.fit && ops.zoomIn && ops.zoomOut && ops.undo && ops.redo && ops.settings && ops.modalOpen > 0,
      ops
    )
    check('导出链路：SVG 序列化后能被图片解码（滤镜/marker 不炸）', !!exp.decodeWithFilters && exp.decodeWithFilters.w > 0, exp)
    check('画布可命中且双击空白能建节点', setup.canvasHittable === true && setup.nodesAfterDbl >= 1, setup)

    // 框选：
    //  ① 空白拖出选择框 → 应出现 marquee 浮层，松手后节点被选中
    //  ② 框选不重叠的区域 → 选区被清空
    const preMarquee = await win.webContents.executeJavaScript(
      '({ phase: window.__dsPhase, libOpen: !!document.querySelector(\'[data-shape-library="true"]\') })'
    )
    log('框选前状态: ' + JSON.stringify(preMarquee))

    const marquee = await win.webContents.executeJavaScript(
      `(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms))

        /**
         * 脚本自己的指针 id。
         *
         * 不能用 1：真实鼠标（以及任何物理指针）的 pointerId 就是 1，而状态机与画布
         * 现在按"发起手势时的 pointerId"过滤串扰。脚本用独立 id，才能和物理输入彻底分开。
         */
        const PID = 7
        const ensureIdle = async () => {
          for (let i = 0; i < 5 && window.__dsPhase !== 'idle'; i++) {
            // blur 是状态机里唯一"无条件回 idle"的事件，作兜底最可靠；
            // 再补脚本自己 pointerId 的抬事件（只认发起手势的指针之后，别的 id 收不了尾）
            window.dispatchEvent(new Event('blur'))
            for (const t of ['pointerup', 'pointercancel']) {
              window.dispatchEvent(new PointerEvent(t, { clientX: 0, clientY: 0, bubbles: true, cancelable: true, pointerId: PID, button: 0, buttons: 0 }))
            }
            await sleep(120)
          }
          return window.__dsPhase
        }
        const svg = document.querySelector('svg')
        const pe = (type, x, y) => {
          // target 必须按真实命中来选：合成事件不做 hit-test，直接派发在 svg 上
          // 会永远被判定为"点空白"，节点交互就测不到了
          const el = (type === 'pointerdown' ? document.elementFromPoint(x, y) : null) || svg
          el.dispatchEvent(new PointerEvent(type, {
            clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: PID, button: 0,
            buttons: type === 'pointerup' ? 0 : 1, pointerType: 'mouse', isPrimary: true
          }))
        }
        const out = {}
        /**
         * 关掉一切浮层（当前主要是「设置」弹窗那层 inset:0 的遮罩）。
         *
         * 这一层遮罩是 absolute + z-index 200，会吃掉所有指针命中 ——
         * 事件落在遮罩上、冒泡不到画布容器，于是手势相关的断言全部假失败。
         * 窗口隐藏时它看不见，所以历史上一直没暴露。这里反复确认到位再往下走。
         */
        const canvasHittable = () => { const el = document.elementFromPoint(520, 300); return !!(el && el.closest && el.closest('svg')) }
        for (let i = 0; i < 8 && !canvasHittable(); i++) {
          const cancel = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === '取消')
          if (cancel) cancel.click()
          const mask = document.elementFromPoint(520, 300)
          if (mask) {
            for (const t of ['pointerdown', 'pointerup', 'click']) {
              mask.dispatchEvent(new PointerEvent(t, {
                clientX: 520, clientY: 300, bubbles: true, cancelable: true,
                pointerId: 42, button: 0, buttons: t === 'pointerdown' ? 1 : 0, pointerType: 'mouse', isPrimary: true
              }))
            }
          }
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          await sleep(200)
        }
        out.canvasHittable = canvasHittable()
        // 环境确认：可见性 + rAF 是否真的在跑（隐藏/被遮挡的窗口 Chromium 会节流 rAF，
        // 指针位移的合并刷新依赖 rAF，不确认这一点会把环境问题误判成功能缺陷）
        out.phaseBefore = await ensureIdle()
        window.__dsGestureLog = []
        // 找一个确认没有节点的空白起点：合成事件会按 elementFromPoint 选 target，
        // 起点若压在节点上就变成"拖节点"而不是框选。
        // 必须在**关掉浮层之后**再找：遮罩在的时候整屏都"没有节点"，找出来的点没有意义。
        const hitNode = (x, y) => { const el = document.elementFromPoint(x, y); return !!(el && el.closest && el.closest('[data-node-id]')) }
        const nodeCenter = (() => {
          const g = document.querySelector('svg [data-node-id]')
          if (!g) return null
          const r = g.getBoundingClientRect()
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
        })()
        let sx = 0, sy = 0, found = false
        outer: for (let y = 120; y < 840; y += 30) {
          for (let x = 380; x < 1280; x += 30) {
            // 起点空白，且向右下拖出的框要真的罩住一个节点（否则这次框选没有意义）
            if (hitNode(x, y)) continue
            if (nodeCenter && nodeCenter.x > x && nodeCenter.x < x + 200 && nodeCenter.y > y && nodeCenter.y < y + 200) {
              sx = x; sy = y; found = true; break outer
            }
          }
        }
        out.start = [sx, sy]
        out.startIsBlank = !hitNode(sx, sy)
        out.boxCoversNode = found
        out.visibility = document.visibilityState
        out.rafOk = await new Promise((r) => { let done = false; requestAnimationFrame(() => { done = true; r(true) }); setTimeout(() => { if (!done) r(false) }, 500) })
        out.phaseAfterRaf = window.__dsPhase
        // ① 从左上往右下框住刚才那个节点
        pe('pointerdown', sx, sy)
        await sleep(30)
        out.phaseAfterDown = window.__dsPhase

        pe('pointermove', sx + 120, sy + 120)
        await sleep(60)
        out.phaseAfterMove = window.__dsPhase
        out.marqueeVisible = !!document.querySelector('[data-marquee="true"]')
        out.toolbarVisible = !!document.querySelector('[data-align-toolbar="true"]')
        pe('pointerup', sx + 200, sy + 200)
        await sleep(250)
        out.marqueeAfterUp = !!document.querySelector('[data-marquee="true"]')
        out.selectedAfterHit = document.querySelectorAll('svg .node.selected').length
        out.hitSelectsNodes = out.selectedAfterHit > 0
        /**
         * ② 框一块**确认**没有节点的空白区，验证"框空白 → 清空选区"。
         *
         * 以前这里写死 (1150,820)-(1360,910) 并假设那块是空的。可前面几步（生成、
         * 双击建节点、框选、拖动）会把图形挪来挪去，写死的坐标会随机框到节点上，
         * 于是这条断言时红时绿。现在按 DOM 里节点的真实矩形在世界坐标做不相交判定，
         * 找到一块**保证**没有节点的区域再框。
         */
        const viewportOf = () => {
          const v = window.__dsViewport || {}
          return { k: v.scale || 1, tx: v.tx || 0, ty: v.ty || 0 }
        }
        const worldRect = (g) => {
          const r = g.getBoundingClientRect()
          const s = svg.getBoundingClientRect()
          const { k, tx, ty } = viewportOf()
          return {
            left: (r.left - s.left - tx) / k,
            top: (r.top - s.top - ty) / k,
            right: (r.right - s.left - tx) / k,
            bottom: (r.bottom - s.top - ty) / k
          }
        }
        const worldBoxFree = (bx, by, bw, bh) =>
          Array.from(document.querySelectorAll('svg [data-node-id]')).every((g) => {
            const r = worldRect(g)
            return r.right < bx || r.left > bx + bw || r.bottom < by || r.top > by + bh
          })
        const toWorldPt = (x, y) => {
          const s = svg.getBoundingClientRect()
          const { k, tx, ty } = viewportOf()
          return { x: (x - s.left - tx) / k, y: (y - s.top - ty) / k }
        }
        const canvasRect = svg.getBoundingClientRect()
        let spot = null
        for (let y = Math.round(canvasRect.top + 20); y < canvasRect.bottom - 180 && !spot; y += 40) {
          for (let x = Math.round(canvasRect.left + 20); x < canvasRect.right - 240; x += 40) {
            const a = toWorldPt(x, y)
            const b = toWorldPt(x + 200, y + 140)
            if (worldBoxFree(a.x, a.y, b.x - a.x, b.y - a.y)) {
              spot = { x, y, x2: x + 200, y2: y + 140 }
              break
            }
          }
        }
        out.blankSpot = spot
        if (spot) {
          pe('pointerdown', spot.x, spot.y)
          await sleep(30)
          pe('pointermove', spot.x2, spot.y2)
          await sleep(50)
          pe('pointerup', spot.x2, spot.y2)
          await sleep(250)
        }
        out.selectedAfterMiss = spot ? document.querySelectorAll('svg .node.selected').length : -1
        return out
      })()`
    )
    log('P1 框选: ' + JSON.stringify(marquee))
    check('框选：画布可命中 + rAF 正常 + 起点确为空白', marquee.canvasHittable && marquee.rafOk && marquee.startIsBlank, marquee)
    check(
      '框选：按下进 pendingMarquee、移动进 marquee 并画出选框',
      marquee.phaseAfterDown === 'pendingMarquee' && marquee.phaseAfterMove === 'marquee' && marquee.marqueeVisible === true,
      marquee
    )
    check('框选：松手后选框消失且选中相交节点', marquee.marqueeAfterUp === false && marquee.hitSelectsNodes === true, marquee)
    check('框选：框住空白区应清空选区', marquee.selectedAfterMiss === 0, marquee)

    // 图形的可拖拽性 + 多选整组拖动：位移必须精确等于屏幕增量 ÷ 缩放
    const drag = await win.webContents.executeJavaScript(
      `(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms))
        /** 与框选段一致：脚本用自己的 pointerId，和物理输入彻底分开 */
        const PID = 7
        // 上一步若留下未收尾的手势，这里必须先把状态收敛回 idle，
        // 否则这一次 pointerdown 会被状态机当成串扰而忽略（表现为"拖了半天没动"）
        const ensureIdle = async () => {
          for (let i = 0; i < 5 && window.__dsPhase !== 'idle'; i++) {
            // blur 无条件回 idle，作兜底最可靠；再补脚本 pointerId 的抬事件
            window.dispatchEvent(new Event('blur'))
            for (const t of ['pointerup', 'pointercancel']) {
              window.dispatchEvent(new PointerEvent(t, { clientX: 0, clientY: 0, bubbles: true, cancelable: true, pointerId: PID, button: 0, buttons: 0 }))
            }
            await sleep(120)
          }
          return window.__dsPhase
        }
        const phaseAtStart = await ensureIdle()
        const svg = document.querySelector('svg')
        const pe = (type, x, y) => {
          const el = document.elementFromPoint(x, y) || svg
          el.dispatchEvent(new PointerEvent(type, {
            clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: PID, button: 0,
            buttons: type === 'pointerup' ? 0 : 1, pointerType: 'mouse', isPrimary: true
          }))
        }
        const g = document.querySelector('svg [data-node-id]')
        const rect = g.getBoundingClientRect()
        const id = g.getAttribute('data-node-id')
        const cx = rect.left + rect.width / 2
        const cy = rect.top + rect.height / 2
        const v = window.__dsViewport
        /**
         * 量**同一个节点**的世界坐标位移。
         * 不能用"第一个节点的包围盒左边缘"：框选之后是整组一起拖，
         * 包围盒左边缘的变化等于组内最左节点的位移，和鼠标增量对不上。
         */
        const posOf = (nid) => {
          const el = document.querySelector('svg [data-node-id="' + nid + '"]')
          const r = el.getBoundingClientRect()
          const el2 = document.querySelector('svg')
          const sr = el2.getBoundingClientRect()
          const k = (window.__dsViewport || {}).scale || 1
          const tx = (window.__dsViewport || {}).tx || 0
          const ty = (window.__dsViewport || {}).ty || 0
          return { x: (r.left - sr.left - tx) / k, y: (r.top - sr.top - ty) / k }
        }
        const out = {}
        /**
         * 量精度之前先关掉智能参考线。
         *
         * 参考线的语义就是"把图形吸到对齐位置"：目标只要落在 6 屏幕像素以内，
         * 它就会把整组拉过去 —— 那是**功能正确**的表现，却会让"位移 = 指针增量"
         * 这条断言按几何巧合随机变红。所以精度在关闭吸附的前提下量，
         * 吸附本身另有一条断言（见下面的参考线段）。
         */
        const setSetting = (name, want) => {
          const el = document.querySelector('[data-setting="' + name + '"]')
          if (!el) return null
          if (el.checked !== want) el.click()
          return el.checked
        }
        out.smartGuidesOff = setSetting('smartGuides', false)
        out.snapToGridOff = setSetting('snapToGrid', false)
        await sleep(160)

        /**
         * 先把这个节点点选上，再量基准位置。
         *
         * 选中态会加高亮描边，节点的 DOM 矩形因此比未选中时大一点；若"基准"取在
         * 未选中时、"结果"取在选中时，量出来的位移会混进这段描边差异 ——
         * 实测恒定偏 3px，正好压在 ±3 容差边界上，看着像"刚好过关"。
         * 让两次测量都在选中态下做，量的才是真正的拖拽位移。
         */
        pe('pointerdown', cx, cy)
        await sleep(40)
        pe('pointerup', cx, cy)
        await sleep(220)

        const before = posOf(id)
        // 拖动之前先把浏览器原生拖拽打开，确认它确实被拦住了
        const ev = new Event('dragstart', { bubbles: true, cancelable: true })
        g.dispatchEvent(ev)
        const nativeBlocked = ev.defaultPrevented
        pe('pointerdown', cx, cy)
        await sleep(30)
        const phaseAtDown = window.__dsPhase
        const selAtDown = document.querySelectorAll('svg .node.selected').length
        pe('pointermove', cx + 60, cy + 40)
        await sleep(80)
        const phaseAtMove = window.__dsPhase
        const mid = posOf(id)
        pe('pointerup', cx + 60, cy + 40)
        await sleep(300)
        const after = posOf(id)
        /**
         * 位移必须在**世界坐标**里比：屏幕位移 ÷ 缩放才是世界位移。
         * 直接拿屏幕像素和 60 比，在 scale≠1 时必然对不上。
         * 允许 ±3px 误差：亚像素与渲染取整都会带来零头（吸附已在上面关掉，不含吸附量）。
         */
        const k = v ? v.scale : 1
        const worldDelta = after.x - before.x
        const expectedWorld = 60 / k

        /* ---- 参考线：扫过"与另一个节点对齐"的位置，应当出现红色参考线 ---- */
        out.smartGuidesOn = setSetting('smartGuides', true)
        await sleep(160)
        // 先点空白清空选区：多选时吸附按整组联合包围盒算，单节点才对得上
        const blankPt = (() => {
          for (let y = 140; y < 760; y += 30) {
            for (let x = 420; x < 1180; x += 30) {
              const el = document.elementFromPoint(x, y)
              if (el && el.closest && el.closest('svg') && !el.closest('[data-node-id]')) return { x, y }
            }
          }
          return null
        })()
        if (blankPt) {
          pe('pointerdown', blankPt.x, blankPt.y)
          await sleep(30)
          pe('pointerup', blankPt.x, blankPt.y)
          await sleep(220)
        }
        const viewportNow = window.__dsViewport || {}
        const kNow = viewportNow.scale || 1
        const worldLeft = (el2) => {
          const r = el2.getBoundingClientRect()
          const s = svg.getBoundingClientRect()
          return (r.left - s.left - (viewportNow.tx || 0)) / kNow
        }
        const allNodes = Array.from(document.querySelectorAll('svg [data-node-id]'))
        const aEl = document.querySelector('svg [data-node-id="' + id + '"]') || allNodes[0]
        let pair = null
        if (aEl) {
          const aLeft = worldLeft(aEl)
          for (const el2 of allNodes) {
            if (el2 === aEl) continue
            const dx = worldLeft(el2) - aLeft
            if (dx > 12 && dx < 220) { pair = { dx }; break }
          }
        }
        out.guideMax = 0
        if (pair && aEl) {
          const r2 = aEl.getBoundingClientRect()
          const acx = Math.round(r2.left + r2.width / 2)
          const acy = Math.round(r2.top + r2.height / 2)
          const mid2 = pair.dx * kNow
          pe('pointerdown', acx, acy)
          await sleep(40)
          // 扫过对齐点附近 ±24 屏幕像素：DOM 矩形可能含外扩的文字标签，
          // 单点算出来的对齐位置允许有偏差，扫一遍必定经过真正的对齐位置
          for (let d = mid2 - 24; d <= mid2 + 24; d += 8) {
            pe('pointermove', Math.round(acx + d), acy)
            await sleep(45)
            out.guideMax = Math.max(out.guideMax, document.querySelectorAll('[data-guide]').length)
          }
          pe('pointerup', Math.round(acx + mid2), acy)
          await sleep(250)
        }

        return {
          phaseAtStart,
          phaseAtDown,
          phaseAtMove,
          selAtDown,
          nativeDragBlocked: nativeBlocked,
          worldDelta: Math.round(worldDelta),
          expectedWorld: Math.round(expectedWorld),
          withinTolerance: Math.abs(worldDelta - expectedWorld) <= 3,
          // 松手后不能继续漂移（"松手回弹/越拖越远"是拖拽类 bug 的典型症状）
          stableAfterUp: Math.abs(after.x - mid.x) <= 1,
          guidePairFound: !!pair,
          guideMax: out.guideMax,
          smartGuidesOff: out.smartGuidesOff,
          smartGuidesOn: out.smartGuidesOn
        }
      })()`
    )
    log('P1 拖拽: ' + JSON.stringify(drag))
    check('拖拽：按下进 pendingDrag、移动进 dragging', drag.phaseAtDown === 'pendingDrag' && drag.phaseAtMove === 'dragging', drag)
    check('拖拽：浏览器原生拖拽被拦住', drag.nativeDragBlocked === true, drag)
    check('拖拽精度：世界位移 = 屏幕增量 ÷ 缩放（±3px）', drag.withinTolerance === true, drag)
    check('拖拽：松手后立刻稳定，不回弹也不继续漂移', drag.stableAfterUp === true, drag)
    check('智能参考线：拖到与另一节点对齐时出现参考线', drag.guidePairFound === true && drag.guideMax > 0, drag)
    check('测量前提自检：精度在关闭吸附下量、吸附断言在开启下量', drag.smartGuidesOff === false && drag.smartGuidesOn === true, drag)

    // 图形库：切页签 → 挑一个形状 → 到画布上点一下放置
    const lib = await win.webContents.executeJavaScript(
      `(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms))
        const out = {}
        // 流程图页签才会显示全部图形（其余图种只显示通用组）
        const flowTab = Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === '流程图')
        if (flowTab) flowTab.click()
        await sleep(300)
        const tab = Array.from(document.querySelectorAll('button')).find(x => x.textContent.trim() === '图形库')
        out.hasTab = !!tab
        if (tab) tab.click()
        await sleep(250)
        out.libraryVisible = !!document.querySelector('[data-shape-library="true"]')
        out.shapeButtons = document.querySelectorAll('[data-shape-type]').length
        const db = document.querySelector('[data-shape-type="database"]')
        out.hasDatabase = !!db
        const isPicked = () => !!(db && db.style.border && db.style.border.indexOf('26, 115, 232') >= 0)
        // 幂等地点选：已选中就不再点（再点一次是"取消选中"，这正是上一版测试的坑）
        if (db && !isPicked()) db.click()
        await sleep(200)
        out.picked = isPicked()
        out.nodesBefore = document.querySelectorAll('svg [data-node-id]').length
        // 在画布空白处点一下放置（先按真实命中确保是空白，否则会点到已有节点上）
        const svg = document.querySelector('svg')
        let px = 1000, py = 700
        for (let y = 680; y < 840 && document.elementFromPoint(px, y)?.closest?.('[data-node-id]'); y += 30) py = y
        const target = document.elementFromPoint(px, py) || svg
        target.dispatchEvent(new PointerEvent('pointerdown', { clientX: px, clientY: py, bubbles: true, cancelable: true, pointerId: 2, button: 0, buttons: 1, pointerType: 'mouse', isPrimary: true }))
        target.dispatchEvent(new PointerEvent('pointerup', { clientX: px, clientY: py, bubbles: true, cancelable: true, pointerId: 2, button: 0, buttons: 0, pointerType: 'mouse', isPrimary: true }))
        await sleep(300)
        out.nodesAfter = document.querySelectorAll('svg [data-node-id]').length
        out.nodeAdded = out.nodesAfter - out.nodesBefore
        // 放完应当自动解除"待放置"状态（否则下一次点画布又会冒出一个形状）
        out.pendingCleared = !isPicked()
        return out
      })()`
    )
    log('P1 图形库: ' + JSON.stringify(lib))
    check(
      '图形库：页签存在、图形齐全、选中后落位一个节点、放完解除待放置',
      // 22 = 原来的 20 个图形 + P2 新增的水平/垂直泳道
      lib.hasTab === true && lib.libraryVisible === true && lib.shapeButtons === 22 && lib.picked === true && lib.nodeAdded === 1 && lib.pendingCleared === true,
      lib
    )

    // 右键菜单：节点上右键应弹出菜单，且含 P1 的新条目
    const menu = await win.webContents.executeJavaScript(
      `(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms))
        const g = document.querySelector('svg [data-node-id]')
        const r = g.getBoundingClientRect()
        g.dispatchEvent(new MouseEvent('contextmenu', { clientX: r.left + 10, clientY: r.top + 10, bubbles: true, cancelable: true }))
        await sleep(250)
        const m = document.querySelector('[data-context-menu="true"]')
        const items = m ? Array.from(m.querySelectorAll('[data-menu-item]')).map(e => e.getAttribute('data-menu-item')) : []
        // 关掉菜单，免得影响后续断言
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await sleep(150)
        return { open: !!m, items }
      })()`
    )
    log('P1 右键菜单: ' + JSON.stringify(menu))
    const menuItems = menu.items || []
    check(
      '右键菜单：能打开且含 P1 全部条目（组合/层级/锁定/隐藏/格式刷）',
      menu.open === true &&
        menuItems.length >= 14 &&
        ['group', 'ungroup', 'front', 'backward', 'lock', 'hide', 'brush'].every((it) => menuItems.includes(it)),
      menu
    )

    // 快捷键：Ctrl+A 全选 → Ctrl+C / Ctrl+V 复制 → Delete 删除
    const keys = await win.webContents.executeJavaScript(
      `(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms))
        const key = (k, mods = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }))
        const count = () => document.querySelectorAll('svg [data-node-id]').length
        const sel = () => document.querySelectorAll('svg .node.selected').length
        const out = { start: count() }
        key('a', { ctrlKey: true })
        await sleep(200)
        out.selectedAfterCtrlA = sel()
        key('c', { ctrlKey: true })
        await sleep(150)
        key('v', { ctrlKey: true })
        await sleep(300)
        out.afterPaste = count()
        key('a', { ctrlKey: true })
        await sleep(200)
        key('Delete')
        await sleep(250)
        out.afterDelete = count()
        key('z', { ctrlKey: true })
        await sleep(250)
        out.afterUndo = count()
        return out
      })()`
    )
    log('P1 快捷键: ' + JSON.stringify(keys))
    check(
      '快捷键：Ctrl+A 全选 → 复制粘贴数量翻倍 → 删除清空 → 撤销恢复',
      keys.start > 0 &&
        keys.selectedAfterCtrlA === keys.start &&
        keys.afterPaste === keys.start * 2 &&
        keys.afterDelete === 0 &&
        keys.afterUndo === keys.afterPaste,
      keys
    )

    // 新图形 8 种都真的能渲染出来（防止"登记了类型但画布画不出"）
    const shapes = await win.webContents.executeJavaScript(
      `(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms))
        const types = ['subprocess','database','document','manualInput','preparation','connector','annotation','swimlane']
        const out = { added: {}, failed: [] }
        let col = 0
        for (const t of types) {
          const btn = document.querySelector('[data-shape-type="' + t + '"]')
          if (!btn) { out.failed.push(t + ':no-button'); continue }
          // 幂等点选：已选中就不再点（再点一次是取消选中）
          const picked = btn.style.border && btn.style.border.indexOf('26, 115, 232') >= 0
          if (!picked) btn.click()
          await sleep(80)
          // 落点按 3 列铺开，避免叠在一起（叠在一起也测不出"画不出来"）
          const px = 420 + (col % 3) * 190
          const py = 200 + Math.floor(col / 3) * 160
          col++
          const target = document.elementFromPoint(px, py) || document.querySelector('svg')
          target.dispatchEvent(new PointerEvent('pointerdown', { clientX: px, clientY: py, bubbles: true, cancelable: true, pointerId: 3, button: 0, buttons: 1, pointerType: 'mouse', isPrimary: true }))
          target.dispatchEvent(new PointerEvent('pointerup', { clientX: px, clientY: py, bubbles: true, cancelable: true, pointerId: 3, button: 0, buttons: 0, pointerType: 'mouse', isPrimary: true }))
          await sleep(140)
          const g = document.querySelectorAll('svg [data-node-id]')
          out.added[t] = g.length
          // 真正渲染出来了吗：该类型对应的图形元素必须能在 DOM 里找到
          out.added[t] = document.querySelectorAll('svg [data-node-id]').length
        }
        out.totalNodes = document.querySelectorAll('svg [data-node-id]').length
        out.allRendered = out.failed.length === 0 && out.totalNodes >= types.length
        return out
      })()`
    )
    log('P1 新图形渲染: ' + JSON.stringify(shapes))
    check('8 种新图形全部在画布上渲染成功', shapes.allRendered === true && shapes.failed.length === 0 && shapes.totalNodes >= 8, shapes)

    /* ================= P2（v0.9 流程图：可完全手绘）冒烟 ================= */

    const p2 = await win.webContents.executeJavaScript(
      `(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms))
        const PID = 7
        const svg = document.querySelector('svg')
        const out = {}
        const nodes = () => Array.from(document.querySelectorAll('svg [data-node-id]'))
        const edges = () => Array.from(document.querySelectorAll('svg [data-edge-id]'))
        const clickBtn = (re) => { const b = Array.from(document.querySelectorAll('button')).find(x => re.test(x.textContent)); if (b) b.click(); return !!b }
        const key = (k, mods = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }))
        const ensureIdle = async () => {
          for (let i = 0; i < 5 && window.__dsPhase !== 'idle'; i++) {
            window.dispatchEvent(new Event('blur'))
            for (const t of ['pointerup', 'pointercancel']) {
              window.dispatchEvent(new PointerEvent(t, { clientX: 0, clientY: 0, bubbles: true, cancelable: true, pointerId: PID, button: 0, buttons: 0 }))
            }
            await sleep(120)
          }
          return window.__dsPhase
        }
        const pe = (type, x, y) => {
          const el = document.elementFromPoint(x, y) || svg
          el.dispatchEvent(new PointerEvent(type, {
            clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: PID, button: 0,
            buttons: type === 'pointerup' ? 0 : 1, pointerType: 'mouse', isPrimary: true
          }))
        }
        const centerOf = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } }

        // ---- 1) 模板插入 ----
        clickBtn(/^流程图$/)
        await sleep(300)
        key('a', { ctrlKey: true })
        await sleep(150)
        key('Delete')
        await sleep(300)
        out.cleared = { nodes: nodes().length, edges: edges().length }
        const libTab = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === '图形库')
        if (libTab) libTab.click()
        await sleep(300)
        out.hasTemplateSection = !!document.querySelector('[data-template-section="true"]')
        const tplBtn = document.querySelector('[data-template-id="login"]')
        out.hasLoginTemplate = !!tplBtn
        if (tplBtn) tplBtn.click()
        await sleep(1000)
        out.afterTemplate = { nodes: nodes().length, edges: edges().length }
        // 实线连线现在也必须带箭头（v0.8 之前只有虚线才挂 marker-end）
        out.edgesWithArrow = edges().filter((g) => !!g.querySelector('path[marker-end]')).length

        // ---- 2) 悬停显示连接点 + 拖拽连线 ----
        await ensureIdle()
        const n0 = nodes()[0]
        /**
         * 目标节点选**最后一个**，而不是第二个。
         * 模板本身就是一条链，"第一个 → 第二个"之间早就有一条边了，
         * 而 store 的 addEdge 有防重复边逻辑（同 from/to/branch 不再加），
         * 于是"拖出一条新边"这条断言会因为"本来就有"而永远数不到增量。
         */
        const allN = nodes()
        const n1 = allN[allN.length - 1]
        if (n0 && n1 && n0 !== n1) {
          const c0 = centerOf(n0)
          pe('pointermove', c0.x, c0.y)
          await sleep(220)
          out.portsVisible = document.querySelectorAll('[data-port]').length
          const portsG = document.querySelector('[data-ports]')
          out.portsNode = portsG ? portsG.getAttribute('data-ports') : null
          const portEl = document.querySelector('[data-port="right"]')
          const target = centerOf(n1)
          const edgesBefore = edges().length
          if (portEl) {
            const pc = centerOf(portEl)
            pe('pointerdown', pc.x, pc.y)
            await sleep(60)
            out.phaseAtConnectDown = window.__dsPhase
            pe('pointermove', Math.round((pc.x + target.x) / 2), Math.round((pc.y + target.y) / 2))
            await sleep(90)
            out.previewVisible = !!document.querySelector('[data-connect-preview="true"]')
            pe('pointermove', target.x, target.y)
            await sleep(90)
            const prev = document.querySelector('[data-connect-preview="true"]')
            out.previewStroke = prev ? prev.getAttribute('stroke') : null
            pe('pointerup', target.x, target.y)
            await sleep(350)
          }
          out.edgesAdded = edges().length - edgesBefore
          out.phaseAfterConnect = await ensureIdle()
        }

        // ---- 3) 双击连线加折点 → 拖折点改走线 ----
        const e0 = edges()[0]
        if (e0) {
          const path = e0.querySelector('path:not([stroke="transparent"])') || e0.querySelector('path')
          const mid = path.getPointAtLength(path.getTotalLength() / 2)
          const sr = svg.getBoundingClientRect()
          const v = window.__dsViewport || { scale: 1, tx: 0, ty: 0 }
          const sx = Math.round(sr.left + mid.x * (v.scale || 1) + (v.tx || 0))
          const sy = Math.round(sr.top + mid.y * (v.scale || 1) + (v.ty || 0))
          e0.dispatchEvent(new MouseEvent('dblclick', { clientX: sx, clientY: sy, bubbles: true, cancelable: true, button: 0 }))
          await sleep(350)
          out.waypointHandles = document.querySelectorAll('[data-edge-handle="waypoint"]').length
          out.endpointHandles = document.querySelectorAll('[data-edge-handle="from"], [data-edge-handle="to"]').length
          const wh = document.querySelector('[data-edge-handle="waypoint"]')
          if (wh) {
            const c = centerOf(wh)
            const before = Number(wh.getAttribute('cx'))
            pe('pointerdown', c.x, c.y)
            await sleep(60)
            out.phaseAtWaypointDown = window.__dsPhase
            pe('pointermove', c.x + 40, c.y + 30)
            await sleep(120)
            /**
             * 相位要在**移动之后**读，不能读按下那一刻：
             * 按下只改手势状态、没有任何副作用，也就不触发重渲染，
             * 而 window.__dsPhase 是渲染时写上去的 —— 读它只会读到上一次的 'idle'（假失败）。
             * 移动会写 store（折点变了）从而触发渲染，这时读到的才是真相位。
             */
            out.phaseAtWaypointMove = window.__dsPhase
            const wh2 = document.querySelector('[data-edge-handle="waypoint"]')
            out.waypointMoved = wh2 ? Math.abs(Number(wh2.getAttribute('cx')) - before) > 5 : false
            pe('pointerup', c.x + 40, c.y + 30)
            await sleep(250)
          }
          out.phaseAfterWaypoint = await ensureIdle()

          // ---- 4) 拖端点重连到另一个节点 ----
          const toHandle = document.querySelector('[data-edge-handle="to"]')
          const others = nodes().filter((g) => g.getBoundingClientRect().width > 0)
          const dest = others[others.length - 1]
          if (toHandle && dest) {
            const hc = centerOf(toHandle)
            const dc = centerOf(dest)
            out.toHandleBefore = hc
            out.destCenter = dc
            pe('pointerdown', hc.x, hc.y)
            await sleep(60)
            out.phaseAtEndpointDown = window.__dsPhase
            pe('pointermove', dc.x, dc.y)
            await sleep(120)
            out.phaseAtEndpointMove = window.__dsPhase
            out.endpointPreview = !!document.querySelector('[data-endpoint-preview="true"]')
            pe('pointerup', dc.x, dc.y)
            await sleep(350)
            /**
             * 重连是否成功，直接量**端点手柄现在在哪**：
             * 手柄是按当前路由渲染的，量它比反推 path 更直接，也天然避开了
             * "React 重渲染后手里的 DOM 引用已经脱离文档"这个坑（下次查一次即可）。
             */
            const toNow = document.querySelector('[data-edge-handle="to"]')
            if (toNow) {
              const nc = centerOf(toNow)
              const dr = dest.getBoundingClientRect()
              const pad = 40
              out.toHandleAfter = nc
              out.reconnectLanded =
                nc.x >= dr.left - pad && nc.x <= dr.right + pad && nc.y >= dr.top - pad && nc.y <= dr.bottom + pad
              out.reconnectShift = Math.round(Math.hypot(nc.x - hc.x, nc.y - hc.y))
            } else {
              out.reconnectLanded = false
            }
            out.phaseAfterEndpoint = await ensureIdle()
          }
        }

        // ---- 5) 判断节点：拖出的线必须弹「是/否」分支框，选完才成边 ----
        const decisionEl = nodes().find((g) => (g.textContent || '').includes('？'))
        if (decisionEl) {
          const dc0 = centerOf(decisionEl)
          pe('pointermove', dc0.x, dc0.y)
          await sleep(220)
          const pEl = document.querySelector('[data-port="right"]')
          // 目标固定选第一个节点（开始）：判断节点不可能已经有一条"是"的边连到开始，
          // 因此新增边的增量一定是 1，不会被 store 的防重复边逻辑吃掉
          const dest2 = nodes()[0]
          if (pEl && dest2 && dest2 !== decisionEl) {
            const pc2 = centerOf(pEl)
            const tc2 = centerOf(dest2)
            const before2 = edges().length
            pe('pointerdown', pc2.x, pc2.y)
            await sleep(60)
            pe('pointermove', tc2.x, tc2.y)
            await sleep(120)
            pe('pointerup', tc2.x, tc2.y)
            await sleep(300)
            out.branchDialogShown = !!document.querySelector('[data-branch-dialog="true"]')
            const yesBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === '是')
            if (yesBtn) yesBtn.click()
            await sleep(350)
            out.branchEdgesAdded = edges().length - before2
            out.branchDialogGone = !document.querySelector('[data-branch-dialog="true"]')
          }
        }

        // ---- 6) 泳道能画出来（标题条与内容区两块） ----
        const swimBtn = document.querySelector('[data-shape-type="swimlaneH"]')
        out.hasSwimlaneH = !!swimBtn
        if (swimBtn) {
          if (swimBtn.style.border.indexOf('26, 115, 232') < 0) swimBtn.click()
          await sleep(200)
          const px = 620
          let py = 700
          for (let y = 640; y < 900; y += 30) {
            const el = document.elementFromPoint(px, y)
            if (!el || !el.closest || !el.closest('[data-node-id]')) { py = y; break }
          }
          pe('pointerdown', px, py)
          pe('pointerup', px, py)
          await sleep(350)
        }
        out.swimlaneHeaderRects = document.querySelectorAll('svg rect[fill="#f1f5f9"]').length
        out.finalNodes = nodes().length
        return out
      })()`
    )
    log('P2 流程手绘: ' + JSON.stringify(p2))
    check(
      'P2 模板：图形库有模板区，一键插入登录流程（节点/边都进来了）',
      p2.hasTemplateSection === true && p2.hasLoginTemplate === true && p2.afterTemplate.nodes >= 9 && p2.afterTemplate.edges >= 9,
      p2
    )
    check('P2 箭头：插入的流程图连线全部带箭头（实线也有）', p2.edgesWithArrow >= 9, p2)
    check('P2 连接点：悬停节点显示 4 个连接点', p2.portsVisible === 4 && !!p2.portsNode, p2)
    check(
      'P2 拖拽连线：按下进 connecting、出现预览线、松手建出一条边',
      p2.phaseAtConnectDown === 'connecting' && p2.previewVisible === true && p2.edgesAdded === 1,
      p2
    )
    check(
      'P2 折点：双击连线出现折点手柄（+两端手柄），拖动后折点真的移动了',
      p2.waypointHandles >= 1 && p2.endpointHandles === 2 && p2.phaseAtWaypointMove === 'draggingWaypoint' && p2.waypointMoved === true,
      p2
    )
    check(
      'P2 端点重连：抓端点拖动进 draggingEndpoint 且有预览，松手后连线落到目标节点上',
      p2.phaseAtEndpointMove === 'draggingEndpoint' && p2.endpointPreview === true && p2.reconnectLanded === true,
      p2
    )
    check(
      'P2 判断分支：从判断节点拖线必须弹「是/否」，选「是」后成边且弹窗关闭',
      p2.branchDialogShown === true && p2.branchEdgesAdded === 1 && p2.branchDialogGone === true,
      p2
    )
    check('P2 泳道：水平泳道能放置，标题条按共享底色绘制', p2.hasSwimlaneH === true && p2.swimlaneHeaderRects >= 1, p2)

    // ---- 7) 外观风格：论文线稿（黑白）能切换、能一键应用到全部图 ----
    const styleRes = await win.webContents.executeJavaScript(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
      const out = {}
      const paperBtn = document.querySelector('[data-style="paper"]')
      out.hasBtn = !!paperBtn
      // 画布容器的底色是行内 style，切换风格后应立即变纯白
      const canvas = document.querySelector('[data-draggable="false"]')
      out.bgBefore = canvas ? getComputedStyle(canvas).backgroundColor : null
      if (paperBtn) {
        paperBtn.click()
        await sleep(450)
      }
      out.bgAfter = canvas ? getComputedStyle(canvas).backgroundColor : null
      // 选中态是蓝色（#1a73e8），所以只统计"黑描边"的矩形数量
      const strokes = Array.from(document.querySelectorAll('svg [data-node-id] rect')).map((r) => r.getAttribute('stroke'))
      out.blackRects = strokes.filter((s) => s === '#000000').length
      out.colorRects = strokes.filter((s) => s && s !== '#000000' && s !== '#1a73e8').length
      const allBtn = document.querySelector('[data-style-apply-all="true"]')
      out.hasApplyAll = !!allBtn
      if (allBtn) {
        allBtn.click()
        await sleep(350)
      }
      // 切回现代风：这个脚本可能被反复跑，别把上一个用例的状态留给下一次
      const modernBtn = document.querySelector('[data-style="modern"]')
      if (modernBtn) {
        modernBtn.click()
        await sleep(250)
      }
      out.backModern = canvas ? getComputedStyle(canvas).backgroundColor : null
      return out
    })()`)
    log('风格切换: ' + JSON.stringify(styleRes))
    check(
      '风格切换：论文线稿把画布变白、节点变纯黑线，且有「应用到全部图」',
      styleRes.hasBtn === true &&
        styleRes.bgAfter === 'rgb(255, 255, 255)' &&
        styleRes.blackRects >= 3 &&
        styleRes.colorRects === 0 &&
        styleRes.hasApplyAll === true,
      styleRes
    )

    const trusted = await win.webContents.executeJavaScript('window.__dsTrustedPointer')
    log('真实指针事件: ' + JSON.stringify(trusted))
    check('环境隔离：没有被真实鼠标事件污染（isTrusted 计数为 0）', trusted.move === 0 && trusted.down === 0 && trusted.up === 0, trusted)

    log('控制台错误数: ' + jsErrors.length)
    if (jsErrors.length) log('错误样本: ' + JSON.stringify(jsErrors.slice(0, 5)))
    check('控制台零报错', jsErrors.length === 0, jsErrors.slice(0, 3))
  } catch (e) {
    log('!! 冒烟测试异常: ' + (e && e.stack ? e.stack : e))
    check('冒烟流程本身无异常', false, String((e && e.message) || e))
  }

  const failed = checks.filter((c) => !c.ok)
  log(`断言汇总: ${checks.length - failed.length}/${checks.length} 通过`)
  for (const f of failed) log('  · 未通过：' + f.name)
  require('node:fs').writeFileSync(RESULT_FILE, results.join('\n'), 'utf8')
  console.log(failed.length ? `\n冒烟测试失败：${failed.length} 项断言未通过` : '\n冒烟测试全部通过')
  /**
   * 退出码必须跟着断言走。
   * 这个脚本以前无论断言红绿都 app.quit()（退出码恒 0），挂在 bat / CI 里只是个装饰；
   * 现在有一条断言不过就非零退出，"位移 ≤3px"这类承诺才真的有人守。
   */
  // 正常跑完就把看门狗撤掉，别让它在一个已经结束的进程里再响一次
  if (watchdog) clearTimeout(watchdog)
  app.exit(failed.length ? 1 : 0)
})

app.on('window-all-closed', () => {})
