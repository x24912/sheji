#!/usr/bin/env node
/**
 * Agent 反馈循环（给 AI 助手用的“眼睛”）
 *
 * 作用：监听 src/ tests/ 等文件的改动，自动执行
 *   1) npm run typecheck:web   （渲染进程类型检查）
 *   2) npm run typecheck:node  （主进程 + 测试类型检查）
 *   3) npm test                （vitest 单元测试）
 *   4) npm run build           （可选：加 --build 参数时执行）
 * 并把结果写入：
 *   agent-loop/summary.json   每次运行的结论（小文件，便于快速读取）
 *   agent-loop/last-run.log   完整输出（含每个步骤的原始日志）
 *
 * 用法：
 *   node agent_loop.mjs           只监听 + 类型检查 + 测试
 *   node agent_loop.mjs --build   额外执行 electron-vite build
 *   node agent_loop.mjs --once    只跑一次就退出（不监听）
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, watch, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const args = new Set(process.argv.slice(2))
const withBuild = args.has('--build')
const once = args.has('--once')
const outDir = join(root, 'agent-loop')
mkdirSync(outDir, { recursive: true })

const steps = [
  { name: 'typecheck:web', cmd: ['npm', 'run', 'typecheck:web'] },
  { name: 'typecheck:node', cmd: ['npm', 'run', 'typecheck:node'] },
  { name: 'tests', cmd: ['npm', 'test'] }
]
if (withBuild) steps.push({ name: 'build', cmd: ['npm', 'run', 'build'] })

const DEBOUNCE_MS = 2500
const IGNORE = /(node_modules|\\dist\\|\/dist\/|\\out\\|\/out\/|agent-loop|\.git|\.vite)/

const stamp = (): string => new Date().toLocaleString('zh-CN', { hour12: false })

function exec(cmd) {
  const started = Date.now()
  const res = spawnSync(cmd[0], cmd.slice(1), {
    cwd: root,
    shell: true,
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
    env: { ...process.env, CI: '1', FORCE_COLOR: '0', NO_COLOR: '1' }
  })
  return { code: res.status ?? -1, ms: Date.now() - started, out: `${res.stdout ?? ''}${res.stderr ?? ''}` }
}

/** 从输出中挑出关键行，让 summary.json 保持精简可读 */
function keyLines(text) {
  const picked = []
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.replace(/\u001b\[[0-9;]*m/g, '').trim()
    if (!l) continue
    if (/error TS\d+/.test(l)) picked.push(l)
    else if (/^\s*[×✗]\s/.test(l)) picked.push(l)
    else if (/Test Files\s+\d+\s+failed|Tests\s+\d+\s+failed/.test(l)) picked.push(l)
    else if (/^\s*AssertionError|^\s*Expected|^\s*Received/.test(l)) picked.push(l)
    else if (/Cannot find module|SyntaxError|Unexpected token/.test(l)) picked.push(l)
  }
  return [...new Set(picked)].slice(0, 60)
}

function runOnce(reason) {
  const time = new Date().toISOString()
  const results = []
  const chunks = [`=== run at ${stamp()} (trigger: ${reason}) ===`]

  for (const step of steps) {
    process.stdout.write(`[agent-loop] ${step.name} ... `)
    const r = exec(step.cmd)
    const ok = r.code === 0
    process.stdout.write(`${ok ? 'OK' : `FAILED (exit ${r.code})`}  ${(r.ms / 1000).toFixed(1)}s\n`)
    results.push({ name: step.name, ok, exitCode: r.code, ms: r.ms, key: keyLines(r.out) })
    chunks.push(`\n----- ${step.name}: exit=${r.code} (${(r.ms / 1000).toFixed(1)}s) -----\n${r.out.trim() || '(no output)'}`)
  }

  const ok = results.every((r) => r.ok)
  const summary = {
    time,
    trigger: reason,
    allGreen: ok,
    steps: results.map((r) => ({ name: r.name, ok: r.ok, exitCode: r.exitCode, seconds: +(r.ms / 1000).toFixed(1), key: r.key }))
  }
  writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8')
  writeFileSync(join(outDir, 'last-run.log'), `${chunks.join('\n')}\n`, 'utf8')
  process.stdout.write(`[agent-loop] => ${ok ? 'ALL GREEN' : 'FAILURES'}   (agent-loop/summary.json)\n\n`)
  return ok
}

if (once) {
  const ok = runOnce('--once')
  process.exit(ok ? 0 : 1)
}

writeFileSync(
  join(outDir, 'README.txt'),
  '本目录由 agent_loop.mjs 自动生成：\n' +
    '  summary.json  —— 每次运行的结论（哪个步骤失败 + 关键报错行）\n' +
    '  last-run.log  —— 完整控制台输出\n' +
    '可以随时删除整个 agent-loop 目录。\n',
  'utf8'
)

console.log('')
console.log('============================================================')
console.log('  Diagram Studio —— AI 反馈循环已启动')
console.log('  保存代码后会自动运行：类型检查 + 单元测试')
console.log('  结果写到： agent-loop\\summary.json / last-run.log')
console.log('  保持本窗口开着即可；按 Ctrl+C 退出')
console.log('============================================================')
console.log('')

let running = false
let pendingReason = null
let timer = null

function kick(reason) {
  if (running) {
    pendingReason = reason
    return
  }
  running = true
  try {
    runOnce(reason)
  } catch (e) {
    console.error('[agent-loop] 运行异常：', e)
  } finally {
    running = false
    if (pendingReason) {
      const next = pendingReason
      pendingReason = null
      kick(next)
    }
  }
}

function schedule(file) {
  const target = String(file ?? '')
  if (IGNORE.test(target)) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    kick(target || 'file change')
  }, DEBOUNCE_MS)
}

const targets = ['src', 'tests', 'package.json', 'tsconfig.web.json', 'tsconfig.node.json', 'electron.vite.config.ts']
let watched = 0
for (const t of targets) {
  try {
    watch(join(root, t), { recursive: true }, (_event, file) => schedule(file))
    watched++
  } catch {
    /* 文件/目录不存在时跳过 */
  }
}
console.log(`[agent-loop] 正在监听 ${watched} 个目标，命中改动后 ${DEBOUNCE_MS}ms 内触发检查。\n`)

kick('startup')

process.on('SIGINT', () => {
  console.log('\n[agent-loop] 已退出。')
  process.exit(0)
})
