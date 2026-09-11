/**
 * 轻量文本度量（不依赖 DOM，可在测试与主流程里复用）。
 *
 * 浏览器里中文 ≈ 1em、西文 ≈ 0.55em，据此估算即可满足“按节点宽度折行/自动加宽”的需求，
 * 比单纯按字符数计算要准得多（`节点名.length` 会把中文当成半个字宽）。
 */

/** 全角 / 中日韩字符判定 */
function isWide(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)
  )
}

/** 宽度系数（单位：em） */
export function textWidthFactor(text: string): number {
  let w = 0
  for (const ch of text) w += isWide(ch) ? 1 : 0.56
  return w
}

/** 估算文本像素宽度 */
export function estimateTextWidth(text: string, fontSize: number): number {
  return textWidthFactor(text) * fontSize
}

/**
 * 按像素宽度折行（保留原有换行符）。
 * 返回的行已可直接用于 <text> 多行渲染。
 */
export function wrapTextByWidth(text: string, maxWidth: number, fontSize: number): string[] {
  const limit = Math.max(1, maxWidth)
  const out: string[] = []
  for (const raw of text.split('\n')) {
    if (raw.length === 0) {
      out.push('')
      continue
    }
    let line = ''
    let lineW = 0
    for (const ch of raw) {
      const cw = (isWide(ch) ? 1 : 0.56) * fontSize
      if (line.length > 0 && lineW + cw > limit) {
        out.push(line)
        line = ch
        lineW = cw
      } else {
        line += ch
        lineW += cw
      }
    }
    if (line.length > 0) out.push(line)
  }
  return out.length > 0 ? out : ['']
}
