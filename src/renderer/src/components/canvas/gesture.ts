import type { Pt } from '../../utils/geom'

/**
 * 画布交互状态机（P0 地基）。
 *
 * 改造前，手势状态散落在一堆 useRef 里，靠"哪个字段非空"隐式判断当前处于什么状态：
 *   dragState / panState / panCandidate / pendingRef / connecting / spaceRef …
 * 问题很明显：
 *  · 状态含义只能从代码推断，加一种手势要在多处插判断，容易漏（native drag 那个
 *    bug 就属于"手势被浏览器抢走"而状态机里没有这一路）；
 *  · 非法迁移无人拦截（比如"正在拖节点"时又进入"待平移"）；
 *  · 出问题很难排查——不知道当时到底处于哪个状态。
 *
 * 这里把状态与迁移收敛成显式定义：状态是有限枚举，迁移是纯函数，
 * Canvas 只负责"发生什么事件 → 派发什么事件"。好处是新增手势（框选、多选、
 * 智能连线）时只需在迁移表里加一条，不会把已有手势碰坏。
 */

/** 画布当前处于哪种手势 */
export type GesturePhase =
  | 'idle' // 空闲：没有手势进行中
  | 'pendingDrag' // 已按在节点上，还没超过拖动阈值（用于区分"单击选中"与"拖动"）
  | 'dragging' // 正在拖动节点
  | 'pendingPan' // 已按在空白处，还没超过阈值（用于区分"点空白取消选择"与"拖动画布"）
  | 'panning' // 正在平移画布

/** 触发手势的指针信息 */
export interface PointerInfo {
  clientX: number
  clientY: number
  button: number
  pointerId: number
}

export interface DragPayload {
  id: string
  /**
   * 按下瞬间的指针【屏幕】坐标。
   *
   * 位移全程在屏幕空间里算：`屏幕增量 ÷ 当前 scale = 世界增量`。
   * 之所以不直接记世界坐标，是因为世界坐标依赖"换算用的矩形/视口参数"，
   * 而手势进行中这些值可能变化（比如另一个节点正开着就地编辑器、失焦保存触发
   * 重渲染），一旦基准变了位移就会被放大 —— 实测拖 81px 结果移动了 274px。
   * 屏幕坐标是浏览器给的原始值，不受任何内部状态影响，作为基准最可靠。
   */
  startClientX: number
  startClientY: number
  /** 按下瞬间的节点世界坐标 */
  startNode: Pt
  /** 是否已经越过阈值并提交过历史 */
  committed: boolean
}

export interface PanPayload {
  startClientX: number
  startClientY: number
  startTx: number
  startTy: number
}

export interface GestureState {
  phase: GesturePhase
  /** 当前手势对应的指针 id；用于忽略其它指针的串扰 */
  pointerId: number | null
  drag: DragPayload | null
  pan: PanPayload | null
}

export const IDLE: GestureState = { phase: 'idle', pointerId: null, drag: null, pan: null }

/** 超过这个屏幕像素才算"拖动"，低于则视为单击 */
export const DRAG_THRESHOLD_PX = 0.5
/** 空白处超过这个像素才算"平移画布" */
export const PAN_THRESHOLD_PX = 4

export type GestureEvent =
  | {
      type: 'pointerDown'
      pointer: PointerInfo
      /** 命中的节点（null 表示按在空白处） */
      node: { id: string; x: number; y: number } | null
      /** 当前视口缩放：屏幕位移换算成世界位移时用 */
      scale: number
      /** 当前视口平移量（空白按压时需要记下来） */
      tx: number
      ty: number
      /** 是否处于"空格/中键平移"模式 */
      forcePan: boolean
    }
  | { type: 'pointerMove'; pointer: PointerInfo; scale: number }
  | { type: 'pointerUp'; pointer: PointerInfo }
  | { type: 'pointerCancel' }
  /** 窗口失焦 / 指针被系统抢走：必须回到 idle，否则会"卡在拖动中"再也点不动 */
  | { type: 'blur' }
  /** 进入连线模式会取消当前手势 */
  | { type: 'cancel' }

/** 迁移产生的副作用，由 Canvas 执行（状态机本身不碰 DOM / store） */
export interface GestureEffects {
  /** 需要选中某个节点 */
  select?: string[]
  /** 需要清空选择（点击空白） */
  clearSelection?: boolean
  /** 节点被拖到新位置 */
  moveNode?: { id: string; x: number; y: number }
  /** 视口平移 */
  panTo?: { tx: number; ty: number }
  /** 首次真正移动：写一条撤销历史 */
  commitHistory?: boolean
}

export interface GestureResult {
  state: GestureState
  effects: GestureEffects
}

/**
 * 状态迁移（纯函数）。
 *
 * 非法事件一律返回原状态、无副作用 —— 这样"拖动中又收到 pointerDown"
 * 这类串扰不会把状态搞乱。
 */
