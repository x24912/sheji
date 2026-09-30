import { describe, expect, it } from 'vitest'
import {
  IDLE,
  MARQUEE_THRESHOLD_PX,
  marqueeBoxOf,
  reduceGesture,
  snapMembers,
  type DragMember,
  type GestureEvent,
  type GestureState,
  type SnapCandidate
} from '../src/renderer/src/components/canvas/gesture'

/**
 * P1 交互状态机回归测试。
 *
 * 这个文件覆盖三件这轮新增、也最容易出错的事：
 *  1. **多选整组拖动**：整组共享同一个增量，且增量从"按下那一刻"算起
 *     （逐帧累加会让节点越拖越快，这是拖拽类 bug 的经典形态）；
 *  2. **框选**：空白拖动不再直接平移，而是 pendingMarquee → marquee，
 *     点一下松手仍然只是"取消选择"；
 *  3. **吸附**：参考线与网格都不该打乱整组内部的相对位置。
 *
 * 状态机是纯函数，所以这些都能直接断言，不必起 Electron 窗口。
 */

const ptr = (clientX: number, clientY: number, pointerId = 1): { clientX: number; clientY: number; button: number; pointerId: number } => ({
  clientX,
  clientY,
  button: 0,
  pointerId
})

/** 跑一串事件，返回最终状态 */
function run(state: GestureState, events: GestureEvent[]): GestureState {
  let cur = state
  for (const e of events) cur = reduceGesture(cur, e).state
  return cur
}

const down = (over: Partial<Extract<GestureEvent, { type: 'pointerDown' }>> = {}): GestureEvent => ({
  type: 'pointerDown',
  pointer: ptr(100, 100),
  node: null,
  scale: 1,
  tx: 0,
  ty: 0,
  world: { x: 100, y: 100 },
  forcePan: false,
  ...over
})

const move = (clientX: number, clientY: number, over: Partial<Extract<GestureEvent, { type: 'pointerMove' }>> = {}): GestureEvent => ({
  type: 'pointerMove',
  pointer: ptr(clientX, clientY),
  scale: 1,
  world: { x: clientX, y: clientY },
  ...over
})

const up = (clientX = 100, clientY = 100): GestureEvent => ({ type: 'pointerUp', pointer: ptr(clientX, clientY) })

describe('空白拖动：P1 默认是框选', () => {
  it('按下空白进入 pendingMarquee（不是 pendingPan）', () => {
    const { state } = reduceGesture(IDLE, down())
    expect(state.phase).toBe('pendingMarquee')
  })

  it('打开兼容开关后回到旧行为：pendingPan', () => {
    const { state } = reduceGesture(IDLE, down({ blankDragPan: true }))
    expect(state.phase).toBe('pendingPan')
  })

  it('空格 / 中键无论按在哪都是平移', () => {
    const { state } = reduceGesture(IDLE, down({ forcePan: true, node: { id: 'a', x: 0, y: 0 } }))
    expect(state.phase).toBe('panning')
  })

  it('超过阈值后进入 marquee，并给出标准化后的选择框', () => {
    // 从 (100,100) 往左上拖到 (40,60)：框应该是 x=40,y=60,w=60,h=40
    const r1 = reduceGesture(IDLE, down())
    const r2 = reduceGesture(r1.state, move(40, 60))
    expect(r2.state.phase).toBe('marquee')
    expect(r2.effects.marqueeBox).toEqual({ x: 40, y: 60, w: 60, h: 40 })
  })

  it('没超过阈值就松手 → 视为点空白，清空选择', () => {
    const r1 = reduceGesture(IDLE, down())
    const r2 = reduceGesture(r1.state, move(100, 101))
    expect(r2.state.phase).toBe('pendingMarquee')
    const r3 = reduceGesture(r2.state, up())
    expect(r3.effects.clearSelection).toBe(true)
    expect(r3.state.phase).toBe('idle')
  })

  it('框选松手时清掉选择框（null 表示"该把浮层去掉"）', () => {
    let s = reduceGesture(IDLE, down()).state
    s = reduceGesture(s, move(300, 300)).state
    expect(s.phase).toBe('marquee')
    const end = reduceGesture(s, up(300, 300))
    expect(end.effects.marqueeBox).toBeNull()
    expect(end.state).toBe(IDLE)
  })

  it('加选（Shift/Ctrl）时把原有选择集记进框选载荷', () => {
    const { state } = reduceGesture(IDLE, down({ additive: true, selectedBefore: ['a', 'b'] }))
    expect(state.marquee?.additive).toBe(true)
    expect(state.marquee?.base).toEqual(['a', 'b'])
  })

  it('marqueeBoxOf 支持任意拖动方向', () => {
    expect(marqueeBoxOf({ x: 10, y: 10 }, { x: 4, y: 2 })).toEqual({ x: 4, y: 2, w: 6, h: 8 })
    expect(marqueeBoxOf({ x: 4, y: 2 }, { x: 10, y: 10 })).toEqual({ x: 4, y: 2, w: 6, h: 8 })
  })

  it('阈值常量是 3px（比平移的 4px 灵敏，框选是高频操作）', () => {
    expect(MARQUEE_THRESHOLD_PX).toBe(3)
  })
})

