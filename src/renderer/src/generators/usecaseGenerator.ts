import { nanoid } from 'nanoid'
import type { Diagram, DiagramSettings, Edge, Node } from '../types/diagram'
import { parseIndentText, type TreeNode } from '../parsers/indentParser'

export interface UsecaseInput {
  text: string
  settings: DiagramSettings
  /** 单角色 / 多角色 */
  roleMode: 'single' | 'multi'
  /** 系统标题（可选） */
  systemTitle?: string
  /** 单角色模式下默认角色名 */
  defaultRole?: string
  title?: string
}

interface UsecaseItem {
  label: string
  rel?: 'include' | 'extend'
  children: UsecaseItem[]
}

/** 解析 `<i>` / `<e>` 后缀标记 */
function parseUsecaseTree(node: TreeNode): UsecaseItem {
  let label = node.label
  let rel: 'include' | 'extend' | undefined
  const m = label.match(/^(.*?)\s*(<i>|<e>)\s*$/)
  if (m) {
    label = m[1].trim()
    rel = m[2] === '<i>' ? 'include' : 'extend'
  }
  return { label, rel, children: node.children.map(parseUsecaseTree) }
}

/**
 * 角色用例图（对齐毕设云 /usecase）：
 * 单角色模式：顶层=用例；多角色模式：顶层=角色，子层=用例
 * `<i>` include / `<e>` extend 关系 → 虚线带箭头
 */
export function generateUsecase(input: UsecaseInput): Diagram {
  const { text, settings, roleMode, systemTitle = '系统', defaultRole = '用户', title = '角色用例图' } = input
  const { roots } = parseIndentText(text)
  const items = roots.map(parseUsecaseTree)

  const nodes: Node[] = []
  const edges: Edge[] = []

  const roleW = settings.roleW
  const roleH = settings.roleH
  const ucW = settings.usecaseW
  const ucH = settings.usecaseH
  const roleGap = 96 // 角色与系统边界间距
  const colGap = 36
  const rowGap = 48

  const systemX = roleW + roleGap + 60
  const systemY = 60

  // 收集用例列表（多角色模式下按角色分组）
  interface RoleGroup {
    roleName: string
    usecases: UsecaseItem[]
  }
  const groups: RoleGroup[] = []
  if (roleMode === 'single') {
    groups.push({ roleName: defaultRole, usecases: items })
  } else {
    for (const item of items) {
      groups.push({ roleName: item.label, usecases: item.children })
    }
  }
  const allUsecases = groups.flatMap((g) => g.usecases)

  // 用例扁平列表（含 include/extend 目标解析）
  const ucList: Array<{ id: string; item: UsecaseItem; x: number; y: number }> = []
  const perRow = Math.max(2, Math.ceil(Math.sqrt(allUsecases.length * 1.6)))
  allUsecases.forEach((item, i) => {
    const col = i % perRow
    const row = Math.floor(i / perRow)
    ucList.push({
      id: nanoid(8),
      item,
      x: systemX + 40 + col * (ucW + colGap),
      y: systemY + 50 + row * (ucH + rowGap)
    })
  })

  // 系统边界
  const rows = Math.ceil(ucList.length / perRow)
  const sysW = Math.max(40 + perRow * (ucW + colGap) + 40, 380)
  const sysH = 50 + rows * (ucH + rowGap) + 40
  const systemNode: Node = {
    id: nanoid(8),
    type: 'system',
    label: systemTitle,
    x: systemX,
    y: systemY,
    w: sysW,
    h: sysH
  }
  nodes.push(systemNode)

  // 用例节点
  for (const uc of ucList) {
    nodes.push({
      id: uc.id,
      type: 'usecase',
      label: uc.item.label,
      x: uc.x,
      y: uc.y,
      w: ucW,
      h: ucH,
      data: { rel: uc.item.rel }
    })
  }

  // 角色节点
  const roleNodes: Array<{ id: string; name: string; x: number; y: number }> = []
  const roleY = systemY + 30
  groups.forEach((g, gi) => {
    const id = nanoid(8)
    const x = settings.dualSide && gi % 2 === 1 ? systemX + sysW + roleGap : 60
    const y = roleY + gi * (roleH + 90)
    roleNodes.push({ id, name: g.roleName, x, y })
    nodes.push({
      id,
      type: 'role',
      label: g.roleName,
      x,
      y,
      w: roleW,
      h: roleH
    })
  })

  // 角色 → 用例连线（按索引对应：组内第 i 个用例）
  const ucIndex = new Map<UsecaseItem, number>()
  allUsecases.forEach((u, i) => ucIndex.set(u, i))
  groups.forEach((g, gi) => {
    const role = roleNodes[gi]
    for (const uc of g.usecases) {
      const target = ucList[ucIndex.get(uc)!]
      edges.push({ id: nanoid(8), from: role.id, to: target.id, label: undefined })
    }
  })

  // include/extend：虚线 + 标签（同组内用例之间）
  for (const g of groups) {
    g.usecases.forEach((uc, i) => {
      if (uc.rel) {
        const from = ucList[ucIndex.get(uc)!]
        // 指向相邻用例（简化：指向组内下一个用例）
        const next = g.usecases[i + 1]
        if (next) {
          const to = ucList[ucIndex.get(next)!]
          edges.push({
            id: nanoid(8),
            from: from.id,
            to: to.id,
            label: uc.rel === 'include' ? '«include»' : '«extend»',
            dashed: true
          })
        }
      }
    })
  }

  return {
    id: `usecase-${Date.now()}`,
    kind: 'usecase',
    title,
    nodes,
    edges,
    settings: { ...settings }
  }
}
