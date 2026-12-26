import React, { useEffect, useState, useCallback, useMemo } from 'react'
import Plot from 'react-plotly.js'
import {
  X,
  Plus,
  Upload,
  Play,
  Download,
  Cpu,
  CheckCircle2,
  AlertCircle,
  Clock,
  Trash2,
  Sparkles,
  Wrench,
  Activity,
  FileCode2,
  Layers
} from 'lucide-react'
import type {
  CharacterizationMode,
  DeviceCharacterizationResult,
  DeviceModelFormat,
  DeviceModelRecord,
  DeviceToolchainStatus
} from '../../../shared/deviceModels'
import {
  DEFAULT_VERILOG_A_TEMPLATE,
  MOSFET_VERILOG_A_TEMPLATE,
  parseVerilogASource,
  parseSpiceModelSource
} from '../../../shared/verilogAParser'

interface DeviceModelsModalProps {
  isOpen: boolean
  onClose: () => void
  onPlaceInSchematic: (model: DeviceModelRecord, paramOverrides?: Record<string, string | number>) => void
  onAskAi?: (prompt: string) => void
}

type ActiveTab = 'editor' | 'characterize' | 'export'

function formatEng(val: number | undefined, unit: string): string {
  if (val === undefined || !Number.isFinite(val)) return '—'
  const abs = Math.abs(val)
  if (abs === 0) return `0 ${unit}`
  if (abs >= 1e6) return `${(val / 1e6).toPrecision(4)} M${unit}`
  if (abs >= 1e3) return `${(val / 1e3).toPrecision(4)} k${unit}`
  if (abs >= 1) return `${val.toPrecision(4)} ${unit}`
  if (abs >= 1e-3) return `${(val * 1e3).toPrecision(4)} m${unit}`
  if (abs >= 1e-6) return `${(val * 1e6).toPrecision(4)} µ${unit}`
  if (abs >= 1e-9) return `${(val * 1e9).toPrecision(4)} n${unit}`
  if (abs >= 1e-12) return `${(val * 1e12).toPrecision(4)} p${unit}`
  return `${val.toExponential(2)} ${unit}`
}

