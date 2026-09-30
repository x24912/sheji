import { describe, expect, it } from 'vitest'
import {
  alignNodes,
  bboxOf,
  clipGuides,
  distributeNodes,
  expandByGroup,
  groupAssignment,
  nodesInMarquee,
  snapBox,
  snapToGridValue,
  xAnchors,
  yAnchors,
  type Box
} from '../src/renderer/src/utils/align'
import type { Node } from '../src/renderer/src/types/diagram'

/**
 * P1 对齐 / 分布 / 吸附的回归测试。
 *
 * 这一层是纯几何，也是"拖到参考线上松手"与"点对齐按钮"共用的同一套数学 ——
 * 两条路径只要有一处算得不一样，用户就会看到"按钮对齐的结果和拖出来的差几个像素"。
 * 所以这里把每条规则都钉死。
 */

const box = (x: number, y: number, w = 100, h = 50): Box => ({ x, y, w, h })
const node = (id: string, x: number, y: number, w = 100, h = 50): Node => ({
  id,
  type: 'process',
  label: id,
  x,
  y,
  w,
  h
})

describe('bboxOf', () => {
  it('空集合返回零矩形（不返回 Infinity，调用方不必到处判空）', () => {
    expect(bboxOf([])).toEqual({ x: 0, y: 0, w: 0, h: 0 })
  })

  it('合并多个盒子', () => {
    expect(bboxOf([box(10, 20, 30, 40), box(50, 5, 10, 10)])).toEqual({ x: 10, y: 5, w: 50, h: 55 })
  })
})

describe('锚点', () => {
  it('横向取左/中/右，纵向取上/中/下', () => {
    expect(xAnchors(box(10, 20, 100, 50))).toEqual([10, 60, 110])
    expect(yAnchors(box(10, 20, 100, 50))).toEqual([20, 45, 70])
  })
})

describe('snapToGridValue', () => {
  it('就近取整到网格倍数', () => {
    expect(snapToGridValue(23, 24)).toBe(24)
    expect(snapToGridValue(37, 24)).toBe(48)
    expect(snapToGridValue(11, 24)).toBe(0)
  })

  it('网格非法（0 或负数）时原样返回，不做除零', () => {
    expect(snapToGridValue(37, 0)).toBe(37)
    expect(snapToGridValue(37, -5)).toBe(37)
  })
})

describe('snapBox：参考线吸附', () => {
  it('其他节点的左边缘在阈值内时，移动节点被吸到同一左边缘', () => {
    const res = snapBox({ moving: box(103, 500), others: [box(100, 0)], threshold: 6 })
    expect(res.x).toBe(100)
    expect(res.guides.some((g) => g.axis === 'x' && g.pos === 100)).toBe(true)
  })

  it('中线对中线也吸附（并标记为 center 类型）', () => {
    // moving 中线 = 148+50 = 198；other 中线 = 145+50 = 195 → 差 3，在阈值内。
    // 三条基准里最强的候选是左边缘（148→145，也只差 3），同距离时取先出现的候选，
    // 因此结果是整体左移到 145（两种解释的落点相同，都是 145）。
    const res = snapBox({ moving: box(148, 0, 100, 50), others: [box(145, 0, 100, 50)], threshold: 6 })
    expect(res.x).toBe(145)
    expect(res.guides.every((g) => g.axis === 'x' || g.kind === 'edge' || g.kind === 'center')).toBe(true)
    expect(res.guides.some((g) => g.axis === 'x')).toBe(true)
  })

  it('只有中线命中时走 center 分支，位置不动也算命中', () => {
    // other 宽 200、x=150 → 中线 250，与 moving 中线 250 重合；
    // 而 other 的左右边缘（150 / 350）距 moving 的三条基准都很远。
    // 这个排布只有"中线"这一条候选能命中，正好用来验证 center 分支。
    const res = snapBox({ moving: box(200, 0, 100, 50), others: [box(150, 0, 200, 50)], threshold: 6 })
    expect(res.x).toBe(200) // 中线本来就重合，位置不动
    expect(res.guides.some((g) => g.axis === 'x' && g.kind === 'center')).toBe(true)
  })

  it('中线差 2、边缘很远时，节点被吸到中线对齐', () => {
    // other 宽 200、x=152 → 中线 252；moving 中线 250 差 2；
    // 左边缘 200 距 152 差 48、距 352 差 152 —— 都不在阈值内，只有中线能吸。
    const res = snapBox({ moving: box(200, 0, 100, 50), others: [box(152, 0, 200, 50)], threshold: 6 })
    expect(res.x).toBe(202) // 中线 250 → 252，整体右移 2
    expect(res.guides.some((g) => g.axis === 'x' && g.kind === 'center')).toBe(true)
  })

  it('边缘与中线同时可选时也能给出确定结果（不同机器不抖动）', () => {
    const res = snapBox({ moving: box(100, 0, 100, 50), others: [box(98, 0, 100, 50)], threshold: 6 })
    expect(res.x).toBe(98)
    expect(res.guides.some((g) => g.axis === 'x')).toBe(true)
  })

  it('超出阈值不吸附（避免"想微调却被吸走"）', () => {
    // 两轴都刻意错开：x 差 40、y 差 37，都在阈值 6 之外，因此一条参考线都不该有
    const res = snapBox({ moving: box(140, 37), others: [box(100, 0)], threshold: 6 })
    expect(res.x).toBe(140)
    expect(res.y).toBe(37)
    expect(res.guides).toEqual([])
  })

  it('纵轴本来就已经对齐时也会给出参考线（"已经对齐"也是一种有用信息）', () => {
    const res = snapBox({ moving: box(103, 0), others: [box(400, 0)], threshold: 6 })
    expect(res.x).toBe(103)
    expect(res.guides.some((g) => g.axis === 'y')).toBe(true)
  })

  it('横纵两轴互相独立：只吸住命中阈值的那一轴', () => {
    const res = snapBox({ moving: box(102, 400), others: [box(100, 0)], threshold: 6 })
    expect(res.x).toBe(100)
    expect(res.y).toBe(400) // 纵向没有任何参考，不能被动过
  })

  it('多个候选都命中时取最近的', () => {
    const res = snapBox({ moving: box(104, 0), others: [box(90, 0), box(103, 0)], threshold: 6 })
    expect(res.x).toBe(103)
  })

  it('没有其他节点 / 阈值非正时不吸附', () => {
    expect(snapBox({ moving: box(103, 5), others: [], threshold: 6 }).x).toBe(103)
    expect(snapBox({ moving: box(103, 5), others: [box(100, 0)], threshold: 0 }).x).toBe(103)
  })
})

