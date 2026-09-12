import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/renderer/src/types/diagram'
import { parseSql } from '../src/renderer/src/parsers/sqlParser'
import { mergeRelationships } from '../src/renderer/src/parsers/relationParser'
import { generateErTotal } from '../src/renderer/src/generators/erTotalGenerator'
import { generateErd } from '../src/renderer/src/generators/erdGenerator'

const CASES: Array<[string, string, number]> = [
  ['1 表 · 2 列', `CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='U';`, 1],
  ['1 表 · 5 列', `CREATE TABLE users (id int NOT NULL, a int, b int, c int, d int, PRIMARY KEY (id)) COMMENT='U';`, 1],
  ['2 表', `CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='U';\nCREATE TABLE orders (id int NOT NULL, uid int NOT NULL, PRIMARY KEY (id)) COMMENT='O';`, 2],
  ['4 表', `CREATE TABLE a1 (id int, x int, PRIMARY KEY(id)) COMMENT='A';\nCREATE TABLE b1 (id int, y int, PRIMARY KEY(id)) COMMENT='B';\nCREATE TABLE c1 (id int, z int, PRIMARY KEY(id)) COMMENT='C';\nCREATE TABLE d1 (id int, w int, PRIMARY KEY(id)) COMMENT='D';`, 4]
]

describe('E-R 总图：坐标必须有限且量级正常', () => {
  for (const [name, sql, expectTables] of CASES) {
    it(`${name} 不产生天文数字坐标`, () => {
      const { tables } = parseSql(sql)
      expect(tables.length).toBe(expectTables)
      const rel = mergeRelationships(tables, '', { autoInfer: true })
      const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
      const worst = d.nodes.reduce(
        (m, n) => Math.max(m, Math.abs(n.x), Math.abs(n.y), Math.abs(n.w), Math.abs(n.h)),
        0
      )
      // 一张论文插图的坐标不该超过 1e6；出现 1e18 说明布局公式发散了
      expect(worst, `最大坐标量级 ${worst.toExponential(2)}`).toBeLessThan(1e6)
      for (const n of d.nodes) {
        expect(Number.isFinite(n.x) && Number.isFinite(n.y)).toBe(true)
      }
    })
  }

  it('ERD 同样不产生天文数字坐标', () => {
    const sql = `CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='U';`
    const { tables } = parseSql(sql)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const d = generateErd({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const worst = d.nodes.reduce((m, n) => Math.max(m, Math.abs(n.x), Math.abs(n.y)), 0)
    expect(worst).toBeLessThan(1e6)
  })

  it('两个表的 E-R 总图：间距合理、有限', () => {
    const sql = `CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='U';\nCREATE TABLE orders (id int NOT NULL, uid int NOT NULL, PRIMARY KEY (id)) COMMENT='O';`
    const { tables } = parseSql(sql)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    const d = generateErTotal({ tables, relationships: rel.relationships, settings: DEFAULT_SETTINGS })
    const ents = d.nodes.filter((n) => n.type === 'entity')
    expect(ents).toHaveLength(2)
    const dist = Math.hypot(ents[1].x - ents[0].x, ents[1].y - ents[0].y)
    expect(Number.isFinite(dist)).toBe(true)
    expect(dist).toBeGreaterThan(50)
    expect(dist).toBeLessThan(3000)
  })

  it('单表时环半径退化为 0 也不能发散', () => {
    const sql = `CREATE TABLE users (id int NOT NULL, name varchar(50), PRIMARY KEY (id)) COMMENT='U';`
    const { tables } = parseSql(sql)
    const rel = mergeRelationships(tables, '', { autoInfer: true })
    for (const showAttributes of [true, false]) {
      const d = generateErTotal({
        tables,
        relationships: rel.relationships,
        settings: { ...DEFAULT_SETTINGS, showAttributes }
      })
      for (const n of d.nodes) {
        expect(Number.isFinite(n.x), `showAttributes=${showAttributes} 时 ${n.label} 的 x`).toBe(true)
        expect(Math.abs(n.x)).toBeLessThan(1e5)
      }
    }
  })
})