export default function DeviceModelsModal({
  isOpen,
  onClose,
  onPlaceInSchematic,
  onAskAi
}: DeviceModelsModalProps): React.JSX.Element | null {
  const [models, setModels] = useState<DeviceModelRecord[]>([])
  const [toolchain, setToolchain] = useState<DeviceToolchainStatus | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<ActiveTab>('characterize')
  const [editorSource, setEditorSource] = useState<string>('')
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'info' | 'success' | 'error'
    text: string
  } | null>(null)
  const [isBusy, setIsBusy] = useState(false)

  // New model creation modal state
  const [isCreating, setIsCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [newFormat, setNewFormat] = useState<DeviceModelFormat>('verilog-a')
  const [newSource, setNewSource] = useState(DEFAULT_VERILOG_A_TEMPLATE)

  // Characterization settings
  const [charMode, setCharMode] = useState<CharacterizationMode>('id-vds')
  const [sweepStart, setSweepStart] = useState('0')
  const [sweepStop, setSweepStop] = useState('1.2')
  const [sweepStep, setSweepStep] = useState('0.05')
  const [biasVoltage, setBiasVoltage] = useState('0.8')
  const [paramOverrides, setParamOverrides] = useState<Record<string, string>>({})
  const [charResult, setCharResult] = useState<DeviceCharacterizationResult | null>(null)

  const refresh = useCallback(async (selectId?: string) => {
    try {
      const [list, tc] = await Promise.all([
        window.api.deviceModels.list(),
        window.api.deviceModels.toolchain()
      ])
      setModels(list)
      setToolchain(tc)
      if (selectId) {
        setSelectedId(selectId)
      } else if (list.length > 0) {
        setSelectedId((prev) => (prev && list.some((m) => m.id === prev) ? prev : list[0].id))
      }
    } catch (err: any) {
      setStatusMessage({ kind: 'error', text: err?.message || 'Failed to load device models.' })
    }
  }, [])

  useEffect(() => {
    if (isOpen) {
      refresh()
    }
  }, [isOpen, refresh])

  const selectedModel = useMemo(
    () => models.find((m) => m.id === selectedId) || null,
    [models, selectedId]
  )

  useEffect(() => {
    if (!selectedModel) return
    setEditorSource(selectedModel.sourceCode || '')
    setCharResult(null)
    const defaults: Record<string, string> = {}
    selectedModel.parameters.forEach((p) => {
      defaults[p.name] = String(p.value)
    })
    setParamOverrides(defaults)
    if (selectedModel.terminals.length <= 2) {
      setCharMode('iv-2t')
      setSweepStart('-1')
      setSweepStop('1')
      setSweepStep('0.1')
    } else if (selectedModel.category === 'bjt') {
      setCharMode('ic-vce')
      setSweepStart('0')
      setSweepStop('3')
      setSweepStep('0.1')
      setBiasVoltage('0.7')
    } else {
      setCharMode('id-vds')
      setSweepStart('0')
      setSweepStop('1.2')
      setSweepStep('0.05')
      setBiasVoltage('0.8')
    }
  }, [selectedModel?.id])

  const liveParsed = useMemo(() => {
    if (!selectedModel || selectedModel.readOnly || !editorSource.trim()) return null
    return selectedModel.format === 'verilog-a'
      ? parseVerilogASource(editorSource)
      : parseSpiceModelSource(editorSource)
  }, [selectedModel, editorSource])

  if (!isOpen) return null

  const handleImportFile = async () => {
    const picked = await window.api.deviceModels.pickSourceFile()
    if (picked.canceled || !picked.content) {
      if (picked.error) setStatusMessage({ kind: 'error', text: picked.error })
      return
    }
    const ext = (picked.filename || '').toLowerCase()
    const format: DeviceModelFormat = ext.endsWith('.va') || ext.endsWith('.vams') ? 'verilog-a' : 'spice'
    const baseName = (picked.filename || 'Custom Device').replace(/\.(va|vams|lib|mod|cir|sp)$/i, '')
    setIsBusy(true)
    const res = await window.api.deviceModels.importModel({
      name: baseName,
      format,
      sourceCode: picked.content,
      filename: picked.filename
    })
    setIsBusy(false)
    if (res.success && res.model) {
      setStatusMessage({
        kind: 'success',
        text: `Imported "${res.model.name}" (${format}). ${format === 'verilog-a' ? 'Click Compile to build its .osdi plugin.' : 'Ready to use.'}`
      })
      setActiveTab('editor')
      await refresh(res.model.id)
    } else {
      setStatusMessage({ kind: 'error', text: (res.errors || ['Import failed.']).join(' ') })
    }
  }

  const handleCreateModel = async () => {
    if (!newName.trim()) {
      setStatusMessage({ kind: 'error', text: 'Please enter a model name.' })
      return
    }
    setIsBusy(true)
    const res = await window.api.deviceModels.importModel({
      name: newName.trim(),
      format: newFormat,
      sourceCode: newSource
    })
    setIsBusy(false)
    if (res.success && res.model) {
      setIsCreating(false)
      setNewName('')
      setActiveTab('editor')
      setStatusMessage({ kind: 'success', text: `Created "${res.model.name}".` })
      await refresh(res.model.id)
    } else {
      setStatusMessage({ kind: 'error', text: (res.errors || ['Create failed.']).join(' ') })
    }
  }

  const handleSaveSource = async () => {
    if (!selectedModel || selectedModel.readOnly) return
    setIsBusy(true)
    const res = await window.api.deviceModels.saveSource(selectedModel.id, editorSource)
    setIsBusy(false)
    if (res.success && res.model) {
      setStatusMessage({
        kind: 'success',
        text:
          selectedModel.format === 'verilog-a'
            ? 'Source saved. Recompile with OpenVAF to update the .osdi binary.'
            : 'SPICE source saved.'
      })
      await refresh(res.model.id)
    } else {
      setStatusMessage({ kind: 'error', text: (res.errors || ['Save failed.']).join(' ') })
    }
  }

  const handleCompile = async () => {
    if (!selectedModel) return
    setIsBusy(true)
    setStatusMessage({ kind: 'info', text: `Compiling ${selectedModel.modelName} with OpenVAF...` })
    const res = await window.api.deviceModels.compile(selectedModel.id)
    setIsBusy(false)
    if (res.success) {
      setStatusMessage({
        kind: 'success',
        text: `Compiled and verified in ngspice (${res.elapsedMs} ms). Model is ready!`
      })
    } else {
      setStatusMessage({
        kind: 'error',
        text: res.error || 'Compilation failed. Check diagnostics below.'
      })
    }
    await refresh(selectedModel.id)
  }

  const handleDelete = async () => {
    if (!selectedModel || selectedModel.readOnly) return
    setIsBusy(true)
    const res = await window.api.deviceModels.deleteModel(selectedModel.id)
    setIsBusy(false)
    if (res.success) {
      setStatusMessage({ kind: 'info', text: `Deleted "${selectedModel.name}".` })
      setSelectedId(null)
      await refresh()
    } else {
      setStatusMessage({ kind: 'error', text: res.error || 'Delete failed.' })
    }
  }

  const handleCharacterize = async () => {
    if (!selectedModel) return
    setIsBusy(true)
    setStatusMessage({ kind: 'info', text: `Running ${charMode.toUpperCase()} sweep in ngspice...` })
    const res = await window.api.deviceModels.characterize({
      modelId: selectedModel.id,
      mode: charMode,
      sweepStart: parseFloat(sweepStart),
      sweepStop: parseFloat(sweepStop),
      sweepStep: parseFloat(sweepStep),
      biasVoltage: parseFloat(biasVoltage),
      parameterOverrides: paramOverrides
    })
    setIsBusy(false)
    setCharResult(res)
    if (res.success) {
      setStatusMessage({
        kind: 'success',
        text: `Sweep complete (${res.xValues.length} pts in ${res.elapsedMs} ms).`
      })
    } else {
      setStatusMessage({ kind: 'error', text: res.error || 'Characterization failed.' })
    }
  }

  const handleExportBundle = async () => {
    if (!selectedModel) return
    setIsBusy(true)
    const res = await window.api.deviceModels.exportBundle(selectedModel.id)
    setIsBusy(false)
    if (res.canceled) return
    if (res.success) {
      setStatusMessage({
        kind: 'success',
        text: `Exported portable bundle to ${res.exportDir} (${(res.files || []).join(', ')}).`
      })
    } else {
      setStatusMessage({ kind: 'error', text: res.error || 'Export failed.' })
    }
  }

  const handleAskAiAboutModel = () => {
    if (!onAskAi || !selectedModel) return
    const prompt = [
      `Help me with device model "${selectedModel.name}" (${selectedModel.format}, module \`${selectedModel.modelName}\`, terminals: ${selectedModel.terminals.map((t) => t.name).join(', ')}).`,
      selectedModel.status === 'compile-error' && selectedModel.diagnostics
        ? `It has this diagnostic/error:\n${selectedModel.diagnostics}`
        : 'Explain its I-V characteristics, key parameters to tune, and how to use it cleanly in a circuit.'
    ].join('\n\n')
    onAskAi(prompt)
    onClose()
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        background: 'rgba(15, 23, 42, 0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        style={{
          width: 'min(1180px, 96vw)',
          height: 'min(780px, 92vh)',
          background: '#ffffff',
          borderRadius: 12,
          boxShadow: '0 24px 64px rgba(15, 23, 42, 0.3)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          fontFamily: '"Segoe UI", -apple-system, sans-serif'
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '14px 20px',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: '#f8fafc'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                background: '#4f46e5',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <Cpu size={18} />
            </div>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a' }}>
                Device Models &amp; Verilog-A Workbench
              </div>
              <div style={{ fontSize: 11.5, color: '#64748b', display: 'flex', gap: 12 }}>
                <span>
                  ngspice:{' '}
                  <strong style={{ color: toolchain?.osdiSupported ? '#16a34a' : '#dc2626' }}>
                    {toolchain?.ngspiceAvailable
                      ? `${toolchain.ngspiceVersion || 'ready'} (${toolchain.bundledOsdiCount} bundled .osdi)`
                      : 'not found'}
                  </strong>
                </span>
                <span>
                  OpenVAF:{' '}
                  <strong style={{ color: toolchain?.openvaf.available ? '#16a34a' : '#d97706' }}>
                    {toolchain?.openvaf.available ? toolchain.openvaf.version || 'ready' : 'not installed (bundled .osdi ready)'}
                  </strong>
                </span>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              onClick={handleImportFile}
              disabled={isBusy}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 12px',
                borderRadius: 6,
                border: '1px solid #cbd5e1',
                background: '#fff',
                color: '#0f172a',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <Upload size={14} /> Import .va / .lib
            </button>
            <button
              onClick={() => setIsCreating((v) => !v)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 12px',
                borderRadius: 6,
                border: 'none',
                background: '#4f46e5',
                color: '#fff',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <Plus size={14} /> New Model
            </button>
            <button
              onClick={onClose}
              style={{
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                color: '#64748b',
                padding: 4
              }}
              aria-label="Close"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Status banner */}
        {statusMessage && (
          <div
            style={{
              padding: '7px 20px',
              fontSize: 12,
              background:
                statusMessage.kind === 'success'
                  ? '#f0fdf4'
                  : statusMessage.kind === 'error'
                    ? '#fef2f2'
                    : '#eff6ff',
              color:
                statusMessage.kind === 'success'
                  ? '#166534'
                  : statusMessage.kind === 'error'
                    ? '#991b1b'
                    : '#1e40af',
              borderBottom: '1px solid #e2e8f0',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}
          >
            <span>{statusMessage.text}</span>
            <button
              onClick={() => setStatusMessage(null)}
              style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'inherit' }}
            >
              <X size={13} />
            </button>
          </div>
        )}

        {/* Main body */}
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          {/* Sidebar list */}
          <div
            style={{
              width: 280,
              borderRight: '1px solid #e2e8f0',
              overflowY: 'auto',
              background: '#f8fafc',
              padding: 10
            }}
          >
            <div
              style={{
                fontSize: 10.5,
                fontWeight: 700,
                color: '#64748b',
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                padding: '4px 8px 6px'
              }}
            >
              Models ({models.length})
            </div>
            {models.map((m) => {
              const active = m.id === selectedId && !isCreating
              return (
                <button
                  key={m.id}
                  onClick={() => {
                    setIsCreating(false)
                    setSelectedId(m.id)
                  }}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '9px 10px',
                    marginBottom: 4,
                    borderRadius: 7,
                    border: active ? '1.5px solid #4f46e5' : '1px solid transparent',
                    background: active ? '#eef2ff' : 'transparent',
                    cursor: 'pointer'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span
                      style={{
                        fontSize: 12.5,
                        fontWeight: 600,
                        color: '#0f172a',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {m.name}
                    </span>
                    {m.status === 'ready' ? (
                      <CheckCircle2 size={14} color="#16a34a" />
                    ) : m.status === 'compile-error' ? (
                      <AlertCircle size={14} color="#dc2626" />
                    ) : (
                      <Clock size={14} color="#d97706" />
                    )}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      marginTop: 3,
                      fontSize: 10.5,
                      color: '#64748b'
                    }}
                  >
                    <span
                      style={{
                        padding: '1px 5px',
                        borderRadius: 4,
                        background: m.format === 'verilog-a' ? '#e0e7ff' : '#e0f2fe',
                        color: m.format === 'verilog-a' ? '#3730a3' : '#0369a1',
                        fontWeight: 600
                      }}
                    >
                      {m.origin === 'builtin-osdi' ? 'OSDI' : m.format === 'verilog-a' ? 'VA' : 'SPICE'}
                    </span>
                    <span style={{ fontFamily: 'Consolas, monospace' }}>{m.modelName}</span>
                    <span>• {m.terminals.length}p</span>
                  </div>
                </button>
              )
            })}
          </div>

          {/* Right workspace */}
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, overflow: 'hidden' }}>
            {isCreating ? (
              <div style={{ padding: 20, overflowY: 'auto', flex: 1 }}>
                <h3 style={{ margin: '0 0 12px', fontSize: 16, color: '#0f172a' }}>
                  Create New Compact Device Model
                </h3>
                <div style={{ display: 'flex', gap: 12, marginBottom: 12 }}>
                  <input
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Display name (e.g. My Custom FinFET)"
                    style={{
                      flex: 1,
                      padding: '8px 10px',
                      borderRadius: 6,
                      border: '1px solid #cbd5e1',
                      fontSize: 13
                    }}
                  />
                  <select
                    value={newFormat}
                    onChange={(e) => setNewFormat(e.target.value as DeviceModelFormat)}
                    style={{ padding: '8px 10px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: 13 }}
                  >
                    <option value="verilog-a">Verilog-A (.va)</option>
                    <option value="spice">SPICE (.model / .subckt)</option>
                  </select>
                </div>
                {newFormat === 'verilog-a' && (
                  <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
                    <button
                      onClick={() => setNewSource(DEFAULT_VERILOG_A_TEMPLATE)}
                      style={{
                        padding: '4px 10px',
                        borderRadius: 5,
                        border: '1px solid #cbd5e1',
                        background: '#f8fafc',
                        fontSize: 11.5,
                        cursor: 'pointer'
                      }}
                    >
                      2-Terminal Template
                    </button>
                    <button
                      onClick={() => setNewSource(MOSFET_VERILOG_A_TEMPLATE)}
                      style={{
                        padding: '4px 10px',
                        borderRadius: 5,
                        border: '1px solid #cbd5e1',
                        background: '#f8fafc',
                        fontSize: 11.5,
                        cursor: 'pointer'
                      }}
                    >
                      4-Terminal NMOS Template
                    </button>
                  </div>
                )}
                <textarea
                  value={newSource}
                  onChange={(e) => setNewSource(e.target.value)}
                  style={{
                    width: '100%',
                    height: 360,
                    fontFamily: 'Consolas, "JetBrains Mono", monospace',
                    fontSize: 12.5,
                    padding: 12,
                    borderRadius: 8,
                    border: '1px solid #cbd5e1',
                    background: '#0f172a',
                    color: '#e2e8f0',
                    resize: 'vertical'
                  }}
                />
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button
                    onClick={handleCreateModel}
                    disabled={isBusy}
                    style={{
                      padding: '8px 16px',
                      borderRadius: 6,
                      border: 'none',
                      background: '#4f46e5',
                      color: '#fff',
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    Save Model to Library
                  </button>
                  <button
                    onClick={() => setIsCreating(false)}
                    style={{
                      padding: '8px 16px',
                      borderRadius: 6,
                      border: '1px solid #cbd5e1',
                      background: '#fff',
                      cursor: 'pointer'
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : selectedModel ? (
              <>
                {/* Selected model header + quick actions */}
                <div
                  style={{
                    padding: '14px 20px',
                    borderBottom: '1px solid #e2e8f0',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <h3 style={{ margin: 0, fontSize: 15.5, color: '#0f172a' }}>
                        {selectedModel.name}
                      </h3>
                      <span
                        style={{
                          fontSize: 11,
                          fontFamily: 'Consolas, monospace',
                          padding: '2px 7px',
                          borderRadius: 4,
                          background: '#f1f5f9',
                          color: '#334155'
                        }}
                      >
                        {selectedModel.modelName}({selectedModel.terminals.map((t) => t.name).join(', ')})
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: '#64748b', marginTop: 3 }}>
                      {selectedModel.description || `Source: ${selectedModel.sourcePath}`}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    {onAskAi && (
                      <button
                        onClick={handleAskAiAboutModel}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '6px 10px',
                          borderRadius: 6,
                          border: '1px solid #c7d2fe',
                          background: '#eef2ff',
                          color: '#3730a3',
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        <Sparkles size={13} /> Ask AI
                      </button>
                    )}
                    <button
                      onClick={() => {
                        onPlaceInSchematic(selectedModel, paramOverrides)
                        onClose()
                      }}
                      disabled={selectedModel.status !== 'ready'}
                      title={
                        selectedModel.status !== 'ready'
                          ? 'Compile model before placing in schematic'
                          : 'Place this custom device in the active schematic'
                      }
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '6px 12px',
                        borderRadius: 6,
                        border: 'none',
                        background: selectedModel.status === 'ready' ? '#4f46e5' : '#94a3b8',
                        color: '#fff',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: selectedModel.status === 'ready' ? 'pointer' : 'not-allowed'
                      }}
                    >
                      <Layers size={13} /> Add to Schematic
                    </button>
                    <button
                      onClick={handleExportBundle}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '6px 10px',
                        borderRadius: 6,
                        border: '1px solid #cbd5e1',
                        background: '#fff',
                        color: '#0f172a',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      <Download size={13} /> Export
                    </button>
                    {!selectedModel.readOnly && (
                      <button
                        onClick={handleDelete}
                        style={{
                          padding: '6px 8px',
                          borderRadius: 6,
                          border: '1px solid #fecaca',
                          background: '#fef2f2',
                          color: '#dc2626',
                          cursor: 'pointer'
                        }}
                        title="Delete custom model"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Sub-tabs */}
                <div style={{ display: 'flex', borderBottom: '1px solid #e2e8f0', padding: '0 20px', gap: 18 }}>
                  {(
                    [
                      ['characterize', 'Characteristics (I–V)', Activity],
                      ['editor', 'Source & Compile', FileCode2],
                      ['export', 'Pinout & Portable Reuse', Wrench]
                    ] as const
                  ).map(([key, label, Icon]) => {
                    const active = activeTab === key
                    return (
                      <button
                        key={key}
                        onClick={() => setActiveTab(key)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '10px 2px',
                          border: 'none',
                          borderBottom: active ? '2px solid #4f46e5' : '2px solid transparent',
                          background: 'transparent',
                          color: active ? '#4f46e5' : '#64748b',
                          fontSize: 12.5,
                          fontWeight: active ? 700 : 500,
                          cursor: 'pointer'
                        }}
                      >
                        <Icon size={14} /> {label}
                      </button>
                    )
                  })}
                </div>

                {/* Tab body */}
                <div style={{ flex: 1, overflowY: 'auto', padding: 20 }}>
                  {activeTab === 'characterize' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(5, minmax(0, 1fr)) auto',
                          gap: 10,
                          alignItems: 'end',
                          background: '#f8fafc',
                          padding: 12,
                          borderRadius: 8,
                          border: '1px solid #e2e8f0'
                        }}
                      >
                        <label style={{ fontSize: 11, fontWeight: 600, color: '#475569' }}>
                          Sweep Mode
                          <select
                            value={charMode}
                            onChange={(e) => setCharMode(e.target.value as CharacterizationMode)}
                            style={{
                              width: '100%',
                              marginTop: 4,
                              padding: '6px 8px',
                              borderRadius: 5,
                              border: '1px solid #cbd5e1',
                              fontSize: 12
                            }}
                          >
                            <option value="iv-2t">2-Terminal I–V</option>
                            <option value="id-vds">Output Id–Vds</option>
                            <option value="id-vgs">Transfer Id–Vgs</option>
                            <option value="ic-vce">BJT Ic–Vce</option>
                          </select>
                        </label>
                        <label style={{ fontSize: 11, fontWeight: 600, color: '#475569' }}>
                          Start (V)
                          <input
                            value={sweepStart}
                            onChange={(e) => setSweepStart(e.target.value)}
                            style={{ width: '100%', marginTop: 4, padding: '6px 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: 12 }}
                          />
                        </label>
                        <label style={{ fontSize: 11, fontWeight: 600, color: '#475569' }}>
                          Stop (V)
                          <input
                            value={sweepStop}
                            onChange={(e) => setSweepStop(e.target.value)}
                            style={{ width: '100%', marginTop: 4, padding: '6px 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: 12 }}
                          />
                        </label>
                        <label style={{ fontSize: 11, fontWeight: 600, color: '#475569' }}>
                          Step (V)
                          <input
                            value={sweepStep}
                            onChange={(e) => setSweepStep(e.target.value)}
                            style={{ width: '100%', marginTop: 4, padding: '6px 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: 12 }}
                          />
                        </label>
                        <label style={{ fontSize: 11, fontWeight: 600, color: '#475569' }}>
                          Bias (V)
                          <input
                            value={biasVoltage}
                            onChange={(e) => setBiasVoltage(e.target.value)}
                            style={{ width: '100%', marginTop: 4, padding: '6px 8px', borderRadius: 5, border: '1px solid #cbd5e1', fontSize: 12 }}
                          />
                        </label>
                        <button
                          onClick={handleCharacterize}
                          disabled={isBusy || selectedModel.status !== 'ready'}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '8px 14px',
                            borderRadius: 6,
                            border: 'none',
                            background: selectedModel.status === 'ready' ? '#16a34a' : '#94a3b8',
                            color: '#fff',
                            fontSize: 12.5,
                            fontWeight: 600,
                            cursor: selectedModel.status === 'ready' ? 'pointer' : 'not-allowed',
                            height: 33
                          }}
                        >
                          <Play size={14} /> Run Sweep
                        </button>
                      </div>

                      {/* Extracted Metrics */}
                      {charResult?.success && (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
                          {[
                            ['Ion', formatEng(charResult.metrics.iOn, 'A')],
                            ['Ioff', formatEng(charResult.metrics.iOff, 'A')],
                            ['Ion / Ioff', charResult.metrics.onOffRatio ? charResult.metrics.onOffRatio.toExponential(2) : '—'],
                            ['Vth (est)', formatEng(charResult.metrics.vthEst, 'V')],
                            ['gm max', formatEng(charResult.metrics.gmMax, 'S')],
                            ['R eff', formatEng(charResult.metrics.rEff, 'Ω')]
                          ].map(([k, v]) => (
                            <div
                              key={k}
                              style={{
                                padding: '8px 12px',
                                borderRadius: 7,
                                border: '1px solid #e2e8f0',
                                background: '#ffffff'
                              }}
                            >
                              <div style={{ fontSize: 10.5, color: '#64748b', fontWeight: 600 }}>{k}</div>
                              <div style={{ fontSize: 14, color: '#0f172a', fontWeight: 700, fontFamily: 'Consolas, monospace' }}>
                                {v}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Plotly plot */}
                      <div
                        style={{
                          border: '1px solid #e2e8f0',
                          borderRadius: 8,
                          padding: 8,
                          minHeight: 310,
                          background: '#fff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center'
                        }}
                      >
                        {charResult?.success ? (
                          <Plot
                            data={[
                              {
                                x: charResult.xValues,
                                y: charResult.yValues,
                                type: 'scatter',
                                mode: 'lines+markers',
                                marker: { size: 4, color: '#4f46e5' },
                                line: { color: '#4f46e5', width: 2.2 },
                                name: charResult.modelName
                              }
                            ]}
                            layout={{
                              title: { text: `${selectedModel.name} — ${charResult.mode.toUpperCase()}`, font: { size: 13 } },
                              xaxis: { title: { text: charResult.xLabel }, gridcolor: '#e2e8f0' },
                              yaxis: { title: { text: charResult.yLabel }, gridcolor: '#e2e8f0' },
                              margin: { t: 40, r: 24, b: 48, l: 64 },
                              height: 310,
                              autosize: true
                            }}
                            style={{ width: '100%' }}
                            useResizeHandler
                            config={{ displaylogo: false, responsive: true }}
                          />
                        ) : (
                          <div style={{ textAlign: 'center', color: '#64748b', fontSize: 13, padding: 32 }}>
                            {charResult?.error ? (
                              <span style={{ color: '#dc2626' }}>{charResult.error}</span>
                            ) : (
                              <>
                                Click <strong>Run Sweep</strong> to characterize{' '}
                                <code>{selectedModel.modelName}</code> directly in bundled{' '}
                                <strong>ngspice-44.2</strong> — fast, local, and license-free.
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      {selectedModel.parameters.length > 0 && (
                        <div>
                          <div style={{ fontSize: 11.5, fontWeight: 700, color: '#475569', marginBottom: 6 }}>
                            Instance Parameter Overrides (does not modify library master)
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 8 }}>
                            {selectedModel.parameters.map((p) => (
                              <label key={p.name} style={{ fontSize: 11, color: '#475569' }}>
                                {p.name} {p.unit ? `(${p.unit})` : ''}
                                <input
                                  value={paramOverrides[p.name] ?? String(p.value)}
                                  onChange={(e) =>
                                    setParamOverrides((prev) => ({ ...prev, [p.name]: e.target.value }))
                                  }
                                  style={{
                                    width: '100%',
                                    marginTop: 2,
                                    padding: '5px 7px',
                                    borderRadius: 5,
                                    border: '1px solid #cbd5e1',
                                    fontFamily: 'Consolas, monospace',
                                    fontSize: 12
                                  }}
                                />
                              </label>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {activeTab === 'editor' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      {selectedModel.readOnly ? (
                        <div
                          style={{
                            padding: 14,
                            borderRadius: 8,
                            background: '#f0fdf4',
                            border: '1px solid #bbf7d0',
                            fontSize: 12.5,
                            color: '#166534'
                          }}
                        >
                          This is a <strong>built-in precompiled OSDI model</strong> shipped inside{' '}
                          <code>simulation/ngspice/Spice64/lib/ngspice/{selectedModel.compiledPath}</code>.
                          It is ready to characterize, export, and place into any circuit immediately — no OpenVAF compilation needed.
                        </div>
                      ) : (
                        <>
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                            <button
                              onClick={handleSaveSource}
                              disabled={isBusy}
                              style={{
                                padding: '6px 12px',
                                borderRadius: 6,
                                border: '1px solid #cbd5e1',
                                background: '#fff',
                                fontSize: 12,
                                fontWeight: 600,
                                cursor: 'pointer'
                              }}
                            >
                              Save Source
                            </button>
                            {selectedModel.format === 'verilog-a' && (
                              <button
                                onClick={handleCompile}
                                disabled={isBusy}
                                style={{
                                  padding: '6px 14px',
                                  borderRadius: 6,
                                  border: 'none',
                                  background: '#4f46e5',
                                  color: '#fff',
                                  fontSize: 12,
                                  fontWeight: 600,
                                  cursor: 'pointer'
                                }}
                              >
                                Compile with OpenVAF
                              </button>
                            )}
                            {liveParsed && (
                              <span style={{ fontSize: 11.5, color: '#64748b' }}>
                                Parsed: <code>{liveParsed.modelName || '?'}</code> ({liveParsed.terminals.map((t) => t.name).join(', ')})
                              </span>
                            )}
                          </div>
                          <textarea
                            value={editorSource}
                            onChange={(e) => setEditorSource(e.target.value)}
                            style={{
                              width: '100%',
                              height: 300,
                              fontFamily: 'Consolas, "JetBrains Mono", monospace',
                              fontSize: 12.5,
                              padding: 12,
                              borderRadius: 8,
                              border: '1px solid #cbd5e1',
                              background: '#0f172a',
                              color: '#e2e8f0'
                            }}
                          />
                        </>
                      )}

                      <div>
                        <div style={{ fontSize: 11.5, fontWeight: 700, color: '#475569', marginBottom: 4 }}>
                          Compiler &amp; Load Diagnostics
                        </div>
                        <pre
                          style={{
                            margin: 0,
                            padding: 12,
                            borderRadius: 8,
                            background: selectedModel.status === 'compile-error' ? '#fef2f2' : '#f8fafc',
                            border: `1px solid ${selectedModel.status === 'compile-error' ? '#fecaca' : '#e2e8f0'}`,
                            color: selectedModel.status === 'compile-error' ? '#991b1b' : '#334155',
                            fontSize: 12,
                            fontFamily: 'Consolas, monospace',
                            whiteSpace: 'pre-wrap'
                          }}
                        >
                          {selectedModel.diagnostics || 'No diagnostics recorded.'}
                        </pre>
                      </div>
                    </div>
                  )}

                  {activeTab === 'export' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 14 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 700, color: '#0f172a', marginBottom: 8 }}>
                          Exact Simulator Terminal Order
                        </div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          {[...selectedModel.terminals]
                            .sort((a, b) => a.order - b.order)
                            .map((t) => (
                              <div
                                key={t.id}
                                style={{
                                  padding: '6px 12px',
                                  borderRadius: 6,
                                  background: '#eef2ff',
                                  border: '1px solid #c7d2fe',
                                  fontFamily: 'Consolas, monospace',
                                  fontSize: 12
                                }}
                              >
                                <strong style={{ color: '#4f46e5' }}>#{t.order}</strong> {t.name} ({t.id})
                              </div>
                            ))}
                        </div>
                      </div>

                      <div style={{ background: '#0f172a', color: '#e2e8f0', borderRadius: 8, padding: 14 }}>
                        <div style={{ fontSize: 11.5, color: '#94a3b8', marginBottom: 8 }}>
                          Copy-paste ngspice snippet (exported automatically in bundle)
                        </div>
                        <pre style={{ margin: 0, fontFamily: 'Consolas, monospace', fontSize: 12, whiteSpace: 'pre-wrap' }}>
{selectedModel.format === 'verilog-a'
  ? `.control\npre_osdi ${selectedModel.compiledPath || `${selectedModel.modelName}.osdi`}\nrun\n.endc\n.model ${selectedModel.modelName}_inst ${selectedModel.modelName} ${selectedModel.parameters.map((p) => `${p.name}=${p.value}`).join(' ')}\nN1 ${selectedModel.terminals.map((t) => t.id).join(' ')} ${selectedModel.modelName}_inst`
  : `.include "${selectedModel.sourcePath}"\nX1 ${selectedModel.terminals.map((t) => t.id).join(' ')} ${selectedModel.modelName}`}
                        </pre>
                      </div>

                      <div style={{ fontSize: 12.5, color: '#475569', lineHeight: 1.55 }}>
                        <strong>Export Bundle</strong> saves a self-contained folder containing the{' '}
                        <code>.osdi</code> binary, original <code>.va</code>/<code>.lib</code> source,
                        ready-to-use <code>.inc.cir</code> wrapper, <code>model.json</code> manifest, and{' '}
                        <code>README.md</code> so anyone can reuse this device in any ASAP schematic or external ngspice circuit.
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b' }}>
                Select or import a device model to get started.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