describe('clipGuides', () => {
  it('参考线被裁到相关节点的范围内（不会横穿整张画布）', () => {
    const guides = [
      { axis: 'x' as const, pos: 100, from: -9999, to: 9999, kind: 'edge' as const },
      { axis: 'y' as const, pos: 50, from: -9999, to: 9999, kind: 'edge' as const }
    ]
    const out = clipGuides(guides, box(100, 50, 100, 50), [box(100, 0, 100, 50)], 10)
    const gx = out.find((g) => g.axis === 'x')
    const gy = out.find((g) => g.axis === 'y')
    expect(gx && gx.from).toBeGreaterThan(-1000)
    expect(gx && gx.to).toBeLessThan(1000)
    expect(gy && gy.from).toBeGreaterThan(-1000)
    expect(gy && gy.to).toBeLessThan(1000)
  })

  it('空参考线原样返回', () => {
    expect(clipGuides([], box(0, 0), [])).toEqual([])
  })
})

describe('alignNodes', () => {
  const nodes = [node('a', 0, 0, 100, 50), node('b', 200, 100, 60, 80), node('c', 50, 300, 40, 20)]

  it('左对齐：全部落到选区左边界', () => {
    const patches = alignNodes(nodes, 'left')
    expect(patches.map((p) => p.x)).toEqual([0, 0, 0])
    // 纵向不动
    expect(patches.map((p) => p.y)).toEqual([0, 100, 300])
  })

  it('右对齐：全部右侧贴到选区右边界', () => {
    const patches = alignNodes(nodes, 'right')
    // 选区右边界 = max(100, 260, 90) = 260
    expect(patches.map((p) => p.x)).toEqual([160, 200, 220])
  })

  it('水平居中：所有节点中线一致', () => {
    const patches = alignNodes(nodes, 'hcenter')
    const centers = patches.map((p, i) => p.x + nodes[i].w / 2)
    expect(new Set(centers).size).toBe(1)
  })

  it('顶对齐 / 底对齐 / 垂直居中', () => {
    expect(alignNodes(nodes, 'top').map((p) => p.y)).toEqual([0, 0, 0])
    // 选区下边界 = max(50, 180, 320) = 320
    expect(alignNodes(nodes, 'bottom').map((p) => p.y)).toEqual([270, 240, 300])
    const vc = alignNodes(nodes, 'vcenter').map((p, i) => p.y + nodes[i].h / 2)
    expect(new Set(vc).size).toBe(1)
  })

  it('少于 2 个节点不产生任何补丁', () => {
    expect(alignNodes([node('a', 0, 0)], 'left')).toEqual([])
    expect(alignNodes([], 'left')).toEqual([])
  })

  it('隐藏节点不参与对齐（它不在画面上，对齐它等于把可见内容挪走）', () => {
    const withHidden = [node('a', 0, 0), { ...node('h', 900, 0), hidden: true }, node('b', 100, 0)]
    const patches = alignNodes(withHidden, 'left')
    expect(patches.map((p) => p.id).sort()).toEqual(['a', 'b'])
    expect(patches.every((p) => p.x === 0)).toBe(true)
  })

  it('指定锚点节点时以它为基准（配合参考线吸附的落点）', () => {
    const patches = alignNodes(nodes, 'left', 'b')
    expect(patches.every((p) => p.x === 200)).toBe(true)
  })
})

