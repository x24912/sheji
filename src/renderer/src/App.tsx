import { useCallback, useEffect, useMemo, useState } from 'react'
import { nanoid } from 'nanoid'
import Canvas from './components/canvas/Canvas'
import InputPanel, { EMPTY_INPUTS, type Inputs } from './components/panels/InputPanel'
import SettingsPanel from './components/panels/SettingsPanel'
import SettingsModal from './components/panels/SettingsModal'
import AiModal from './components/panels/AiModal'
import ShapeLibrary from './components/panels/ShapeLibrary'
import type { ShapeDef } from './components/panels/shapeDefs'
import { useDiagramStore, flushAutoSave, markAutoSaved } from './store/useDiagramStore'
import { applyGenerateMode, type MergeMode } from './store/mergeDiagram'
import { clearAutoSave, formatSavedAt, hasContent, readAutoSave } from './store/autoSave'
import { parseSql, type Table } from './parsers/sqlParser'
import { mergeRelationships } from './parsers/relationParser'
import { generateErTotal } from './generators/erTotalGenerator'
import { generateErSingle } from './generators/erSingleGenerator'
import { generateErd } from './generators/erdGenerator'
import { generateStructure } from './generators/structureGenerator'
import { generateUsecase } from './generators/usecaseGenerator'
import { generateFlowchart } from './generators/flowchartGenerator'
import { generateDfd0, generateDfd1, generateDfdTop } from './generators/dfdGenerator'
import { parseDfd } from './parsers/dfdParser'
import { instantiateTemplate } from './generators/flowTemplates'
import { diagramToSvg } from './export/svgExport'
import { diagramToDrawio } from './export/drawioExport'
import { svgToPng } from './export/pngExport'
import { DEFAULT_SETTINGS, type DiagramKind, type DiagramSettings, type EdgeDirection } from './types/diagram'

const KINDS: Array<{ key: DiagramKind; label: string }> = [
  { key: 'erTotal', label: 'ER总图' },
  { key: 'erSingle', label: 'ER图' },
  { key: 'erd', label: 'ERD图' },
  { key: 'structure', label: '功能结构图' },
  { key: 'usecase', label: '用例图' },
  { key: 'flowchart', label: '流程图' },
  { key: 'dfdTop', label: '顶层DFD' },
  { key: 'dfd0', label: '0层DFD' },
  { key: 'dfd1', label: '1层DFD' }
]

