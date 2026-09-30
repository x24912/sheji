import { useMemo } from 'react'
import type { Node } from '../../types/diagram'

/**
 * 小地图（P1）：右下角的缩略总览 + 当前位置指示。
 *
 * 为什么需要它：论文级的 E-R 总图动辄 3000×3500 像素，放大到能看清字的程度后，
 * 屏幕上只剩十几个节点，用户很容易"迷路"——不知道当前看的是整张图的哪一块、
 * 也不知道往哪个方向拖能找到自己要改的地方。小地图把这层空间感补回来。
 *
 * 只画节点矩形、不画连线：这个尺寸（约 170px 宽）下连线会糊成一片，
 * 反而看不清结构；节点的疏密分布已经足够提供"我在哪"的信息了。
 */

interface Props {
  nodes: Node[]
  /** 当前视口在世界坐标里的矩形 */
  view: { x: number; y: number; w: number; h: number }
  /** 点击小地图 → 把视口中心移到该世界坐标 */
  onJump: (worldX: number, worldY: number) => void
}

const MAP_W = 176
const MAP_H = 124
const PAD = 6

export default function Minimap({ nodes, view, onJump }: Props): JSX.Element | null {
  const visible = useMemo(() => nodes.filter((n) => !n.hidden), [nodes])

  /** 世界 → 小地图的映射：内容与视口一起纳入包围盒，保证视口框始终可见 */
  const map = useMemo(() => {
    if (visible.length === 0) return null
    let x0 = view.x
    let y0 = view.y
    let x1 = view.x + view.w
    let y1 = view.y + view.h
    for (const n of visible) {
      x0 = Math.min(x0, n.x)
      y0 = Math.min(y0, n.y)
      x1 = Math.max(x1, n.x + n.w)
      y1 = Math.max(y1, n.y + n.h)
    }
    const bw = Math.max(1, x1 - x0)
    const bh = Math.max(1, y1 - y0)
    // 等比缩放（取较小的一边），否则缩略图会被拉变形、看不出真实布局
    const k = Math.min((MAP_W - PAD * 2) / bw, (MAP_H - PAD * 2) / bh)
    const ox = PAD + ((MAP_W - PAD * 2) - bw * k) / 2
    const oy = PAD + ((MAP_H - PAD * 2) - bh * k) / 2
    return { k, x0, y0, ox, oy }
  }, [visible, view])

  if (!map) return null
  const px = (x: number): number => (x - map.x0) * map.k + map.ox
  const py = (y: number): number => (y - map.y0) * map.k + map.oy

  return (
    <div
      data-minimap="true"
      style={wrapStyle}
      title="点击小地图可跳转到该位置"
      onPointerDown={(e) => {
        // 点击即跳转：把视口中心移到点击处对应的世界坐标
        const r = e.currentTarget.getBoundingClientRect()
        const wx = (e.clientX - r.left - map.ox) / map.k + map.x0
        const wy = (e.clientY - r.top - map.oy) / map.k + map.y0
        onJump(wx, wy)
      }}
    >
      <svg width={MAP_W} height={MAP_H} style={{ display: 'block' }}>
        <rect x={0} y={0} width={MAP_W} height={MAP_H} fill="#f8fafc" />
        {visible.map((n) => (
          <rect
            key={n.id}
            x={px(n.x)}
            y={py(n.y)}
            width={Math.max(1.5, n.w * map.k)}
            height={Math.max(1.5, n.h * map.k)}
            rx={1}
            fill="#cbd5e1"
          />
        ))}
        <rect
          x={px(view.x)}
          y={py(view.y)}
          width={Math.max(2, view.w * map.k)}
          height={Math.max(2, view.h * map.k)}
          fill="rgba(26,115,232,0.12)"
          stroke="#1a73e8"
          strokeWidth={1.2}
        />
      </svg>
    </div>
  )
}

const wrapStyle: React.CSSProperties = {
  position: 'absolute',
  right: 12,
  bottom: 52,
  border: '1px solid #dfe4ea',
  borderRadius: 8,
  overflow: 'hidden',
  background: '#fff',
  boxShadow: '0 3px 12px rgba(15,23,42,0.12)',
  cursor: 'crosshair',
  zIndex: 15
}
