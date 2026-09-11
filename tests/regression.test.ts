import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, createDiagram, type Diagram, type DiagramKind, type Node } from '../src/renderer/src/types/diagram'
import { MIN_SCALE, computeFitViewport, nodesBounds, zoomAt } from '../src/renderer/src/utils/viewport'
import { relationJsonToText } from '../src/renderer/src/llm/relationJson'
import { diagramToDrawio } from '../src/renderer/src/export/drawioExport'
import { useDiagramStore } from '../src/renderer/src/store/useDiagramStore'

const KINDS: DiagramKind[] = ['erTotal', 'erSingle', 'erd', 'structure', 'usecase', 'flowchart']

function freshDiagrams(): Record<string, Diagram> {
  const out: Record<string, Diagram> = {}
  for (const k of KINDS) out[k] = createDiagram(k, k)
  return out
}

const node = (id: string, x = 0, y = 0, w = 100, h = 50): Node => ({
  id,
  type: 'entity',
  label: id,
  x,
  y,
  w,
  h
})

const s = (): ReturnType<typeof useDiagramStore.getState> => useDiagramStore.getState()

describe('视口「适应窗口」计算（v0.3.0 回归）', () => {
  it('按真实视口尺寸缩放并居中', () => {
    const nodes = [node('a'), node('b', 900, 400, 100, 50)]
    const view = computeFitViewport(nodes, 800, 600)
    // 包围盒 1000×450，可用区域 640×440 → 缩放受高度限制
    expect(view.scale).toBeGreaterThan(0.5)
    expect(view.scale).toBeLessThanOrEqual(1.5)
    const b = nodesBounds(nodes)!
    const centerX = (b.x + b.w / 2) * view.scale + view.tx
    const centerY = (b.y + b.h / 2) * view.scale + view.ty
    expect(Math.abs(centerX - 400)).toBeLessThan(0.001)
    expect(Math.abs(centerY - 300)).toBeLessThan(0.001)
  })

  it('视口尺寸为 0 时不再退化成 15%（旧实现用 viewBox.baseVal）', () => {
    const view = computeFitViewport([node('a')], 0, 0)
    expect(view.scale).toBe(1)
    expect(view.tx).toBe(60)
    expect(view.ty).toBe(60)
  })

  it('大图缩小但仍高于最小缩放', () => {
    const nodes = [node('a', 0, 0, 100, 50), node('b', 6000, 3000, 100, 50)]
    const view = computeFitViewport(nodes, 1200, 800)
    expect(view.scale).toBeGreaterThan(MIN_SCALE)
    expect(view.scale).toBeLessThan(1)
  })

  it('空画布回到初始视口', () => {
    expect(computeFitViewport([], 800, 600)).toEqual({ scale: 1, tx: 60, ty: 60 })
    expect(nodesBounds([])).toBeNull()
  })

  it('以光标为中心缩放时锚点世界坐标保持不变', () => {
    const before = { scale: 1, tx: 40, ty: 30 }
    const zoomed = zoomAt(before, 2, 200, 150)
    expect(zoomed.scale).toBe(2)
    const worldBefore = (200 - before.tx) / before.scale
    const worldAfter = (200 - zoomed.tx) / zoomed.scale
    expect(Math.abs(worldBefore - worldAfter)).toBeLessThan(0.001)
  })
})

describe('AI 关系 JSON → 关系描述文本', () => {
  it('标准数组', () => {
    const lines = relationJsonToText([
      { from: 'users', to: 'orders', cardinality: '1:N', label: '拥有' },
      { from: 'orders', to: 'goods', cardinality: 'N:M' }
    ])
    expect(lines).toEqual(['users(1:N)orders', 'orders(N:M)goods'])
  })

  it('兼容 {relationships:[...]} 包裹与中文基数', () => {
    const lines = relationJsonToText({
      relationships: [{ from: '用户', to: '订单', cardinality: '多对多' }]
    })
    expect(lines).toEqual(['用户(N:M)订单'])
  })

  it('跳过非法项、去重、自引用', () => {
    const lines = relationJsonToText([
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a', cardinality: '1:1' }, // 反向重复
      { from: 'a', to: 'a' }, // 自引用
      { from: 1, to: 'b' }, // 类型错误
      null,
      'x'
    ])
    expect(lines).toEqual(['a(1:N)b'])
  })

  it('完全非法输入返回空数组', () => {
    expect(relationJsonToText(null)).toEqual([])
    expect(relationJsonToText('不是 JSON')).toEqual([])
  })
})