export default function App(): JSX.Element {
  const activeKind = useDiagramStore((s) => s.activeKind)
  const setActiveKind = useDiagramStore((s) => s.setActiveKind)
  const replaceDiagram = useDiagramStore((s) => s.replaceDiagram)
  const undo = useDiagramStore((s) => s.undo)
  const redo = useDiagramStore((s) => s.redo)
  const resetAll = useDiagramStore((s) => s.resetAll)
  const canUndo = useDiagramStore((s) => s.past.length > 0)
  const canRedo = useDiagramStore((s) => s.future.length > 0)

  const [inputs, setInputs] = useState<Inputs>({ ...EMPTY_INPUTS })
  const [tables, setTables] = useState<Table[]>([])
  const [selectedTable, setSelectedTable] = useState('')
  const [fitSignal, setFitSignal] = useState(0)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [showAi, setShowAi] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [connectDirs, setConnectDirs] = useState<{ from: EdgeDirection; to: EdgeDirection }>({
    from: 'auto',
    to: 'auto'
  })
  /** 崩溃恢复提示：有未保存快照时才出现 */
  const [recover, setRecover] = useState<{ savedAt: number } | null>(null)
  /** 生成方式：默认增量合并，保住手工改过的文字与摆好的位置 */
  const [mergeMode, setMergeMode] = useState<MergeMode>('merge')
  /** 左栏页签：数据源（原有输入）/ 图形库 */
  const [leftTab, setLeftTab] = useState<'source' | 'shapes'>('source')
  /** 图形库里选中的"待放置"形状 */
  const [pendingShape, setPendingShape] = useState<ShapeDef | null>(null)

  // ---- 崩溃恢复：启动时看看有没有自动保存的快照 ----
  useEffect(() => {
    const snap = readAutoSave()
    if (hasContent(snap)) setRecover({ savedAt: snap?.savedAt ?? 0 })
  }, [])

  // ---- 关闭/刷新前把最新内容落盘，避免"刚画的还没到自动保存间隔就关了" ----
  useEffect(() => {
    const onBeforeUnload = (): void => {
      flushAutoSave()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  const patchInputs = useCallback((patch: Partial<Inputs>): void => {
    setInputs((prev) => ({ ...prev, ...patch }))
  }, [])

  /**
   * 读取某张图的参数：直接取 store 当前值而不是订阅整张图。
   * 这样拖拽节点（每帧都改 diagrams）不会连带把工具栏/左侧输入区一起重渲染。
   */
  const settingsOf = useCallback((kind: DiagramKind): DiagramSettings => {
    return useDiagramStore.getState().diagrams[kind]?.settings ?? DEFAULT_SETTINGS
  }, [])

  /** 生成当前图（默认增量合并，保住手工改过的文字与位置） */
  const doGenerate = useCallback(
    (kind: DiagramKind, mode: MergeMode = 'merge'): void => {
      const settings = settingsOf(kind)
      /** 拿当前图作为合并基准，并落库 + 提示 */
      const commitGenerated = (fresh: import('./types/diagram').Diagram, hint?: string): void => {
        const prev = useDiagramStore.getState().diagrams[kind]
        const { diagram, summary } = applyGenerateMode(prev, fresh, mode)
        replaceDiagram(diagram)
        setStatus({ ok: true, text: hint ? `${summary}　${hint}` : summary })
      }
      try {
        if (kind === 'erTotal' || kind === 'erSingle' || kind === 'erd') {
          const parsed = parseSql(inputs.sql)
          if (parsed.tables.length === 0) {
            setStatus({ ok: false, text: parsed.errors[0]?.message ?? '请输入建表 SQL' })
            return
          }
          setTables(parsed.tables)
          // 之前选中的表可能已不在新 SQL 中：此时回落到第一张表，
          // 否则 generateErSingle 会生成一张空图但状态仍显示“已生成”
          const picked =
            selectedTable && parsed.tables.some((t) => t.name === selectedTable)
              ? selectedTable
              : parsed.tables[0].name
          if (picked !== selectedTable) setSelectedTable(picked)
          const rel = mergeRelationships(parsed.tables, inputs.rel, { autoInfer: settings.autoInferFk })
          const errText = rel.errors.slice(0, 2).join('；')
          const hint = errText ? `提示：${errText}` : undefined
          if (kind === 'erTotal') {
            commitGenerated(
              generateErTotal({ tables: parsed.tables, relationships: rel.relationships, settings, title: 'E-R 总图' }),
              hint
            )
          } else if (kind === 'erd') {
            commitGenerated(
              generateErd({ tables: parsed.tables, relationships: rel.relationships, settings, title: 'ERD 表关系图' }),
              hint
            )
          } else {
            commitGenerated(
              generateErSingle({
                tables: parsed.tables,
                relationships: rel.relationships,
                settings,
                tableName: picked,
                title: `分 E-R 图：${picked}`
              }),
              hint
            )
          }
        } else if (kind === 'structure') {
          if (!inputs.structure.trim()) {
            setStatus({ ok: false, text: '请输入功能结构文本' })
            return
          }
          commitGenerated(generateStructure({ text: inputs.structure, settings }))
        } else if (kind === 'usecase') {
          if (!inputs.usecase.trim()) {
            setStatus({ ok: false, text: '请输入角色用例文本' })
            return
          }
          commitGenerated(
            generateUsecase({
              text: inputs.usecase,
              settings,
              roleMode: inputs.usecaseRoleMode,
              systemTitle: inputs.systemTitle || '系统'
            })
          )
        } else if (kind === 'flowchart') {
          if (!inputs.flowchart.trim()) {
            setStatus({ ok: false, text: '请输入流程文本' })
            return
          }
          commitGenerated(generateFlowchart({ text: inputs.flowchart, settings }))
        } else if (kind === 'dfdTop' || kind === 'dfd0' || kind === 'dfd1') {
          const text = kind === 'dfdTop' ? inputs.dfdTop : kind === 'dfd0' ? inputs.dfd0 : inputs.dfd1
          if (!text.trim()) {
            setStatus({ ok: false, text: '请输入数据流图文本' })
            return
          }
          const spec = parseDfd(text)
          const res =
            kind === 'dfdTop'
              ? generateDfdTop({ spec, settings })
              : kind === 'dfd0'
                ? generateDfd0({ spec, settings })
                : generateDfd1({ spec, settings })
          if (res.diagram.nodes.length === 0) {
            setStatus({ ok: false, text: spec.errors[0] ?? '没有解析到可生成的外部实体 / 处理 / 数据存储' })
            return
          }
          // 解析提示与"端点找不到"的警告合并成一句，不弹窗打断操作
          const hint = spec.errors[0] ?? res.warnings[0]
          commitGenerated(res.diagram, hint)
        }
        setFitSignal((v) => v + 1)
      } catch (e) {
        setStatus({ ok: false, text: `生成失败：${(e as Error).message}` })
      }
    },
    [inputs, replaceDiagram, selectedTable, settingsOf]
  )

  /** 切换图类型：erSingle 时自动用当前表重生成 */
  const switchKind = useCallback(
    (kind: DiagramKind): void => {
      setActiveKind(kind)
      // 注意：setActiveKind 是异步的，这里必须用切换后的目标图参数，
      // 否则会把上一张图的实体尺寸等参数写进新图
      const settings = settingsOf(kind)
      if (kind === 'erSingle' && tables.length > 0) {
        const name = selectedTable && tables.some((t) => t.name === selectedTable) ? selectedTable : tables[0].name
        const rel = mergeRelationships(tables, inputs.rel, { autoInfer: settings.autoInferFk })
        replaceDiagram(
          generateErSingle({
            tables,
            relationships: rel.relationships,
            settings,
            tableName: name,
            title: `分 E-R 图：${name}`
          })
        )
        setFitSignal((v) => v + 1)
      }
    },
    [inputs.rel, replaceDiagram, selectedTable, setActiveKind, settingsOf, tables]
  )

  /** 「分 E-R 图」下拉换表 */
  const handleSelectTable = useCallback(
    (name: string): void => {
      setSelectedTable(name)
      if (tables.length === 0) return
      const rel = mergeRelationships(tables, inputs.rel, { autoInfer: settingsOf('erSingle').autoInferFk })
      replaceDiagram(
        generateErSingle({
          tables,
          relationships: rel.relationships,
          settings: settingsOf('erSingle'),
          tableName: name,
          title: `分 E-R 图：${name}`
        })
      )
      setFitSignal((v) => v + 1)
    },
    [inputs.rel, replaceDiagram, settingsOf, tables]
  )

  /** 导出当前图为 SVG/PNG/drawio */
  const exportImage = useCallback(
    async (fmt: 'svg' | 'png' | 'drawio'): Promise<void> => {
      const st = useDiagramStore.getState()
      const d = st.diagrams[st.activeKind]
      if (!d || d.nodes.length === 0) {
        setStatus({ ok: false, text: '画布为空，请先生成图形' })
        return
      }
      if (!window.api) {
        setStatus({ ok: false, text: '文件接口不可用（预加载脚本未生效），无法导出' })
        return
      }
      const base = d.title.replace(/[\\/:*?"<>|]/g, '_')
      /** 写盘失败与“用户取消”必须区分，否则磁盘满/无权限时会误报“已取消导出” */
      const report = (r: { ok: boolean; reason?: string; message?: string }, okText: string): void => {
        if (r.ok) setStatus({ ok: true, text: okText })
        else if (r.reason === 'canceled') setStatus({ ok: false, text: '已取消导出' })
        else setStatus({ ok: false, text: `导出失败：${r.message ?? '写入文件出错'}` })
      }
      try {
        if (fmt === 'svg') {
          report(await window.api.saveFile(`${base}.svg`, diagramToSvg(d)), 'SVG 已导出')
        } else if (fmt === 'png') {
          const blob = await svgToPng(diagramToSvg(d), 2)
          const buf = new Uint8Array(await blob.arrayBuffer())
          report(await window.api.saveFile(`${base}.png`, buf), 'PNG 已导出')
        } else {
          report(await window.api.saveFile(`${base}.drawio`, diagramToDrawio(d)), 'drawio 已导出（可用 draw.io 打开继续精修）')
        }
      } catch (e) {
        setStatus({ ok: false, text: `导出失败：${(e as Error).message}` })
      }
    },
    []
  )

  /** 保存/打开项目文件（含 IO 失败提示，避免写盘出错时静默无反馈） */
  const saveProject = useCallback(async (): Promise<void> => {
    try {
      if (!window.api) {
        setStatus({ ok: false, text: '文件接口不可用（预加载脚本未生效），无法保存' })
        return
      }
      const payload = JSON.stringify(
        { version: 1, activeKind, diagrams: useDiagramStore.getState().exportAll() },
        null,
        2
      )
      const r = await window.api.saveFile('项目.dsproj', payload)
      if (r.ok) setStatus({ ok: true, text: '项目已保存' })
      else if (r.reason === 'canceled') setStatus({ ok: false, text: '已取消保存' })
      else setStatus({ ok: false, text: `保存失败：${r.message ?? '写入文件出错'}` })
    } catch (e) {
      setStatus({ ok: false, text: `保存失败：${(e as Error).message}` })
    }
  }, [activeKind])

  const openProject = useCallback(async (): Promise<void> => {
    try {
      if (!window.api) {
        setStatus({ ok: false, text: '文件接口不可用（预加载脚本未生效），无法打开' })
        return
      }
      const r = await window.api.openFile()
      if (!r.ok || !r.content) {
        if (r.reason !== 'canceled') setStatus({ ok: false, text: `打开失败：${r.message ?? '读取文件出错'}` })
        return
      }
      const data = JSON.parse(r.content) as {
        diagrams?: Record<string, import('./types/diagram').Diagram>
        activeKind?: import('./types/diagram').DiagramKind
      }
      if (!data.diagrams || typeof data.diagrams !== 'object') {
        setStatus({ ok: false, text: '项目文件格式不正确：缺少 diagrams 字段' })
        return
      }
      useDiagramStore.getState().loadProject(data.diagrams, data.activeKind ?? 'erTotal')
      setFitSignal((v) => v + 1)
      setStatus({ ok: true, text: '项目已打开' })
    } catch {
      setStatus({ ok: false, text: '项目文件格式不正确（不是合法的 JSON）' })
    }
  }, [])

  // 状态提示 4 秒后自动消失，避免一直挡住画布左下角
  useEffect(() => {
    if (!status) return
    const t = window.setTimeout(() => setStatus(null), 4000)
    return () => window.clearTimeout(t)
  }, [status])

  // Ctrl/Cmd+S 保存项目（撤销/重做在画布层处理）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 's') return
      e.preventDefault()
      void saveProject()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [saveProject])

  const activeLabel = useMemo(() => KINDS.find((k) => k.key === activeKind)?.label ?? '', [activeKind])
  /** 稳定的“生成当前图”回调：拖拽节点时不再因内联箭头函数导致左侧面板重渲染 */
  const handleGenerate = useCallback(() => doGenerate(activeKind, mergeMode), [doGenerate, activeKind, mergeMode])
  const isErKind = activeKind === 'erTotal' || activeKind === 'erSingle' || activeKind === 'erd'
  const isDfdKind = activeKind === 'dfdTop' || activeKind === 'dfd0' || activeKind === 'dfd1'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* ===== 顶部工具栏 ===== */}
      <div style={toolbarStyle}>
        <strong style={{ fontSize: 15, marginRight: 4 }}>Diagram Studio v0.9.3</strong>
        <div style={{ display: 'flex', gap: 4 }}>
          {KINDS.map((k) => (
            <button
              key={k.key}
              onClick={() => switchKind(k.key)}
              style={{
                ...tabBtn,
                background: activeKind === k.key ? '#1a73e8' : '#fff',
                color: activeKind === k.key ? '#fff' : '#333'
              }}
            >
              {k.label}
            </button>
          ))}
        </div>
        <div style={{ flex: 1 }} />
        <button
          onClick={handleGenerate}
          style={{ padding: '5px 16px', background: '#188038', color: '#fff', border: 'none', borderRadius: 6, fontSize: 13 }}
          title={
            mergeMode === 'merge'
              ? '重新生成：按 sourceKey 增量合并，保留你改过的文字与摆好的位置'
              : '重新生成：完全覆盖手工修改'
          }
        >
          生成{activeLabel}
        </button>
        {/* 生成方式：默认增量合并（保住手工修改），需要时切到覆盖 */}
        <label style={mergeToggleStyle} title="选择「生成」时如何处理已有的手工修改">
          <input
            type="checkbox"
            checked={mergeMode === 'merge'}
            onChange={(e) => setMergeMode(e.target.checked ? 'merge' : 'overwrite')}
          />
          保留手工修改
        </label>
        <button
          onClick={() => setShowAi(true)}
          disabled={isDfdKind}
          style={isDfdKind ? ghostBtnDim : ghostBtn}
          title={
            isDfdKind
              ? '数据流图目前请直接填写结构化文本（系统 / 外部实体 / 处理 / 数据存储 / 数据流）'
              : isErKind
                ? '用 AI 从自然语言补全表间关系'
                : '用 AI 从一段描述生成缩进文本'
          }
        >
          ✨ AI {isErKind ? '关系补全' : '生成'}
        </button>
        <button onClick={undo} disabled={!canUndo} style={canUndo ? ghostBtn : ghostBtnDim} title="Ctrl+Z">
          撤销
        </button>
        <button onClick={redo} disabled={!canRedo} style={canRedo ? ghostBtn : ghostBtnDim} title="Ctrl+Y">
          重做
        </button>
        <button onClick={() => setFitSignal((v) => v + 1)} style={ghostBtn} title="缩放至适合窗口">
          适应窗口
        </button>
        <button
          onClick={() => {
            if (window.confirm('确定清空全部图形？可用 Ctrl+Z 撤销')) {
              resetAll()
              setStatus({ ok: true, text: '已清空全部图形' })
            }
          }}
          style={ghostBtn}
          title="清空全部图形"
        >
          清空
        </button>
        <button
          onClick={() => setConnecting((v) => !v)}
          style={{ ...ghostBtn, background: connecting ? '#1a73e8' : '#fff', color: connecting ? '#fff' : '#333' }}
        >
          连线
        </button>
        {connecting && (
          <>
            <select
              value={connectDirs.from}
              onChange={(e) => setConnectDirs({ ...connectDirs, from: e.target.value as EdgeDirection })}
              style={dirSelect}
            >
              <option value="auto">起点:自动</option>
              <option value="top">起点:上</option>
              <option value="right">起点:右</option>
              <option value="bottom">起点:下</option>
              <option value="left">起点:左</option>
            </select>
            <select
              value={connectDirs.to}
              onChange={(e) => setConnectDirs({ ...connectDirs, to: e.target.value as EdgeDirection })}
              style={dirSelect}
            >
              <option value="auto">终点:自动</option>
              <option value="top">终点:上</option>
              <option value="right">终点:右</option>
              <option value="bottom">终点:下</option>
              <option value="left">终点:左</option>
            </select>
          </>
        )}
        <button onClick={() => setShowSettings(true)} style={ghostBtn}>
          设置
        </button>
        <span style={{ width: 1, height: 22, background: '#e3e6ea' }} />
        <button onClick={() => void exportImage('svg')} style={ghostBtn}>
          导出SVG
        </button>
        <button onClick={() => void exportImage('png')} style={ghostBtn}>
          导出PNG
        </button>
        <button onClick={() => void exportImage('drawio')} style={ghostBtn}>
          导出drawio
        </button>
        <span style={{ width: 1, height: 22, background: '#e3e6ea' }} />
        <button onClick={() => void saveProject()} style={ghostBtn}>
          保存项目
        </button>
        <button onClick={() => void openProject()} style={ghostBtn}>
          打开项目
        </button>
      </div>

      {/* ===== 主体三栏 ===== */}
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        {/* 左栏：数据源 / 图形库 两个页签 */}
        <div style={{ width: 360, minWidth: 300, background: '#fff', borderRight: '1px solid #e3e6ea', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ display: 'flex', gap: 4, padding: '8px 10px 0', borderBottom: '1px solid #eef1f6' }}>
            <button
              type="button"
              onClick={() => setLeftTab('source')}
              style={{
                ...leftTabBtn,
                borderBottom: leftTab === 'source' ? '2px solid #1a73e8' : '2px solid transparent',
                color: leftTab === 'source' ? '#1a73e8' : '#64748b',
                fontWeight: leftTab === 'source' ? 600 : 400
              }}
            >
              数据源
            </button>
            <button
              type="button"
              onClick={() => setLeftTab('shapes')}
              style={{
                ...leftTabBtn,
                borderBottom: leftTab === 'shapes' ? '2px solid #1a73e8' : '2px solid transparent',
                color: leftTab === 'shapes' ? '#1a73e8' : '#64748b',
                fontWeight: leftTab === 'shapes' ? 600 : 400
              }}
            >
              图形库
            </button>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
            {/* 数据源面板始终挂载，只是藏起来：输入框里的 SQL/关系描述是用户资产，
                切到图形库再切回来不该被清空 */}
            <div style={{ display: leftTab === 'source' ? 'block' : 'none' }}>
              <InputPanel
                kind={activeKind}
                inputs={inputs}
                setInputs={patchInputs}
                onGenerate={handleGenerate}
                tables={tables}
                selectedTable={selectedTable}
                setSelectedTable={handleSelectTable}
              />
            </div>
            {leftTab === 'shapes' && (
              <ShapeLibrary
                kind={activeKind}
                picked={pendingShape?.type ?? null}
                onPick={(def) => {
                  setPendingShape(def)
                  // 一选中形状就确保左栏停在图形库：用户此刻的注意力在"挑形状"上，
                  // 若被切回数据源页签，他会看不到自己选了什么。
                  if (def) setLeftTab('shapes')
                }}
                onDragStart={(def: ShapeDef, e: React.PointerEvent) => {
                  // 拖拽落点由 Canvas 处理（它才知道视口与容器边界）；
                  // 这里只是把"开始拖了"转交给挂在 window 上的处理函数
                  const drop = (window as unknown as Record<string, unknown>).__dsShapeDrop as
                    | ((def: ShapeDef, ev: React.PointerEvent) => void)
                    | undefined
                  drop?.(def, e)
                }}
                onInsertTemplate={(tpl) => {
                  /**
                   * 插入自研流程模板（P2）。
                   *
                   * 落点取当前图的包围盒下方 80px：模板总是插在已有内容下面，
                   * 不会盖住用户已经画好的东西（"插入"最怕的就是把现场搅乱）。
                   * 节点与边一次性写入（addNodes 只提交一次历史），Ctrl+Z 一步可撤。
                   */
                  const d = useDiagramStore.getState().getActiveDiagram()
                  let maxY = 0
                  for (const n of d.nodes) maxY = Math.max(maxY, n.y + n.h)
                  const origin = { x: 60, y: d.nodes.length > 0 ? maxY + 80 : 60 }
                  const created = instantiateTemplate(tpl, origin, () => nanoid(8))
                  useDiagramStore.getState().addNodes(created.nodes, created.edges)
                  setStatus({ ok: true, text: `已插入模板「${tpl.name}」（${created.nodes.length} 个节点）` })
                  // 模板插在画面外时用户会以为"点了没反应"，顺手把视口适配到新内容
                  setFitSignal((v) => v + 1)
                }}
              />
            )}
          </div>
        </div>

        {/* 中栏：画布 */}
        <div style={{ flex: 1, minWidth: 0, position: 'relative' }}>
          <Canvas
            connectDirs={connectDirs}
            connecting={connecting}
            onConnectingChange={setConnecting}
            fitSignal={fitSignal}
            pendingShape={pendingShape}
            onShapePlaced={() => setPendingShape(null)}
          />
          {status && (
            <div
              style={{
                position: 'absolute',
                left: 14,
                bottom: 14,
                background: status.ok ? 'rgba(24,128,56,0.92)' : 'rgba(217,48,37,0.92)',
                color: '#fff',
                borderRadius: 8,
                padding: '6px 12px',
                fontSize: 12,
                maxWidth: 480
              }}
            >
              {status.text}
            </div>
          )}
        </div>

        {/* 右栏：参数面板 */}
        <div style={{ width: 290, minWidth: 260, borderLeft: '1px solid #e3e6ea' }}>
          <SettingsPanel onApply={handleGenerate} />
        </div>
      </div>

      {/* ===== 底部状态栏 ===== */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '4px 14px', background: '#fff', borderTop: '1px solid #e3e6ea', fontSize: 12, color: '#888' }}>
        <span>{activeLabel}</span>
        <span>框选/Shift 多选 · 拖动时自动吸附参考线 · 方向键微移 · F2 改字 · Ctrl+C/V/D · Ctrl+G 组合 · 右键更多操作</span>
        <div style={{ flex: 1 }} />
        {connecting && (
          <span style={{ color: '#1a73e8' }}>连线模式：先点起点再点终点（空白取消）</span>
        )}
      </div>

      {/* 崩溃恢复提示：不打断操作，放在弹窗之上、状态栏附近 */}
      {recover && (
        <div style={recoverBarStyle}>
          <span>发现 {formatSavedAt(recover.savedAt)} 的自动保存内容（上次可能没有正常退出）</span>
          <div style={{ flex: 1 }} />
          <button
            style={recoverPrimaryBtn}
            onClick={() => {
              const snap = readAutoSave()
              if (snap) {
                useDiagramStore.getState().restoreAutoSave(snap.diagrams, snap.activeKind)
                markAutoSaved()
                setFitSignal((v) => v + 1)
                setStatus({ ok: true, text: '已恢复自动保存的内容' })
              }
              setRecover(null)
            }}
          >
            恢复
          </button>
          <button
            style={recoverGhostBtn}
            onClick={() => {
              clearAutoSave()
              setRecover(null)
              setStatus({ ok: true, text: '已忽略自动保存内容（快照已删除）' })
            }}
          >
            忽略并删除
          </button>
        </div>
      )}

      {/* 弹窗 */}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
      {showAi && (
        <AiModal
          kind={activeKind}
          tables={tables}
          onResult={(text) => {
            if (activeKind === 'flowchart') patchInputs({ flowchart: text })
            else if (isErKind) {
              const joined = inputs.rel.trim() ? `${inputs.rel.trim()}\n${text}` : text
              patchInputs({ rel: joined })
            } else patchInputs({ structure: text })
            setShowAi(false)
            setStatus({ ok: true, text: 'AI 结果已填入左侧输入框，请点击「生成」应用' })
          }}
          onClose={() => setShowAi(false)}
        />
      )}
    </div>
  )
}

const dirSelect: React.CSSProperties = {
  padding: '4px 8px',
  border: '1px solid #d5d9de',
  borderRadius: 6,
  fontSize: 12,
  background: '#fff'
}

/** 生成方式开关（保留手工修改 / 覆盖） */
const mergeToggleStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 4,
  fontSize: 12,
  color: '#475569',
  cursor: 'pointer',
  userSelect: 'none',
  whiteSpace: 'nowrap'
}

const toolbarStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '8px 14px',
  background: '#fff',
  borderBottom: '1px solid #e3e6ea',
  flexWrap: 'wrap'
}

/** 崩溃恢复提示条 */
const recoverBarStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  padding: '8px 14px',
  background: '#fffbeb',
  borderTop: '1px solid #fde68a',
  color: '#92400e',
  fontSize: 12.5
}

const recoverPrimaryBtn: React.CSSProperties = {
  padding: '4px 14px',
  border: 'none',
  borderRadius: 5,
  background: '#d97706',
  color: '#fff',
  fontSize: 12.5,
  cursor: 'pointer'
}

const recoverGhostBtn: React.CSSProperties = {
  padding: '4px 12px',
  border: '1px solid #e7c893',
  borderRadius: 5,
  background: '#fff',
  color: '#92400e',
  fontSize: 12.5,
  cursor: 'pointer'
}

const tabBtn: React.CSSProperties = {
  padding: '5px 12px',
  border: '1px solid #d5d9de',
  borderRadius: 6,
  fontSize: 13
}

/** 左栏页签按钮：下划线式，靠边框模拟而非额外元素 */
const leftTabBtn: React.CSSProperties = {
  padding: '5px 10px 7px',
  border: 'none',
  background: 'transparent',
  fontSize: 13,
  cursor: 'pointer'
}

const ghostBtn: React.CSSProperties = {
  padding: '5px 12px',
  border: '1px solid #d5d9de',
  borderRadius: 6,
  background: '#fff',
  fontSize: 13
}

/** 不可用状态（无历史可撤销时） */
const ghostBtnDim: React.CSSProperties = {
  ...ghostBtn,
  color: '#b6bcc4',
  cursor: 'not-allowed'
}
