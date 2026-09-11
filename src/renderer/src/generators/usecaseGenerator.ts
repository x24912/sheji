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
 *
 * 布局是标准 UML 画法：角色在系统边界外侧，每个用例独占一行，
 * 同一个角色的用例连续排列、角色垂直对齐自己那组用例的中心。
 *
 * 为什么"一行一个用例"而不是网格：网格排布时，角色连向同一行靠后用例的线
 * 必须横穿前面那些用例（旧实现每张图十几处穿节点），这是排布本身决定的，
 * 靠走线技巧绕不干净。一行一个用例时连线是纯水平线，从根本上不会穿越。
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
  const rowGap = 26 // 用例行距
  const groupGap = 46 // 角色组之间的间距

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

  const columns = 1
  const sysPadX = 46
  const sysPadTop = 60
  const sysPadBottom = 40
  const sysX = 60 + roleW + roleGap
  const sysY = 60

  interface PlacedUc {
    id: string
    item: UsecaseItem
    x: number
    y: number
    groupIndex: number
  }
  const ucList: PlacedUc[] = []
  const groupSpan: Array<{ top: number; bottom: number }> = []
  let cursorY = sysY + sysPadTop
  groups.forEach((g, gi) => {
    const top = cursorY
    const rows = Math.max(1, g.usecases.length)
    g.usecases.forEach((item, i) => {
      const row = Math.floor(i / columns)
      ucList.push({
        id: nanoid(8),
        item,
        x: sysX + sysPadX,
        y: cursorY + row * (ucH + rowGap),
        groupIndex: gi
      })
    })
    const bottom = cursorY + rows * ucH + (rows - 1) * rowGap
    groupSpan.push({ top, bottom })
    cursorY = bottom + groupGap
  })
  const contentBottom = cursorY - groupGap
  const sysW = sysPadX * 2 + ucW
  const sysH = Math.max(sysPadTop + ucH + sysPadBottom, contentBottom - sysY + sysPadBottom)

  const systemNode: Node = {
    id: nanoid(8),
    type: 'system',
    label: systemTitle,
    x: sysX,
    y: sysY,
    w: sysW,
    h: sysH
  }
  nodes.push(systemNode)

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

  // 角色：垂直对齐本组用例的中心；dualSide 时按组交替放左右两侧
  const useLeft = (gi: number): boolean => !settings.dualSide || gi % 2 === 0
  const roleNodes: Array<{ id: string; name: string; x: number; y: number; w: number; h: number }> = []
  groups.forEach((g, gi) => {
    const id = nanoid(8)
    const span = groupSpan[gi]
    const cy = (span.top + span.bottom) / 2
    const x = useLeft(gi) ? sysX - roleGap - roleW : sysX + sysW + roleGap
    const y = Math.round(cy - roleH / 2)
    roleNodes.push({ id, name: g.roleName, x, y, w: roleW, h: roleH })
    nodes.push({ id, type: 'role', label: g.roleName, x, y, w: roleW, h: roleH })
  })

  // 角色 → 用例：一行一个用例，连线是纯水平线，不会穿过任何东西
  groups.forEach((_g, gi) => {
    const role = roleNodes[gi]
    const left = useLeft(gi)
    for (const uc of ucList.filter((u) => u.groupIndex === gi)) {
      const roleCy = role.y + roleH / 2
      const targetCy = uc.y + ucH / 2
      const attachX = left ? uc.x : uc.x + ucW
      const startX = left ? role.x + roleW : role.x
      edges.push({
        id: nanoid(8),
        from: role.id,
        to: uc.id,
        label: undefined,
        // 显式折点：先水平走到目标高度，再水平进入用例（全部在系统边界之外完成）
        points: [
          { x: startX, y: roleCy },
          { x: startX + (left ? 26 : -26), y: roleCy },
          { x: startX + (left ? 26 : -26), y: targetCy },
          { x: attachX, y: targetCy }
        ]
      })
    }
  })

  // include/extend：虚线 + 标签（同组内相邻用例之间）
  groups.forEach((_g, gi) => {
    const mine = ucList.filter((u) => u.groupIndex === gi)
    mine.forEach((uc, i) => {
      if (!uc.item.rel) return
      const next = mine[i + 1]
      if (!next) return
      edges.push({
        id: nanoid(8),
        from: uc.id,
        to: next.id,
        label: uc.item.rel === 'include' ? '«include»' : '«extend»',
        dashed: true
      })
    })
  })

  return {
    id: `usecase-${Date.now()}`,
    kind: 'usecase',
    title,
    nodes,
    edges,
    settings: { ...settings }
  }
}