describe('drawio 导出的折线路径点', () => {
  it('所有折点放在同一个 <Array as="points"> 内（旧实现每点一个 Array）', () => {
    const d: Diagram = {
      ...createDiagram('flowchart', 't'),
      nodes: [node('a'), node('b', 0, 400, 100, 50)],
      edges: [{ id: 'e1', from: 'a', to: 'b', direction: { from: 'bottom', to: 'top' } }]
    }
    const xml = diagramToDrawio(d)
    expect(xml).toContain('<Array as="points"><mxPoint')
    expect((xml.match(/<Array as="points">/g) ?? []).length).toBe(1)
    expect((xml.match(/<mxPoint /g) ?? []).length).toBe(2)
    expect(xml).toContain('edge="1"')
  })

  it('每段折线都包在同一个 Array 内且 mxPoint 数量与折点数一致', () => {
    const d: Diagram = {
      ...createDiagram('structure', 't'),
      nodes: [node('a'), node('b', 300, 200)],
      edges: [{ id: 'e1', from: 'a', to: 'b' }]
    }
    const xml = diagramToDrawio(d)
    const arrays = xml.match(/<Array as="points">[\s\S]*?<\/Array>/g) ?? []
    expect(arrays.length).toBe(1)
    const points = (arrays[0] ?? '').match(/<mxPoint /g) ?? []
    expect(points.length).toBeGreaterThanOrEqual(1)
    expect(xml).toContain('<mxGeometry relative="1" as="geometry">')
  })
})

describe('store 空操作不再污染撤销栈', () => {
  beforeEach(() => {
    s().loadProject(freshDiagrams(), 'erTotal')
  })

  it('重复写入相同内容不产生历史', () => {
    s().addNode(node('a'))
    const before = s().past.length
    s().updateNode('a', { label: 'a' })
    s().moveNode('a', 0, 0)
    expect(s().past.length).toBe(before)

    s().updateNode('a', { label: 'A2' })
    expect(s().past.length).toBe(before + 1)
    s().undo()
    expect(s().diagrams.erTotal.nodes[0].label).toBe('a')
  })

  it('删除不存在的连线 / 更新不存在的节点是安全的空操作', () => {
    s().addNode(node('a'))
    const before = s().past.length
    s().removeEdge('不存在')
    s().updateEdge('不存在', { label: 'x' })
    s().updateNode('不存在', { label: 'x' })
    s().moveNode('不存在', 10, 10)
    expect(s().past.length).toBe(before)
    expect(s().diagrams.erTotal.nodes).toHaveLength(1)
  })
})

describe('项目文件容错（损坏数据不白屏）', () => {
  beforeEach(() => {
    s().loadProject(freshDiagrams(), 'erTotal')
  })

  it('丢弃结构损坏的节点与悬挂连线', () => {
    const broken = {
      ...createDiagram('erTotal', '坏图'),
      nodes: [
        node('a'),
        { id: '', label: '空 id' },
        'garbage',
        { id: 'c', type: '不存在的形状', label: 123, x: 'NaN', y: undefined, w: 0, h: 0 }
      ],
      edges: [
        { id: 'e1', from: 'a', to: '不存在' },
        { id: 'e2', from: 'a', to: 'c' },
        { id: 'e2', from: 'a', to: 'c' }
      ],
      settings: { fontSize: '20', entityW: null, 不认识的字段: 1 }
    } as unknown as Diagram

    s().loadProject({ erTotal: broken }, 'erTotal')
    const d = s().diagrams.erTotal
    expect(d.nodes.map((n) => n.id)).toEqual(['a', 'c'])
    expect(d.nodes[1].w).toBeGreaterThan(0)
    expect(d.nodes[1].h).toBeGreaterThan(0)
    expect(d.nodes[1].type).toBe('entity')
    expect(d.edges.map((e) => e.id)).toEqual(['e2'])
    expect(d.settings.fontSize).toBe(20)
    expect(d.settings.entityW).toBe(DEFAULT_SETTINGS.entityW)
    expect((d.settings as unknown as Record<string, unknown>)['不认识的字段']).toBeUndefined()
  })

  it('保存→读取的往返（exportAll + loadProject）保持不变', () => {
    s().addNode(node('a'))
    s().addNode(node('b', 200, 0))
    s().addEdge({ id: 'e1', from: 'a', to: 'b' })
    const dumped = JSON.parse(JSON.stringify({ activeKind: 'erTotal', diagrams: s().exportAll() }))
    s().loadProject(dumped.diagrams, dumped.activeKind)
    expect(s().diagrams.erTotal.nodes).toHaveLength(2)
    expect(s().diagrams.erTotal.edges).toHaveLength(1)
  })
})