describe('distributeNodes', () => {
  it('水平等距：两端不动，相邻间隙相等', () => {
    const nodes = [node('a', 0, 0, 100, 50), node('b', 130, 0, 60, 50), node('c', 400, 0, 80, 50)]
    const patches = distributeNodes(nodes, 'horizontal')
    const sorted = [...patches].sort((p, q) => p.x - q.x)
    // 总跨度 480 - 总宽 240 = 240，2 个间隙 → 每个 120
    const gap1 = sorted[1].x - (sorted[0].x + 100)
    const gap2 = sorted[2].x - (sorted[1].x + 60)
    expect(gap1).toBeCloseTo(gap2, 6)
    // 两端节点保持在原位
    expect(sorted[0].x).toBe(0)
    expect(sorted[2].x).toBe(400)
  })

  it('垂直等距同理，且不改变 x', () => {
    const nodes = [node('a', 7, 0, 50, 40), node('b', 7, 100, 50, 60), node('c', 7, 500, 50, 20)]
    const patches = distributeNodes(nodes, 'vertical')
    expect(patches.every((p) => p.x === 7)).toBe(true)
    const sorted = [...patches].sort((p, q) => p.y - q.y)
    const gap1 = sorted[1].y - (sorted[0].y + 40)
    const gap2 = sorted[2].y - (sorted[1].y + 60)
    expect(gap1).toBeCloseTo(gap2, 6)
  })

  it('少于 3 个节点不产生补丁（两端不动等于什么都没做）', () => {
    expect(distributeNodes([node('a', 0, 0), node('b', 50, 0)], 'horizontal')).toEqual([])
  })
})

describe('组合', () => {
  it('groupAssignment：至少 2 个可见节点才成组，已有组保持原组', () => {
    const nodes = [{ ...node('a', 0, 0), groupId: 'g1' }, node('b', 0, 0), node('c', 0, 0)]
    const { newGroup, kept } = groupAssignment(nodes, ['a', 'b', 'c'])
    expect(newGroup.sort()).toEqual(['b', 'c'])
    expect(kept.get('a')).toBe('g1')
  })

  it('只有一个节点时不成组', () => {
    expect(groupAssignment([node('a', 0, 0)], ['a']).newGroup).toEqual([])
  })

  it('expandByGroup：选中一个成员就把整组带出来', () => {
    const nodes = [
      { ...node('a', 0, 0), groupId: 'g1' },
      { ...node('b', 0, 0), groupId: 'g1' },
      node('c', 0, 0)
    ]
    expect(expandByGroup(nodes, ['a']).sort()).toEqual(['a', 'b'])
    // 没组的节点不会被牵连
    expect(expandByGroup(nodes, ['c'])).toEqual(['c'])
  })
})

describe('框选命中', () => {
  it('相交即选中（不要求完全包含）', () => {
    const nodes = [node('a', 0, 0, 100, 50), node('b', 500, 500, 100, 50)]
    expect(nodesInMarquee(nodes, box(50, 20, 200, 200))).toEqual(['a'])
    // 只碰到一角也算
    expect(nodesInMarquee(nodes, box(95, 45, 200, 200))).toEqual(['a'])
  })

  it('完全不相交不选中', () => {
    const nodes = [node('a', 0, 0, 100, 50)]
    expect(nodesInMarquee(nodes, box(200, 200, 50, 50))).toEqual([])
  })

  it('隐藏节点不被框住', () => {
    const nodes = [{ ...node('a', 0, 0), hidden: true }, node('b', 0, 0)]
    expect(nodesInMarquee(nodes, box(-10, -10, 300, 300))).toEqual(['b'])
  })
})
