/**
 * 画布标尺（P1）。
 *
 * 存在的理由是"对齐到具体像素"这类需求：小地图解决"我在哪"，
 * 标尺解决"两个东西到底差多少"。论文插图里经常要把两个框对齐到同一个 x，
 * 有了刻度就能直接读出来，而不是靠拖到参考线弹出来试。
 *
 * 刻度采用"1/2/5×10ⁿ"的整步长（nice step）而不是固定像素间隔：
 * 固定间隔在放大到 400% 时数字会挤成一团，缩小到 20% 时又会稀疏得读不出坐标。
 */

interface Props {
  /** 横轴：世界 x=0 对应的屏幕像素 */
  originX: number
  /** 纵轴：世界 y=0 对应的屏幕像素 */
  originY: number
  scale: number
  width: number
  height: number
  /** 当前指针位置（屏幕像素），用于画位置指示线；无指针时不画 */
  cursor?: { x: number; y: number } | null
}

const THICK = 18
/** 刻度标签至少占这么宽，避免数字互相压字 */
const MIN_LABEL_PX = 46

/** 选一个"好看的"步长：让相邻刻度在屏幕上至少隔开 minPx 像素 */
export function niceStep(scale: number, minPx: number): number {
  const raw = minPx / (scale > 0 ? scale : 1)
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  for (const m of [1, 2, 5, 10]) {
    if (mag * m >= raw) return mag * m
  }
  return mag * 10
}

export default function Ruler({ originX, originY, scale, width, height, cursor }: Props): JSX.Element {
  const step = niceStep(scale, MIN_LABEL_PX)

  const ticksX: Array<{ px: number; label: number }> = []
  const ticksY: Array<{ px: number; label: number }> = []
  // 从视口左上角开始，向前后各取一格余量，保证边缘不会出现"半截刻度"
  const startWorldX = Math.floor(-originX / scale / step) * step
  for (let v = startWorldX; originX + v * scale < width; v += step) {
    const px = originX + v * scale
    if (px >= THICK - 1) ticksX.push({ px, label: Math.round(v) })
  }
  const startWorldY = Math.floor(-originY / scale / step) * step
  for (let v = startWorldY; originY + v * scale < height; v += step) {
    const py = originY + v * scale
    if (py >= THICK - 1) ticksY.push({ px: py, label: Math.round(v) })
  }

  return (
    <>
      {/* 横向标尺 */}
      <svg width={width} height={THICK} style={rulerBase}>
        <rect x={0} y={0} width={width} height={THICK} fill="rgba(248,250,252,0.94)" />
        <line x1={0} y1={THICK - 0.5} x2={width} y2={THICK - 0.5} stroke="#e2e8f0" />
        {ticksX.map((t) => (
          <g key={t.px}>
            <line x1={t.px} y1={THICK - 6} x2={t.px} y2={THICK} stroke="#cbd5e1" />
            <text x={t.px + 3} y={11} fontSize={9} fill="#94a3b8">
              {t.label}
            </text>
          </g>
        ))}
        {cursor && <line x1={cursor.x} y1={0} x2={cursor.x} y2={THICK} stroke="#1a73e8" />}
      </svg>
      {/* 纵向标尺 */}
      <svg width={THICK} height={height} style={{ ...rulerBase, top: THICK, left: 0 }}>
        <rect x={0} y={0} width={THICK} height={height} fill="rgba(248,250,252,0.94)" />
        <line x1={THICK - 0.5} y1={0} x2={THICK - 0.5} y2={height} stroke="#e2e8f0" />
        {ticksY.map((t) => (
          <g key={t.px}>
            <line x1={THICK - 6} y1={t.px} x2={THICK} y2={t.px} stroke="#cbd5e1" />
            {/* 纵向数字旋转 90°：横排会互相压字，这是标尺的通用做法 */}
            <text
              x={11}
              y={t.px + 3}
              fontSize={9}
              fill="#94a3b8"
              transform={`rotate(-90 11 ${t.px + 3})`}
              textAnchor="end"
            >
              {t.label}
            </text>
          </g>
        ))}
        {cursor && <line x1={0} y1={cursor.y} x2={THICK} y2={cursor.y} stroke="#1a73e8" />}
      </svg>
    </>
  )
}

const rulerBase: React.CSSProperties = {
  position: 'absolute',
  left: 0,
  top: 0,
  pointerEvents: 'none',
  zIndex: 14
}