describe('单节点拖拽', () => {
  const members: DragMember[] = [{ id: 'a', startX: 100, startY: 100 }]

  it('按下节点进入 pendingDrag 并选中它', () => {
    const { state, effects } = reduceGesture(IDLE, down({ node: { id: 'a', x: 100, y: 100 }, dragMembers: members }))
    expect(state.phase).toBe('pendingDrag')
    expect(effects.select).toEqual(['a'])
  })

  it('超过阈值进入 dragging，位移 = 屏幕增量 ÷ 缩放，只在首帧写历史', () => {
    let s = reduceGesture(IDLE, down({ node: { id: 'a', x: 100, y: 100 }, dragMembers: members })).state
    const first = reduceGesture(s, move(140, 130, { scale: 2 }))
    expect(first.state.phase).toBe('dragging')
    expect(first.effects.commitHistory).toBe(true)
    // 屏幕 +40/+30，scale=2 → 世界 +20/+15
    expect(first.effects.moveMany).toEqual([{ id: 'a', x: 120, y: 115 }])
    // 单选时也给出 moveNode（旧调用点兼容）
    expect(first.effects.moveNode).toEqual({ id: 'a', x: 120, y: 115 })

    const second = reduceGesture(first.state, move(180, 160, { scale: 2 }))
    expect(second.effects.commitHistory).toBe(false)
    // 增量从"按下那一刻"算起，不是逐帧累加
    expect(second.effects.moveMany).toEqual([{ id: 'a', x: 140, y: 130 }])
  })

  it('按下已选中的节点不会把选区缩成单选（否则整组拖动无从发生）', () => {
    const { effects } = reduceGesture(
      IDLE,
      down({ node: { id: 'a', x: 0, y: 0 }, selectedBefore: ['a', 'b', 'c'], dragMembers: members })
    )
    expect(effects.select).toBeUndefined()
  })

  it('单选状态下再按同一个节点：发出的 select 是幂等的（选区仍是它一个）', () => {
    // 这条副作用在 store 里是空操作（本来就选中它），代价为零；
    // 这样代码里不必为"单选拖动"写边界特判，少一处容易漏的分支。
    const { effects } = reduceGesture(IDLE, down({ node: { id: 'a', x: 0, y: 0 }, selectedBefore: ['a'] }))
    expect(effects.select).toEqual(['a'])
  })

  it('多选状态下按成员节点，即使没传 dragMembers 也保留整个选区（一条副作用都不发）', () => {
    const { effects } = reduceGesture(IDLE, down({ node: { id: 'a', x: 0, y: 0 }, selectedBefore: ['a', 'b'] }))
    expect(effects).toEqual({})
  })

  it('按下不在选区里的节点会改成只选它', () => {
    const { effects } = reduceGesture(
      IDLE,
      down({ node: { id: 'z', x: 0, y: 0 }, selectedBefore: ['a', 'b', 'c'] })
    )
    expect(effects.select).toEqual(['z'])
  })

  it('固定布局 / 锁定：只选中，不进拖动', () => {
    const { state, effects } = reduceGesture(IDLE, down({ node: { id: 'a', x: 0, y: 0 }, dragDisabled: true }))
    expect(state.phase).toBe('idle')
    expect(effects.select).toEqual(['a'])
  })
})