export function reduceGesture(state: GestureState, event: GestureEvent): GestureResult {
  const result = reduceInner(state, event)
  // 手势 trace：排查"拖不动"这类问题时要能看到每次事件把状态带到了哪里。
  // 只保留最近 80 条，且仅在全局 trace 缓冲区存在时才记录，零开销。
  const dbg = (globalThis as { __dsGestureTrace?: unknown[] }).__dsGestureTrace
  if (dbg) {
    const eff = result.effects
    dbg.push(
      `${event.type} ${state.phase}->${result.state.phase}` +
        (eff.moveNode ? ` move(${Math.round(eff.moveNode.x)},${Math.round(eff.moveNode.y)})` : '') +
        (eff.clearSelection ? ' clearSel' : '') +
        (eff.commitHistory ? ' commit' : '')
    )
    if (dbg.length > 80) dbg.shift()
  }
  return result
}

function reduceInner(state: GestureState, event: GestureEvent): GestureResult {
  switch (event.type) {
    case 'pointerDown': {
      // 已有手势在进行时忽略新的 pointerDown（多指/串扰）
      if (state.phase !== 'idle') return { state, effects: {} }
      const { pointer, node, scale, tx, ty, forcePan } = event
      void scale

      // 空格/中键：无论按在哪里都进入平移
      if (forcePan) {
        return {
          state: {
            phase: 'panning',
            pointerId: pointer.pointerId,
            drag: null,
            pan: {
              startClientX: pointer.clientX,
              startClientY: pointer.clientY,
              startTx: tx,
              startTy: ty
            }
          },
          effects: {}
        }
      }

      if (node) {
        return {
          state: {
            phase: 'pendingDrag',
            pointerId: pointer.pointerId,
            drag: {
              id: node.id,
              startClientX: pointer.clientX,
              startClientY: pointer.clientY,
              startNode: { x: node.x, y: node.y },
              committed: false
            },
            pan: null
          },
          // 按下即选中（保持旧手感：单击节点就选中它）
          effects: { select: [node.id] }
        }
      }

      return {
        state: {
          phase: 'pendingPan',
          pointerId: pointer.pointerId,
          drag: null,
          pan: {
            startClientX: pointer.clientX,
            startClientY: pointer.clientY,
            startTx: tx,
            startTy: ty
          }
        },
        effects: {}
      }
    }

    case 'pointerMove': {
      const { pointer, scale } = event
      if (state.pointerId !== null && pointer.pointerId !== state.pointerId) return { state, effects: {} }
      // scale 兜底，避免除零
      const k = scale > 0 ? scale : 1

      if (state.phase === 'pendingDrag' && state.drag) {
        const dScreen = Math.hypot(
          pointer.clientX - state.drag.startClientX,
          pointer.clientY - state.drag.startClientY
        )
        if (dScreen < DRAG_THRESHOLD_PX) return { state, effects: {} }
        // 越过阈值：这一刻才写历史，单纯点击不污染撤销栈
        const dx = (pointer.clientX - state.drag.startClientX) / k
        const dy = (pointer.clientY - state.drag.startClientY) / k
        return {
          state: { ...state, phase: 'dragging', drag: { ...state.drag, committed: true } },
          effects: {
            commitHistory: true,
            moveNode: {
              id: state.drag.id,
              x: state.drag.startNode.x + dx,
              y: state.drag.startNode.y + dy
            }
          }
        }
      }

      if (state.phase === 'dragging' && state.drag) {
        const dx = (pointer.clientX - state.drag.startClientX) / k
        const dy = (pointer.clientY - state.drag.startClientY) / k
        return {
          state,
          effects: {
            moveNode: { id: state.drag.id, x: state.drag.startNode.x + dx, y: state.drag.startNode.y + dy }
          }
        }
      }

      if (state.phase === 'pendingPan' && state.pan) {
        const dx = pointer.clientX - state.pan.startClientX
        const dy = pointer.clientY - state.pan.startClientY
        if (Math.hypot(dx, dy) <= PAN_THRESHOLD_PX) return { state, effects: {} }
        return {
          state: { ...state, phase: 'panning' },
          effects: { panTo: { tx: state.pan.startTx + dx, ty: state.pan.startTy + dy } }
        }
      }

      if (state.phase === 'panning' && state.pan) {
        return {
          state,
          effects: {
            panTo: {
              tx: state.pan.startTx + (pointer.clientX - state.pan.startClientX),
              ty: state.pan.startTy + (pointer.clientY - state.pan.startClientY)
            }
          }
        }
      }
      return { state, effects: {} }
    }

    case 'pointerUp': {
      if (state.pointerId !== null && event.pointer.pointerId !== state.pointerId) return { state, effects: {} }
      const effects: GestureEffects = {}
      // 按下空白但没有拖动 → 视为"点击空白"，取消选择
      if (state.phase === 'pendingPan') effects.clearSelection = true
      return { state: IDLE, effects }
    }

    case 'pointerCancel':
    case 'blur':
    case 'cancel':
      // 回滚到空闲。不在这里撤销位移：拖动过程中的中间态已经写进 store，
      // 由用户 Ctrl+Z 处理，此前置的 commitHistory 保证了这一步可撤销。
      return { state: IDLE, effects: {} }

    default:
      return { state, effects: {} }
  }
}

/** 当前是否处于"抑制 hover/rAF 调度"的状态（没有手势时不排帧） */
export function isGestureActive(state: GestureState): boolean {
  return state.phase !== 'idle'
}
