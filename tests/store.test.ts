import { beforeEach, describe, expect, it } from 'vitest'
import { useDiagramStore } from '../src/renderer/src/store/useDiagramStore'
import { createDiagram, type Diagram, type DiagramKind, type Node } from '../src/renderer/src/types/diagram'

const KINDS: DiagramKind[] = ['erTotal', 'erSingle', 'erd', 'structure', 'usecase', 'flowchart', 'dfdTop', 'dfd0', 'dfd1']

function freshDiagrams(): Record<string, Diagram> {
  const out: Record<string, Diagram> = {}
  for (const k of KINDS) out[k] = createDiagram(k, k)
  return out
}

const node = (id: string, x = 0, y = 0): Node => ({ id, type: 'process', label: id, x, y, w: 100, h: 50 })

const s = (): ReturnType<typeof useDiagramStore.getState> => useDiagramStore.getState()

beforeEach(() => {
  s().loadProject(freshDiagrams(), 'erTotal')
})

describe('撤销 / 重做', () => {
  it('新增节点可撤销、可重做', () => {
    s().addNode(node('a'))
    expect(s().diagrams.erTotal.nodes).toHaveLength(1)
    s().undo()
    expect(s().diagrams.erTotal.nodes).toHaveLength(0)
    s().redo()
    expect(s().diagrams.erTotal.nodes).toHaveLength(1)
  })

  it('历史快照与后续修改互不干扰（引用共享是安全的）', () => {
    s().addNode(node('a'))
    s().addNode(node('b'))
    // 快照记录的是“本次改动之前”的状态，即只含 a
    const snap = s().past[s().past.length - 1]
    expect(snap.diagrams.erTotal.nodes.map((n) => n.id)).toEqual(['a'])

    s().moveNode('a', 300, 300)
    s().updateNode('a', { label: 'A2' })

    // 旧快照未被就地改写
    expect(snap.diagrams.erTotal.nodes[0].x).toBe(0)
    expect(snap.diagrams.erTotal.nodes[0].label).toBe('a')
    expect(s().diagrams.erTotal.nodes[0].x).toBe(300)
    expect(s().diagrams.erTotal.nodes[0].label).toBe('A2')
    // 未改动的图类型共享引用，不再产生整份深拷贝
    expect(snap.diagrams.erSingle).toBe(s().diagrams.erSingle)
  })

  it('moveNode 不单独写历史（由画布在首次拖动时提交）', () => {
    s().addNode(node('a'))
    const before = s().past.length
    s().moveNode('a', 200, 120)
    expect(s().past.length).toBe(before)
    expect(s().diagrams.erTotal.nodes[0].x).toBe(200)
  })

  it('切换图类型不产生历史条目', () => {
    const before = s().past.length
    s().setActiveKind('erd')
    expect(s().past.length).toBe(before)
    expect(s().activeKind).toBe('erd')
  })

  it('撤销会回到改动发生的那张图', () => {
    s().addNode(node('a'))
    s().setActiveKind('erd')
    s().undo()
    expect(s().activeKind).toBe('erTotal')
    expect(s().diagrams.erTotal.nodes).toHaveLength(0)
  })

  it('撤销后产生新改动会清空重做栈', () => {
    s().addNode(node('a'))
    s().undo()
    expect(s().future.length).toBe(1)
    s().addNode(node('b'))
    expect(s().future.length).toBe(0)
  })
})

describe('删除选中项', () => {
  it('删除节点会连带删除其连线', () => {
    s().addNode(node('a'))
    s().addNode(node('b'))
    s().addEdge({ id: 'e1', from: 'a', to: 'b' })
    s().removeItems(['a'])
    expect(s().diagrams.erTotal.nodes.map((n) => n.id)).toEqual(['b'])
    expect(s().diagrams.erTotal.edges).toHaveLength(0)
  })

  it('可以直接删除选中的连线（旧实现只能删节点，边删不掉）', () => {
    s().addNode(node('a'))
    s().addNode(node('b'))
    s().addEdge({ id: 'e1', from: 'a', to: 'b' })
    s().removeItems(['e1'])
    expect(s().diagrams.erTotal.nodes).toHaveLength(2)
    expect(s().diagrams.erTotal.edges).toHaveLength(0)
  })

  it('节点与连线混合选中只写一条历史，一次撤销即可全部恢复', () => {
    s().addNode(node('a'))
    s().addNode(node('b'))
    s().addNode(node('c'))
    s().addEdge({ id: 'e1', from: 'a', to: 'b' })
    s().addEdge({ id: 'e2', from: 'b', to: 'c' })
    const before = s().past.length
    s().removeItems(['a', 'e2'])
    expect(s().past.length).toBe(before + 1)
    expect(s().diagrams.erTotal.nodes.map((n) => n.id)).toEqual(['b', 'c'])
    expect(s().diagrams.erTotal.edges).toHaveLength(0)

    s().undo()
    expect(s().diagrams.erTotal.nodes).toHaveLength(3)
    expect(s().diagrams.erTotal.edges).toHaveLength(2)
  })

  it('空选区不写入历史', () => {
    s().addNode(node('a'))
    const before = s().past.length
    s().removeItems(['不存在的-id'])
    expect(s().past.length).toBe(before)
  })
})

describe('项目文件容错', () => {
  it('缺少图类型的项目文件补齐为空白图，不抛错', () => {
    const partial = { erTotal: createDiagram('erTotal', '只有一张图') } as unknown as Record<string, Diagram>
    s().loadProject(partial, 'erd')
    expect(Object.keys(s().diagrams).sort()).toEqual([...KINDS].sort())
    expect(s().diagrams.erd.nodes).toEqual([])
    expect(s().diagrams.erTotal.title).toBe('只有一张图')
  })

  it('settings 字段缺失时与默认值合并', () => {
    const base = createDiagram('erTotal', 'x')
    const broken = { ...base, settings: { fontSize: 20 } } as unknown as Diagram
    s().loadProject({ erTotal: broken }, 'erTotal')
    expect(s().diagrams.erTotal.settings.fontSize).toBe(20)
    expect(s().diagrams.erTotal.settings.entityW).toBeGreaterThan(0)
  })

  it('非法的 activeKind 回落到 ER 总图', () => {
    s().loadProject(freshDiagrams(), '不存在的图' as DiagramKind)
    expect(s().activeKind).toBe('erTotal')
  })
})