describe('多选整组拖动', () => {
  const members: DragMember[] = [
    { id: 'a', startX: 0, startY: 0 },
    { id: 'b', startX: 200, startY: 100 },
    { id: 'c', startX: 400, startY: 300 }
  ]

  it('整组共享同一个增量，相对位置完全不变', () => {
    let s = reduceGesture(IDLE, down({ node: { id: 'a', x: 0, y: 0 }, dragMembers: members })).state
    const r = reduceGesture(s, move(150, 120))
    expect(r.effects.moveMany).toEqual([
      { id: 'a', x: 50, y: 20 },
      { id: 'b', x: 250, y: 120 },
      { id: 'c', x: 450, y: 320 }
    ])
    // 相对位置（这里用各节点间距代表）没有被打乱
    const ms = r.effects.moveMany!
    expect(ms[1].x - ms[0].x).toBe(200)
    expect(ms[2].y - ms[1].y).toBe(200)
  })

  it('多选时不给出 moveNode（避免调用方误当成单选处理）', () => {
    let s = reduceGesture(IDLE, down({ node: { id: 'a', x: 0, y: 0 }, dragMembers: members })).state
    const r = reduceGesture(s, move(150, 120))
    expect(r.effects.moveNode).toBeUndefined()
  })

  it('Alt 复制拖动：松手时给出应落库的副本位置', () => {
    let s = reduceGesture(IDLE, down({ node: { id: 'a', x: 0, y: 0 }, dragMembers: members, altKey: true })).state
    s = reduceGesture(s, move(150, 120)).state
    const end = reduceGesture(s, up(150, 120))
    expect(end.effects.dropCopies).toHaveLength(3)
    expect(end.effects.dropCopies![0]).toEqual({ id: 'a', startX: 0, startY: 0, dx: 50, dy: 20 })
  })

  it('没移动过的 Alt 拖动不产生副本（只是点了一下）', () => {
    let s = reduceGesture(IDLE, down({ node: { id: 'a', x: 0, y: 0 }, dragMembers: members, altKey: true })).state
    const end = reduceGesture(s, up())
    expect(end.effects.dropCopies).toBeUndefined()
  })
})

