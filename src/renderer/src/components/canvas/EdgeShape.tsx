import { memo } from 'react'
import { FONT_FAMILIES, type DiagramSettings, type Edge } from '../../types/diagram'
import { resolveStyle } from '../../theme/presets'
import { edgeArrowOf, edgeDashedOf, pathCurve, pathD, pathStraight, type Pt } from '../../utils/geom'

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
  /**
   * 线型与箭头都走 geom 里的判定函数（画布 / SVG / drawio 三处共用同一份规则）。
   *
   * 这里修掉一个 v0.8 及以前的老毛病：只有虚线连线才挂 `marker-end`，
   * **实线连线根本没有箭头** —— 手绘流程图缺了它就不成立。
   * 缺省规则保持兼容（没写 arrow 字段的旧边只有原本是虚线的才带箭头），
   * 所以打开旧项目文件观感不变，新画的线才带箭头。
   */
  const isDashed = edgeDashedOf(edge)
  const arrow = edgeArrowOf(edge)
  const skin = resolveStyle(settings.style)
  const color = selected ? skin.selection : skin.edge
  const strokeW = selected ? 2.2 : skin.edgeWidth
  const headId = selected ? 'arrowheadSel' : 'arrowhead'
  const tailId = selected ? 'arrowtailSel' : 'arrowtail'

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
        markerEnd={arrow === 'end' || arrow === 'both' ? `url(#${headId})` : undefined}
        markerStart={arrow === 'start' || arrow === 'both' ? `url(#${tailId})` : undefined}
      />
      {label && labelBox && (
        <g transform={`translate(${labelBox.x}, ${labelBox.y})`} pointerEvents="none">
          <rect
            x={-labelBox.w / 2}
            y={-labelBox.h / 2}
            width={labelBox.w}
            height={labelBox.h}
            rx={skin.label.radius === 'half' ? labelBox.h / 2 : skin.label.radius}
            fill={skin.label.bg}
            fillOpacity={0.96}
            stroke={skin.label.border ?? 'none'}
            strokeWidth={skin.label.border ? 0.8 : 0}
          />
          <text
            textAnchor="middle"
            dominantBaseline="central"
            style={{
              fontSize: Math.max(9, settings.fontSize - 1),
              fontFamily: FONT_FAMILIES[settings.fontFamily],
              fontWeight: 500,
              fill: skin.label.text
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
