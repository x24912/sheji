import { memo, type CSSProperties } from 'react'
import { FONT_FAMILIES, type DiagramSettings, type Node } from '../../types/diagram'
import { resolveStyle, type StyleSkin } from '../../theme/presets'
import { SHADOW_FILTER_ID } from '../../theme/theme'
import {
  DFD_HEADER_H,
  TABLE_HEADER_H,
  connectorCircle,
  cylinderPath,
  dataStoreParts,
  diamondPoints,
  documentPath,
  hexagonPoints,
  labelLayout,
  manualInputPoints,
  parallelogramPoints,
  pentagonPoints,
  pointsToString,
  shapeSpec,
  stickmanParts,
  subprocessBars,
  swimlaneOrientation,
  swimlaneParts
} from '../../theme/shapeRegistry'
import { wrapTextByWidth } from '../../utils/text'

interface ShapeProps {
  node: Node
  settings: DiagramSettings
  selected: boolean
  editing: boolean
}

/** 统一的字体样式（画布与导出保持同一套视觉） */
function fontStyle(settings: DiagramSettings, skin: StyleSkin, size = settings.fontSize): CSSProperties {
  return {
    // 这里必须把字体 key 映射成真正的 font-family 串：
    // 以前直接把 'songti' 这类 key 塞进 CSS，浏览器认不出，选宋体等于没选
    //（而 SVG 导出走的是 FONT_FAMILIES，于是"屏幕雅黑、导出宋体"）。
    fontFamily: FONT_FAMILIES[settings.fontFamily],
    fontSize: size,
    fontWeight: settings.bold === 'bolder' ? 700 : settings.bold === 'bold' ? 600 : 400,
    fill: skin.text,
    userSelect: 'none',
    pointerEvents: 'none'
  }
}

/**
 * 形状上的文字。
 * 换行宽度与锚点都从 shapeRegistry 的 labelLayout 取，
 * 这样画布与 SVG/PNG/drawio 导出的文字位置不会再各算一套。
 */
function TextInShape({
  node,
  settings,
  skin,
  size
}: {
  node: Node
  settings: DiagramSettings
  skin: StyleSkin
  size: number
}): JSX.Element {
  const lay = labelLayout(node.type, node, size)
  const lines = wrapTextByWidth(node.label, lay.maxWidth, size)
  const lineH = size * 1.25
  const shift = lay.anchor === 'middle' ? size * 0.35 : 0
  const startY = lay.cy - ((lines.length - 1) * lineH) / 2 + shift
  const underline = settings.pkUnderline && node.type === 'attribute' && node.data?.pk === true
  return (
    <>
      {lines.map((line, i) => (
        <text
          key={i}
          x={lay.anchor === 'middle' ? lay.cx : lay.startX}
          y={startY + i * lineH}
          textAnchor={lay.anchor === 'middle' ? 'middle' : 'start'}
          style={fontStyle(settings, skin, size)}
          textDecoration={underline ? 'underline' : undefined}
        >
          {line}
        </text>
      ))}
    </>
  )
}

