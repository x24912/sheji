/** 缩进文本 → 通用树（对齐毕设云：空格层级控制；流程图 `是-2`/`否-5` 分支语法） */

export interface TreeNode {
  label: string
  /** 判断分支标记（是/否/自定义） */
  branch?: string
  children: TreeNode[]
}

export interface IndentParseResult {
  /** 根节点列表（顶层多节点） */
  roots: TreeNode[]
  errors: string[]
}

/** tab 按 4 空格归一；计算行缩进 */
function indentOf(line: string): { indent: number; text: string } {
  const expanded = line.replace(/\t/g, '    ')
  const m = expanded.match(/^ */)
  return { indent: m ? m[0].length : 0, text: expanded.slice(m ? m[0].length : 0) }
}

/** 解析 `是-2` / `否-5` / `通过-3` 分支语法 */
function parseBranch(text: string): { label: string; branch?: string } {
  const m = text.match(/^(.+?)\s*[-:：]\s*\d+\s*$/)
  if (m) {
    const label = m[1].trim()
    // 常见分支关键词才视为分支行
    if (/^(是|否|yes|no|true|false|y|n|通过|驳回|异常|成功|失败|成立|不成立)$/i.test(label)) {
      return { label, branch: label }
    }
  }
  return { label: text }
}

/**
 * 解析缩进文本：
 * - 空格/制表符缩进表示层级
 * - 空行与 # 开头的注释行跳过
 * - 流程图判断节点下可用 `是-2` / `否-5` 分支行
 */
export function parseIndentText(input: string): IndentParseResult {
  const errors: string[] = []
  const lines = input
    .split('\n')
    .map((l) => l.replace(/\r$/, ''))
    .filter((l) => l.trim().length > 0 && !l.trim().startsWith('#'))

  if (lines.length === 0) return { roots: [], errors }

  const items: Array<{ indent: number; text: string }> = lines.map(indentOf)

  // 首行缩进基准：统一减去最小缩进
  const minIndent = Math.min(...items.map((i) => i.indent))
  for (const it of items) it.indent -= minIndent

  const roots: TreeNode[] = []
  const stack: Array<{ indent: number; node: TreeNode }> = []

  for (const item of items) {
    const { label, branch } = parseBranch(item.text)
    const node: TreeNode = { label, branch, children: [] }

    // 弹栈直到父级缩进 < 当前缩进（跳级容错：视为父级+1）
    while (stack.length > 0 && stack[stack.length - 1].indent >= item.indent) {
      stack.pop()
    }
    if (stack.length === 0) {
      roots.push(node)
    } else {
      const parent = stack[stack.length - 1].node
      if (parent.branch && !node.branch) {
        // 分支节点的子节点：常规子节点（不强制要求分支标记）
      }
      parent.children.push(node)
    }
    stack.push({ indent: item.indent, node })
  }

  return { roots, errors }
}

/** 树节点统计 */
export function countNodes(roots: TreeNode[]): number {
  let n = 0
  const walk = (nodes: TreeNode[]): void => {
    for (const nd of nodes) {
      n++
      walk(nd.children)
    }
  }
  walk(roots)
  return n
}

/** 树的深度（根=1） */
export function treeDepth(roots: TreeNode[]): number {
  let max = 0
  const walk = (nodes: TreeNode[], depth: number): void => {
    for (const nd of nodes) {
      max = Math.max(max, depth)
      walk(nd.children, depth + 1)
    }
  }
  walk(roots, 1)
  return max
}
