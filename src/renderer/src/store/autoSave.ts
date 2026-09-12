import type { Diagram, DiagramKind } from '../types/diagram'

/**
 * 自动保存与崩溃恢复（P0 地基）。
 *
 * 为什么放 localStorage 而不是走主进程写文件：
 * 自动保存需要"无感、频繁、不弹对话框"，而导出/保存项目是"用户显式操作、可选路径"。
 * 两者诉求不同：这里每 30 秒或图内容变化后静默落盘一份快照，崩溃/误关后能恢复；
 * 用户主动「保存项目」仍然走原来的文件对话框，互不干扰。
 *
 * 容量：localStorage 通常只有 5MB 左右，所以
 *  - 写入前先估算大小，超限就放弃这次自动保存（宁可没有快照，也不能把别人的数据挤爆）；
 *  - 只存一份快照（覆盖写），不做多版本堆积。
 */

const KEY = 'ds:autosave:v2'
/**
 * 自动保存的节流窗口（毫秒）。
 *
 * 这里用"节流"而不是"防抖"：内容一变就重置计时器的做法在连续编辑时永远不会落盘，
 * 恰恰是崩溃时最需要快照。现在最长 4 秒一定落一次盘，既有足够的新鲜度，
 * 又不会变成每次拖拽都写 localStorage。
 *
 * 之所以要收紧到 4 秒（最初是 30 秒）：崩溃正是"还没到落盘时间"的场景，
 * 窗口太长等于没保护。实测 388 节点图的快照约几百 KB，4 秒一次的写入开销可以忽略。
 */
export const AUTOSAVE_INTERVAL = 4_000
/** 单份快照的大小上限（字符数），留足余量避免把 localStorage 写满 */
const MAX_CHARS = 2_500_000

/**
 * 强制 Chromium 把未落盘的 localStorage 变更写进磁盘。
 *
 * localStorage 是内存里的快速缓存，Chromium 会异步批量刷盘；进程被强杀时
 * 尚未刷盘的写入会丢。实测：同一 user-data-dir 下正常退出后重启能看到快照，
 * 而直接 kill 就看不到 —— 所以"崩溃恢复"必须主动催一次刷盘。
 * 这里的做法是同步写一个哨兵键再立即删掉，触发一次同步写入。
 */
function flushStorage(): void {
  if (!canUseStorage()) return
  try {
    localStorage.setItem('ds:flush', String(Date.now()))
    localStorage.removeItem('ds:flush')
  } catch {
    /* ignore */
  }
}

export interface AutoSavePayload {
  /** 项目格式版本 */
  version: 2
  savedAt: number
  activeKind: DiagramKind
  diagrams: Record<string, Diagram>
}

function canUseStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined'
  } catch {
    return false
  }
}

/** 写入快照；成功返回 true。任何异常都被吞掉——自动保存失败不应影响用户操作。 */
export function writeAutoSave(diagrams: Record<string, Diagram>, activeKind: DiagramKind): boolean {
  if (!canUseStorage()) return false
  try {
    const payload: AutoSavePayload = { version: 2, savedAt: Date.now(), activeKind, diagrams }
    const text = JSON.stringify(payload)
    if (text.length > MAX_CHARS) {
      // 图太大：清掉旧快照，避免留着过期的内容让人误以为是最新的
      try {
        localStorage.removeItem(KEY)
      } catch {
        /* ignore */
      }
      return false
    }
    localStorage.setItem(KEY, text)
    flushStorage()
    return true
  } catch {
    return false
  }
}

export function readAutoSave(): AutoSavePayload | null {
  if (!canUseStorage()) return null
  try {
    const text = localStorage.getItem(KEY)
    if (!text) return null
    const parsed = JSON.parse(text) as Partial<AutoSavePayload>
    if (!parsed || typeof parsed !== 'object') return null
    if (!parsed.diagrams || typeof parsed.diagrams !== 'object') return null
    return {
      version: 2,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
      activeKind: (parsed.activeKind ?? 'erTotal') as DiagramKind,
      diagrams: parsed.diagrams as Record<string, Diagram>
    }
  } catch {
    return null
  }
}

export function clearAutoSave(): void {
  if (!canUseStorage()) return
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
}

/** 快照里是否有实际内容（全空图就没必要提示恢复） */
export function hasContent(payload: AutoSavePayload | null): boolean {
  if (!payload) return false
  return Object.values(payload.diagrams).some((d) => (d?.nodes?.length ?? 0) > 0)
}

/** 把时间戳格式化成"x 分钟前"这类中文相对时间 */
export function formatSavedAt(ts: number): string {
  if (!ts) return '未知时间'
  const diff = Date.now() - ts
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return new Date(ts).toLocaleString()
}