describe('snapMembers：吸附不能打乱整组相对位置', () => {
  const members: DragMember[] = [
    { id: 'a', startX: 0, startY: 0 },
    { id: 'b', startX: 200, startY: 0 }
  ]
  const candidates: SnapCandidate[] = [
    { id: 'a', x: 0, y: 0, w: 100, h: 50 },
    { id: 'b', x: 200, y: 0, w: 100, h: 50 },
    { id: 'other', x: 503, y: 0, w: 100, h: 50 }
  ]

  it('不吸附时原样返回裸增量', () => {
    const r = snapMembers(members, 10, 10, candidates, 1, 24, false, false)
    expect(r.dx).toBe(10)
    expect(r.dy).toBe(10)
    expect(r.guides).toEqual([])
  })

  it('网格吸附把整组联合包围盒的左边缘对齐到网格线，且成员间距不变', () => {
    // 联合包围盒左边缘 = 0 + dx = 12；gridSize=10 → 最近的网格线是 10 与 20，
    // 12 距 10 更近 → 吸到 10，因此增量由 12 修正为 8（左边缘从 12 挪到 10 只差 2）。
    const r = snapMembers(members, 12, 12, candidates, 1, 10, true, false)
    expect(r.dx).toBe(8)
    expect(r.dy).toBe(8)
    // 吸附后成员间距（200）与原始一致 —— 整组是刚体，内部相对位置不变
    const ax = members[0].startX + r.dx
    const bx = members[1].startX + r.dx
    expect(bx - ax).toBe(200)
  })

  it('网格吸附在已对齐位置上是稳定不动点（反复调用不会持续漂移）', () => {
    // 先把左边缘吸到网格线上（20），此时再以"已经对齐的增量"调用一次，
    // 结果必须原样返回 —— 否则每次 pointermove 都再叠一次修正，节点会一直漂。
    const aligned = snapMembers(members, 20, 20, candidates, 1, 10, true, false)
    expect(aligned.dx).toBe(20)
    const again = snapMembers(members, aligned.dx, aligned.dy, candidates, 1, 10, true, false)
    expect(again.dx).toBe(aligned.dx)
    expect(again.dy).toBe(aligned.dy)
  })

  it('参考线吸附优先于网格（网格会把刚对上的位置又拉走）', () => {
    // 拖到 x=503 附近：other 的左边缘 503 应被吸住，网格则不参与
    const r = snapMembers(members, 501, 0, candidates, 1, 24, true, true)
    expect(r.dx).toBe(503)
    expect(r.guides.length).toBeGreaterThan(0)
  })

  it('拖动成员自己不出现在参考里（否则会吸附到自己而抖动）', () => {
    // 只有成员 a/b 自己，没有任何"其他"节点 → 不该产生参考线
    const only: SnapCandidate[] = [
      { id: 'a', x: 0, y: 0, w: 100, h: 50 },
      { id: 'b', x: 200, y: 0, w: 100, h: 50 }
    ]
    const r = snapMembers(members, 17, 0, only, 1, 24, false, true)
    expect(r.guides).toEqual([])
    expect(r.dx).toBe(17)
  })

  it('吸附阈值随缩放换算：放大后仍然只吸 6 个屏幕像素', () => {
    // scale=4 → 世界阈值 1.5。位移 1（世界）时联合左边缘 1，距 other 左边缘 503 太远；
    // 这里用贴近的距离验证：让 other 与联合包围盒相差 1（世界），scale=4 时应当吸住
    const cands: SnapCandidate[] = [
      { id: 'a', x: 0, y: 0, w: 100, h: 50 },
      { id: 'b', x: 200, y: 0, w: 100, h: 50 },
      { id: 'o', x: 601, y: 0, w: 100, h: 50 }
    ]
    const r = snapMembers(members, 600, 0, cands, 4, 24, false, true)
    expect(r.dx).toBe(601)
  })
})

describe('非法事件不破坏状态', () => {
  it('拖拽中再来一个 pointerDown 被忽略', () => {
    let s = reduceGesture(IDLE, down({ node: { id: 'a', x: 0, y: 0 }, dragMembers: [{ id: 'a', startX: 0, startY: 0 }] })).state
    s = reduceGesture(s, move(60, 60)).state
    const again = reduceGesture(s, down({ node: { id: 'b', x: 0, y: 0 } }))
    expect(again.state).toBe(s)
    expect(again.effects).toEqual({})
  })

  it('其它指针的事件被忽略（多指串扰）', () => {
    let s = reduceGesture(IDLE, down({ node: { id: 'a', x: 0, y: 0 }, dragMembers: [{ id: 'a', startX: 0, startY: 0 }] })).state
    const ev = move(60, 60)
    ;(ev as { pointer: { pointerId: number } }).pointer.pointerId = 99
    const r = reduceGesture(s, ev)
    expect(r.state).toBe(s)
    expect(r.effects).toEqual({})
  })

  it('blur / cancel 一律回到 idle（否则会"卡在拖动中"再也点不动）', () => {
    let s = reduceGesture(IDLE, down({ node: { id: 'a', x: 0, y: 0 }, dragMembers: [{ id: 'a', startX: 0, startY: 0 }] })).state
    s = reduceGesture(s, move(60, 60)).state
    expect(reduceGesture(s, { type: 'blur' }).state).toBe(IDLE)
    expect(reduceGesture(s, { type: 'cancel' }).state).toBe(IDLE)
    expect(reduceGesture(s, { type: 'pointerCancel' }).state).toBe(IDLE)
  })

  it('右键不在状态机里拖动，只给出右键菜单位置', () => {
    const r = reduceGesture(IDLE, { ...down({ pointer: { ...ptr(70, 80), button: 2 } }) } as GestureEvent)
    expect(r.state).toBe(IDLE)
    expect(r.effects.contextMenu).toEqual({ x: 70, y: 80 })
  })
})

describe('run helper 自检', () => {
  it('连续事件后落回 idle', () => {
    expect(run(IDLE, [down(), move(200, 200), up(200, 200)])).toBe(IDLE)
  })
})
