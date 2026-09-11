/** SVG 字符串 → PNG Blob（2x 高清渲染，白色背景） */

export async function svgToPng(svg: string, scale = 2): Promise<Blob> {
  // 用 data: URL 而非 blob:，避免依赖 CSP 的 img-src blob: 放通（更稳且无需 revoke）
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  const img = new Image()
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error('SVG 图片加载失败'))
    img.src = url
  })
  // 超大图自动降倍率：超过 canvas 尺寸上限会静默产出空白图
  const MAX_SIDE = 12000
  const longest = Math.max(img.naturalWidth, img.naturalHeight) || 1
  const effectiveScale = Math.max(0.2, Math.min(scale, MAX_SIDE / longest))
  const width = Math.max(1, Math.ceil(img.naturalWidth * effectiveScale))
  const height = Math.max(1, Math.ceil(img.naturalHeight * effectiveScale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布上下文')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(img, 0, 0, width, height)
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b)
      else reject(new Error('PNG 编码失败'))
    }, 'image/png')
  })
}

/** 触发浏览器下载（Electron 中也可用） */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
