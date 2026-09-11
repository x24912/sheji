import { memo } from 'react'
import type { DiagramSettings, Edge, Node } from '../../types/diagram'
import { EDGE_COLOR, SELECT_COLOR } from '../../theme/theme'
import { autoDirection, edgePath, pathD } from '../../utils/geom'
import { estimateTextWidth } from '../../utils/text'

interface EdgeShapeProps {
  edge: Edge
  from: Node
  to: Node
  settings: DiagramSettings
  selected: boolean
}

function EdgeShapeImpl(props: EdgeShapeProps): JSX.Element {
  const { edge, from, to, settings, selected } = props
  const fromDir = edge.direction?.from === 'auto' || !edge.direction ? autoDirection(from, to) : edge.direction.from
  const toDir = edge.direction?.to === 'auto' || !edge.direction ? autoDirection(to, from) : edge.direction.to

  const points = edgePath(from, to, fromDir, toDir)
  // 拐点磨圆，正交连线看起来更柔和
  const d = pathD(points, 10)

  const mid = points[Math.floor(points.length / 2)]
  const isDashed = edge.dashed || edge.branch === 'include' || edge.branch === 'extend'

  const label = edge.cardinality ?? edge.label ?? edge.branch
  const color = selected ? SELECT_COLOR : EDGE_COLOR
  const strokeW = selected ? 2.2 : 1.4

  // 标签底衬按文字实际宽度自适应（旧实现固定 48px，长标签会溢出、短标签留白过多）
  const labelSize = Math.max(9, settings.fontSize - 1)
  const pillW = label ? Math.max(22, estimateTextWidth(label, labelSize) + 14) : 0
  const pillH = labelSize + 9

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
      {label && (
        <g transform={`translate(${mid.x}, ${mid.y})`} pointerEvents="none">
          <rect
            x={-pillW / 2}
            y={-pillH / 2}
            width={pillW}
            height={pillH}
            rx={pillH / 2}
            fill="#ffffff"
            fillOpacity={0.96}
            stroke="#e2e8f0"
            strokeWidth={0.8}
          />
          <text
            textAnchor="middle"
            dominantBaseline="central"
            style={{
              fontSize: labelSize,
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