function NodeShapeImpl(props: ShapeProps): JSX.Element {
  const { node, settings, selected, editing } = props
  const { x, y, w, h } = node
  /** 当前图的外观风格（切换风格后 memo 会因 settings 变化而重渲染） */
  const skin = resolveStyle(settings.style)
  const theme = skin.nodeTheme(node.type)
  const spec = shapeSpec(node.type)
  /** 圆角 / 投影都先问皮肤：论文线稿要直角、无投影，现代风则跟随 registry */
  const radius = skin.radiusOf(node.type)
  const shadow = skin.shadowOf(node.type)
  /**
   * 样式覆盖（P1）：属性面板与格式刷写的是 node.style。
   * 缺省时完全走主题，所以旧项目文件的渲染结果一个像素都不会变。
   * 描边宽度只在"用户显式设过"时才覆盖 —— 否则选中态的加粗会被用户样式压掉，
   * 用户就看不到自己选中了什么。
   */
  const st = node.style
  const stroke = selected ? skin.selection : (st?.stroke ?? theme.stroke)
  const strokeW = selected ? 2 : (st?.strokeWidth ?? skin.strokeWidth)
  const common = {
    fill: st?.fill ?? theme.fill,
    stroke,
    strokeWidth: strokeW,
    strokeLinejoin: 'round' as const,
    strokeDasharray: st?.dash,
    filter: shadow ? `url(#${SHADOW_FILTER_ID})` : undefined
  }
  /** 选中光晕：不同形状各用各的轮廓，椭圆形状用椭圆光晕 */
  const halo = selected ? (
    spec.haloEllipse ? (
      <ellipse
        cx={x + w / 2}
        cy={y + h / 2}
        rx={w / 2 + 4}
        ry={h / 2 + 4}
        fill="none"
        stroke={skin.selection}
        strokeOpacity={0.25}
        strokeWidth={5}
        pointerEvents="none"
      />
    ) : (
      <rect
        x={x - 3}
        y={y - 3}
        width={w + 6}
        height={h + 6}
        rx={radius + 2}
        fill="none"
        stroke={skin.selection}
        strokeOpacity={0.25}
        strokeWidth={5}
        pointerEvents="none"
      />
    )
  ) : null

  const shape = (() => {
    switch (spec.kind) {
      case 'rect':
        return <rect x={x} y={y} width={w} height={h} rx={radius} {...common} />
      case 'stadium':
        return <rect x={x} y={y} width={w} height={h} rx={Math.min(w, h) / 2} {...common} />
      case 'ellipse':
        return <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} {...common} />
      case 'diamond':
        return <polygon points={pointsToString(diamondPoints(node))} {...common} />
      case 'parallelogram':
        return <polygon points={pointsToString(parallelogramPoints(node))} {...common} />
      case 'pentagon':
        return <polygon points={pointsToString(pentagonPoints(node))} {...common} />
      case 'hexagon':
        return <polygon points={pointsToString(hexagonPoints(node))} {...common} />
      case 'cylinder':
        // cylinderPath 的 d 已含两段子路径（外轮廓 + 顶盖下半弧），单条 path 即可；
        // 顶盖弧不再单独描边，否则选中态会出现"半截蓝半截灰"的割裂感
        return <path d={cylinderPath(node)} {...common} />
      case 'document':
        return <path d={documentPath(node)} {...common} />
      case 'manualInput':
        return <polygon points={pointsToString(manualInputPoints(node))} {...common} />
      case 'subprocess': {
        // 竖线固定用主题色细描边（不跟随选中态加粗）：外框已经承担了选中反馈，
        // 内线再加粗会让 8px 圆角框看起来像"三层框"
        const bars = subprocessBars(node)
        return (
          <g>
            <rect x={x} y={y} width={w} height={h} rx={radius} {...common} />
            <line x1={bars.leftX} y1={y} x2={bars.leftX} y2={y + h} stroke={theme.stroke} strokeWidth={1} />
            <line x1={bars.rightX} y1={y} x2={bars.rightX} y2={y + h} stroke={theme.stroke} strokeWidth={1} />
          </g>
        )
      }
      case 'connector': {
        // 连接点：只有一个居中小圆，几何全交给 registry，避免半径算法与导出各写一份
        const c = connectorCircle(node)
        return <circle cx={c.cx} cy={c.cy} r={c.r} {...common} />
      }
      case 'boundary':
        return (
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            rx={radius}
            fill={skin.boundaryFill}
            stroke={stroke}
            strokeWidth={strokeW}
            strokeDasharray="7 5"
          />
        )
      case 'swimlane': {
        /**
         * 泳道（P2）：外框 + 标题条。
         *
         * 几何取自 shapeRegistry.swimlaneParts、底色取自皮肤（skin.swimlaneHeader），
         * 与 SVG / drawio 导出是同一份契约 —— 三处各写一份的话，
         * 标题条厚度或底色迟早会漂（这正是 shapeRegistry 存在的理由）。
         */
        const parts = swimlaneParts(node, swimlaneOrientation(node.type))
        return (
          <g>
            <rect x={x} y={y} width={w} height={h} rx={radius} fill={theme.fill} stroke={stroke} strokeWidth={strokeW} />
            <rect
              x={parts.header.x}
              y={parts.header.y}
              width={parts.header.w}
              height={parts.header.h}
              rx={radius}
              fill={skin.swimlaneHeader}
              stroke={stroke}
              strokeWidth={strokeW}
            />
          </g>
        )
      }
      case 'stickman': {
        // 标准 UML 小人：头 + 躯干 + 双臂 + 双腿
        const p = stickmanParts(node)
        const lineStyle = {
          fill: 'none',
          stroke,
          strokeWidth: strokeW,
          strokeLinecap: 'round' as const,
          strokeLinejoin: 'round' as const
        }
        return (
          <g>
            <circle cx={p.headCx} cy={p.headCy} r={p.headR} fill={theme.fill} stroke={stroke} strokeWidth={strokeW} />
            <line x1={p.headCx} y1={p.bodyTop} x2={p.headCx} y2={p.bodyBottom} {...lineStyle} />
            <line x1={x + w * 0.2} y1={p.armY} x2={x + w * 0.8} y2={p.armY} {...lineStyle} />
            <line x1={p.headCx} y1={p.bodyBottom} x2={p.legLeftX} y2={p.bottomY} {...lineStyle} />
            <line x1={p.headCx} y1={p.bodyBottom} x2={p.legRightX} y2={p.bottomY} {...lineStyle} />
          </g>
        )
      }
      case 'table': {
        // ERD 表格：圆角卡片 + 表头 + 斑马纹字段行 + PK/FK 标记
        // 表头/斑马纹/标记的画法都走皮肤：现代风=渐变表头+彩标，
        // 论文线稿=白底黑线表头+纯文字 PK/FK（见 theme/presets.ts）
        const fields = (node.data?.fields ?? []) as Array<{ name: string; type: string; pk: boolean; fk: boolean }>
        const headerH = TABLE_HEADER_H
        const showType = settings.showFieldType
        const showMark = settings.showIndexMark
        const chipW = 26
        const chipH = Math.max(14, Math.min(18, settings.rowH - 6))
        const gradId = `tbl-head-${node.id}`
        const fieldFont = FONT_FAMILIES[settings.fontFamily]
        const tbl = skin.table
        /** 表头只圆上面两个角（下面的角要贴住表身，圆了会露出白缺口） */
        const headerPath =
          radius > 0
            ? `M ${x} ${y + radius} Q ${x} ${y} ${x + radius} ${y} L ${x + w - radius} ${y} Q ${x + w} ${y} ${x + w} ${y + radius} L ${x + w} ${y + headerH} L ${x} ${y + headerH} Z`
            : `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + headerH} L ${x} ${y + headerH} Z`
        return (
          <g>
            {tbl.headerFill === null && (
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor={theme.accent} />
                  <stop offset="100%" stopColor={theme.accentTo} />
                </linearGradient>
              </defs>
            )}
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              rx={radius}
              fill="#ffffff"
              stroke={stroke}
              strokeWidth={strokeW}
              filter={shadow ? `url(#${SHADOW_FILTER_ID})` : undefined}
            />
            {tbl.zebra &&
              fields.map((_, i) =>
                i % 2 === 1 ? (
                  <rect
                    key={i}
                    x={x + 1}
                    y={y + headerH + i * settings.rowH}
                    width={w - 2}
                    height={settings.rowH}
                    fill={tbl.zebra!}
                  />
                ) : null
              )}
            <path d={headerPath} fill={tbl.headerFill ?? `url(#${gradId})`} />
            {tbl.headerLine && (
              <line x1={x} y1={y + headerH} x2={x + w} y2={y + headerH} stroke={tbl.headerLine} strokeWidth={1} />
            )}
            <text
              x={x + 10}
              y={y + 19}
              fontSize={settings.fontSize}
              fontWeight={600}
              fill={tbl.headerText}
              fontFamily={fieldFont}
              style={{ pointerEvents: 'none' }}
            >
              {node.label}
            </text>
            {fields.map((f, i) => {
              const fy = y + headerH + i * settings.rowH
              const fcy = fy + settings.rowH / 2
              const mark = f.pk ? tbl.pk : tbl.fk
              return (
                <g key={i}>
                  <line x1={x} y1={fy} x2={x + w} y2={fy} stroke={tbl.divider} strokeWidth={0.8} />
                  <text
                    x={x + 10}
                    y={fcy + settings.fontSize * 0.35}
                    fontSize={settings.fontSize - 1}
                    fill={skin.text}
                    fontFamily={fieldFont}
                    textDecoration={settings.pkUnderline && f.pk ? 'underline' : undefined}
                    style={{ pointerEvents: 'none' }}
                  >
                    {f.name}
                  </text>
                  {showType && (
                    <text
                      x={x + w - 10 - (showMark && (f.pk || f.fk) ? chipW + 8 : 0)}
                      y={fcy + (settings.fontSize - 2) * 0.35}
                      textAnchor="end"
                      fontSize={settings.fontSize - 2}
                      fill={skin.muted}
                      fontFamily={fieldFont}
                      style={{ pointerEvents: 'none' }}
                    >
                      {f.type}
                    </text>
                  )}
                  {showMark && (f.pk || f.fk) && tbl.mark !== 'none' && (
                    <g>
                      {tbl.mark === 'chip' && (
                        <rect
                          x={x + w - 10 - chipW}
                          y={fcy - chipH / 2}
                          width={chipW}
                          height={chipH}
                          rx={chipH / 2}
                          fill={mark.fill}
                        />
                      )}
                      <text
                        x={x + w - 10 - chipW / 2}
                        y={fcy + 3}
                        textAnchor="middle"
                        fontSize={settings.fontSize - 3}
                        fontWeight={700}
                        fill={mark.text}
                        style={{ pointerEvents: 'none' }}
                      >
                        {f.pk ? 'PK' : 'FK'}
                      </text>
                    </g>
                  )}
                </g>
              )
            })}
          </g>
        )
      }
      case 'dfdProcess': {
        /**
         * 数据流图：处理框。
         * 编号写在顶部表头（教材标准画法），处理名写在表头下方的正文区
         * —— 名称的排布交给 labelLayout 的 dfdProcess 分支，画布与导出同一套。
         */
        const code = node.data?.code
        const fieldFont = FONT_FAMILIES[settings.fontFamily]
        return (
          <g>
            <rect x={x} y={y} width={w} height={h} rx={radius} {...common} />
            {code ? (
              <>
                <line
                  x1={x}
                  y1={y + DFD_HEADER_H}
                  x2={x + w}
                  y2={y + DFD_HEADER_H}
                  stroke={theme.stroke}
                  strokeWidth={1}
                />
                <text
                  x={x + 8}
                  y={y + DFD_HEADER_H / 2 + 4}
                  fontSize={Math.max(9, settings.fontSize - 1)}
                  fontWeight={700}
                  fill={skin.text}
                  fontFamily={fieldFont}
                  style={{ pointerEvents: 'none' }}
                >
                  {code}
                </text>
              </>
            ) : null}
          </g>
        )
      }
      case 'dataStore': {
        // 数据流图：数据存储。左侧编号格 + 右侧名称区（名称由 TextInShape 渲染）
        const code = node.data?.code
        const parts = dataStoreParts(node)
        const fieldFont = FONT_FAMILIES[settings.fontFamily]
        return (
          <g>
            <rect x={x} y={y} width={w} height={h} rx={radius} {...common} />
            <line
              x1={parts.code.x + parts.code.w}
              y1={y}
              x2={parts.code.x + parts.code.w}
              y2={y + h}
              stroke={theme.stroke}
              strokeWidth={1}
            />
            {code ? (
              <text
                x={parts.code.x + parts.code.w / 2}
                y={y + h / 2 + settings.fontSize * 0.35}
                textAnchor="middle"
                fontSize={Math.max(9, settings.fontSize - 1)}
                fontWeight={700}
                fill={skin.text}
                fontFamily={fieldFont}
                style={{ pointerEvents: 'none' }}
              >
                {code}
              </text>
            ) : null}
          </g>
        )
      }
      case 'none':
        return null
      default:
        return <rect x={x} y={y} width={w} height={h} rx={radius} {...common} />
    }
  })()

  const text = (() => {
    if (spec.kind === 'table') return null // 表格文字已在 shape 内渲染
    if (spec.kind === 'stickman') {
      // 角色名画在图形下方
      return (
        <text x={x + w / 2} y={y + h + 14} textAnchor="middle" style={fontStyle(settings, skin)}>
          {node.label}
        </text>
      )
    }
    if (spec.kind === 'boundary') {
      // 系统标题贴左上角
      return (
        <text
          x={x + 12}
          y={y + 18}
          style={{ ...fontStyle(settings, skin, settings.fontSize + 2), fontWeight: 600 }}
        >
          {node.label}
        </text>
      )
    }
    if (spec.kind === 'none') {
      return (
        <text x={x} y={y + 14} textAnchor="start" style={fontStyle(settings, skin)}>
          {node.label}
        </text>
      )
    }
    // 属性（字段名）字号小一号，避免拥挤
    const size = node.type === 'attribute' ? settings.fontSize - 1 : settings.fontSize
    return <TextInShape node={node} settings={settings} skin={skin} size={size} />
  })()

  return (
    <g
      data-node-id={node.id}
      className={`node ${selected ? 'selected' : ''} ${editing ? 'editing' : ''}`}
      style={{ cursor: editing ? 'text' : 'move' }}
    >
      {halo}
      {shape}
      {text}
    </g>
  )
}

/** memo：拖动时只有被移动的节点重渲染，避免整图卡顿 */
export default memo(NodeShapeImpl)
