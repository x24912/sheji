import { memo } from 'react'
import type { DiagramSettings, Edge } from '../../types/diagram'
import { EDGE_COLOR, SELECT_COLOR } from '../../theme/theme'
import { pathCurve, pathD, pathStraight, type Pt } from '../../utils/geom'

export interface LabelBox {
  /** 标签中心点 */
  x: number
  y: number
  w: number
  h: number
}

interface EdgeShapeProps {
  edge: Edge
  /** 已经过避障与边界裁剪的路径点 */
  points: Pt[]
  /** 已经过碰撞消解的标签落点（无标签时为 undefined） */
  label: string | undefined
  labelBox: LabelBox | undefined
  settings: DiagramSettings
  selected: boolean
}

function EdgeShapeImpl(props: EdgeShapeProps): JSX.Element {
  const { edge, points, label, labelBox, settings, selected } = props

  // 走线方式：直线 / 曲线只把两个边界交点交给对应的 path 生成器；
  // 正交（缺省）仍用拐点磨圆的折线，保持 v0.7 的观感不变。
  const routing = edge.routing ?? 'orthogonal'
  const d =
    routing === 'straight'
      ? pathStraight(points)
      : routing === 'curved'
        ? pathCurve(points)
        : pathD(points, 10)
  const isDashed = edge.dashed || edge.branch === 'include' || edge.branch === 'extend'
  const color = selected ? SELECT_COLOR : EDGE_COLOR
  const strokeW = selected ? 2.2 : 1.4

  return (
    <g data-edge-id={edge.id} className={`edge ${selected ? 'selected' : ''}`} style={{ cursor: 'pointer' }}>
      {/* 透明加粗线：扩大点击 / 选中热区，细线也好点中 */}
      <path d={d} fill="none" stroke="transparent" strokeWidth={12} />
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={strokeW}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={isDashed ? '6 5' : undefined}
        markerEnd={isDashed ? 'url(#arrowhead)' : undefined}
      />
      {label && labelBox && (
        <g transform={`translate(${labelBox.x}, ${labelBox.y})`} pointerEvents="none">
          <rect
            x={-labelBox.w / 2}
            y={-labelBox.h / 2}
            width={labelBox.w}
            height={labelBox.h}
            rx={labelBox.h / 2}
            fill="#ffffff"
            fillOpacity={0.96}
            stroke="#e2e8f0"
            strokeWidth={0.8}
          />
          <text
            textAnchor="middle"
            dominantBaseline="central"
            style={{
              fontSize: Math.max(9, settings.fontSize - 1),
              fontFamily: settings.fontFamily === 'default' ? undefined : settings.fontFamily,
              fontWeight: 500,
              fill: '#475569'
            }}
          >
            {label}
          </text>
        </g>
      )}
    </g>
  )
}

/** memo：拖动节点时未受影响的边不重渲染 */
export default memo(EdgeShapeImpl)
