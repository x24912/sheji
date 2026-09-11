import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/renderer/src/types/diagram'
import { parseSql } from '../src/renderer/src/parsers/sqlParser'
import { mergeRelationships } from '../src/renderer/src/parsers/relationParser'
import { generateErTotal } from '../src/renderer/src/generators/erTotalGenerator'
import { generateFlowchart } from '../src/renderer/src/generators/flowchartGenerator'
import { diagramBounds, diagramToSvg } from '../src/renderer/src/export/svgExport'
import { diagramToDrawio } from '../src/renderer/src/export/drawioExport'

const SQL = `
CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='用户表';
CREATE TABLE orders (id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (id), FOREIGN KEY (user_id) REFERENCES users(id)) COMMENT='订单表';
`

describe('diagramToSvg', () => {
  it('生成包含节点与边的 SVG', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '一个用户拥有多个订单', { autoInfer: true })
    const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const svg = diagramToSvg(d)
    expect(svg.startsWith('<?xml')).toBe(true)
    expect(svg).toContain('<svg')
    expect(svg).toContain('users')
    expect(svg).toContain('<ellipse') // 属性
    expect(svg).toContain('<polygon') // 联系菱形
    expect(svg).toContain('<path') // 边
    expect(svg).toContain('width=')
  })

  it('SVG 特殊字符转义', () => {
    const d = generateFlowchart({ text: '开始<登录> & 校验', settings: DEFAULT_SETTINGS })
    const svg = diagramToSvg(d)
    expect(svg).not.toContain('开始<登录>')
    expect(svg).toContain('&lt;登录&gt;')
    expect(svg).toContain('&amp;')
  })

  it('diagramBounds 计算包围盒', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const b = diagramBounds(d)
    expect(b.w).toBeGreaterThan(0)
    expect(b.h).toBeGreaterThan(0)
  })
})

describe('diagramToDrawio', () => {
  it('生成 mxGraph XML 结构', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const xml = diagramToDrawio(d)
    expect(xml.startsWith('<mxfile')).toBe(true)
    expect(xml).toContain('<mxGraphModel')
    expect(xml).toContain('<root>')
    expect(xml).toContain('mxCell')
    expect(xml).toContain('vertex="1"')
    expect(xml).toContain('edge="1"')
    expect(xml).toContain('</mxfile>')
    // 中文内容
    expect(xml).toContain('用户表')
  })

  it('实体与联系的 drawio 样式', () => {
    const { tables } = parseSql(SQL)
    const rel = mergeRelationships(tables, '一个用户拥有多个订单', { autoInfer: true })
    const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const xml = diagramToDrawio(d)
    expect(xml).toContain('ellipse') // 属性
    expect(xml).toContain('rhombus') // 联系
  })
})
