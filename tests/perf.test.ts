import { describe, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/renderer/src/types/diagram'
import { parseSql } from '../src/renderer/src/parsers/sqlParser'
import { mergeRelationships } from '../src/renderer/src/parsers/relationParser'
import { generateErTotal } from '../src/renderer/src/generators/erTotalGenerator'
import { generateErd } from '../src/renderer/src/generators/erdGenerator'
import { generateStructure } from '../src/renderer/src/generators/structureGenerator'
import { generateFlowchart } from '../src/renderer/src/generators/flowchartGenerator'
import { diagramToSvg } from '../src/renderer/src/export/svgExport'
import { routeEdge, placeEdgeLabels } from '../src/renderer/src/utils/geom'
import type { Diagram } from '../src/renderer/src/types/diagram'

/**
 * 性能基准（开发期工具）。
 * 目标：单次生成 < 120ms（点"生成"要跟手）、单帧重排 < 8ms（拖拽要 60fps）。
 */

function bigSql(n: number, cols: number): string {
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    const fields = [`id int NOT NULL`]
    for (let c = 1; c < cols; c++) fields.push(`field_${c} varchar(50)`)
    if (i > 0) fields.push(`parent_id int`)
    out.push(
      `CREATE TABLE t${i} (${fields.join(', ')}, PRIMARY KEY (id)` +
        (i > 0 ? `, CONSTRAINT fk_${i} FOREIGN KEY (parent_id) REFERENCES t${i - 1}(id)` : '') +
        `) COMMENT='表${i}';`
    )
  }
  return out.join('\n')
}

function ms(fn: () => void, runs = 5): number {
  fn() // 预热
  const t0 = performance.now()
  for (let i = 0; i < runs; i++) fn()
  return (performance.now() - t0) / runs
}

/** 模拟一帧拖拽开销：所有连线重新避障 + 所有标签重新消解 */
function frameCost(d: Diagram): number {
  const byId = new Map(d.nodes.map((n) => [n.id, n]))
  const labels: Array<{ id: string; label: string; pts: ReturnType<typeof routeEdge>; from: never; to: never }> = []
  for (const e of d.edges) {
    const from = byId.get(e.from)
    const to = byId.get(e.to)
    if (!from || !to) continue
    const pts = routeEdge(from, to, 'auto', 'auto', d.nodes)
    const label = e.cardinality ?? e.label ?? e.branch
    if (label) labels.push({ id: e.id, label, pts, from: from as never, to: to as never })
  }
  placeEdgeLabels(labels, d.nodes, d.settings)
  return 0
}

describe('性能基准（开发期工具）', () => {
  it('大图生成与单帧开销', () => {
    const cases: Array<[string, string, number]> = [
      ['小 (6 表 × 6 字段)', bigSql(6, 6), 0],
      ['中 (15 表 × 8 字段)', bigSql(15, 8), 0],
      ['大 (30 表 × 10 字段)', bigSql(30, 10), 0]
    ]
    const lines: string[] = []
    for (const [name, sql] of cases) {
      const t0 = performance.now()
      const { tables } = parseSql(sql)
      const parseMs = performance.now() - t0
      const rel = mergeRelationships(tables, '', { autoInfer: true })
      const S = DEFAULT_SETTINGS

      const erTotalMs = ms(() => generateErTotal({ tables, relationships: rel.relationships, settings: S }))
      const erdMs = ms(() => generateErd({ tables, relationships: rel.relationships, settings: S }))
      const erTotal = generateErTotal({ tables, relationships: rel.relationships, settings: S })
      const frame = ms(() => frameCost(erTotal))
      const svgMs = ms(() => diagramToSvg(erTotal))
      lines.push(
        `${name}: 解析 ${parseMs.toFixed(0)}ms | ER总图 ${erTotalMs.toFixed(0)}ms | ERD ${erdMs.toFixed(0)}ms | ` +
          `单帧 ${frame.toFixed(1)}ms | 导出SVG ${svgMs.toFixed(0)}ms | 节点 ${erTotal.nodes.length} 边 ${erTotal.edges.length} ` +
          `画布 ${Math.round(Math.max(...erTotal.nodes.map((n) => n.x + n.w)))}×${Math.round(Math.max(...erTotal.nodes.map((n) => n.y + n.h)))}`
      )
    }

    const struct = Array.from({ length: 60 }, (_, i) => `模块${i}`).join('\n')
    lines.push(`结构图 60 节点: ${ms(() => generateStructure({ text: struct, settings: DEFAULT_SETTINGS })).toFixed(1)}ms`)
    const flow = ['开始', ...Array.from({ length: 40 }, (_, i) => `步骤${i}`)].join('\n')
    lines.push(`流程图 41 节点: ${ms(() => generateFlowchart({ text: flow, settings: DEFAULT_SETTINGS })).toFixed(1)}ms`)

    // eslint-disable-next-line no-console
    console.log('\n' + lines.join('\n') + '\n')
  })
})
