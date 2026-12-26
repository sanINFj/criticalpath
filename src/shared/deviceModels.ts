/**
 * Shared device-model contracts for ASAP.
 *
 * These types are deliberately renderer- and Electron-independent so the
 * schematic editor, model library, and simulation process can share one
 * canonical representation.
 */

export type DeviceModelFormat = 'spice' | 'verilog-a'
export type DeviceModelStatus = 'draft' | 'ready' | 'compile-error'
export type DeviceModelOrigin = 'builtin-osdi' | 'custom-verilog-a' | 'custom-spice'
export type DeviceModelCategory =
  | 'mosfet'
  | 'finfet'
  | 'hemt'
  | 'bjt'
  | 'resistor'
  | 'diode'
  | 'custom'

export interface DeviceTerminal {
  /** Stable terminal key used by pin mapping (for example: d, g, s, b). */
  id: string
  /** Human-readable terminal label. */
  name: string
  /** Zero-based order expected by the model declaration. */
  order: number
}

export interface DeviceModelParameter {
  name: string
  value: string | number
  unit?: string
  description?: string
}

export interface DeviceModelRecord {
  /** Stable application-level identifier; do not use a filename as identity. */
  id: string
  name: string
  description?: string
  format: DeviceModelFormat
  origin?: DeviceModelOrigin
  category?: DeviceModelCategory
  /** Verilog-A module name or SPICE model/subcircuit name. */
  modelName: string
  /** Relative path inside ASAP's managed device-model directory (or bundled filename for builtin-osdi). */
  sourcePath: string
  /** Relative path to compiled OSDI output for Verilog-A models. */
  compiledPath?: string
  /** True when the model is shipped read-only inside the bundled ngspice OSDI library. */
  readOnly?: boolean
  /** Optional inline source snippet/preview for the model workspace. */
  sourceCode?: string
  terminals: DeviceTerminal[]
  parameters: DeviceModelParameter[]
  status: DeviceModelStatus
  /** Compiler output or a user-facing explanation when compilation fails. */
  diagnostics?: string
  version?: string
  createdAt: string
  updatedAt: string
}

export interface DeviceModelValidationResult {
  valid: boolean
  errors: string[]
}

export interface OpenvafToolchainStatus {
  available: boolean
  executablePath?: string
  version?: string
  error?: string
}

export interface DeviceToolchainStatus {
  openvaf: OpenvafToolchainStatus
  ngspiceAvailable: boolean
  ngspiceVersion?: string
  osdiSupported: boolean
  bundledOsdiCount: number
}

export interface DeviceCompileResult {
  success: boolean
  model: DeviceModelRecord
  stdout: string
  stderr: string
  exitCode: number | null
  elapsedMs: number
  loadVerified: boolean
  error?: string
}

export type CharacterizationMode = 'iv-2t' | 'id-vds' | 'id-vgs' | 'ic-vce'

export interface DeviceCharacterizationRequest {
  modelId: string
  mode: CharacterizationMode
  sweepStart: number
  sweepStop: number
  sweepStep: number
  biasVoltage: number
  parameterOverrides?: Record<string, string | number>
}

export interface DeviceCharacterizationMetrics {
  iMax?: number
  iMin?: number
  iOn?: number
  iOff?: number
  onOffRatio?: number
  vthEst?: number
  gmMax?: number
  rEff?: number
}

export interface DeviceCharacterizationResult {
  success: boolean
  modelId: string
  modelName: string
  mode: CharacterizationMode
  xLabel: string
  yLabel: string
  xValues: number[]
  yValues: number[]
  netlist: string
  metrics: DeviceCharacterizationMetrics
  elapsedMs: number
  error?: string
  stdout?: string
  stderr?: string
}

export interface DeviceExportResult {
  success: boolean
  canceled?: boolean
  exportDir?: string
  files?: string[]
  error?: string
}

const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_$]*$/

/**
 * Ensure a relative model path cannot escape the managed model directory.
 * Rejects absolute Unix/Windows paths, drive letters, parent traversals, and control chars.
 */
export function isSafeRelativeModelPath(filePath: string): boolean {
  if (!filePath || !filePath.trim()) return false
  if (filePath.startsWith('/') || filePath.startsWith('\\')) return false
  if (/^[A-Za-z]:/.test(filePath)) return false
  if (/[\r\n\0]/.test(filePath)) return false
  const segments = filePath.split(/[\\/]/)
  if (segments.some((seg) => seg === '..')) return false
  return true
}

/**
 * Validate the model metadata before it is persisted or used to create a
 * schematic component. File paths are relative and may not escape the model
 * library directory.
 */
export function validateDeviceModel(model: DeviceModelRecord): DeviceModelValidationResult {
  const errors: string[] = []

  if (!model.id.trim()) errors.push('A model ID is required.')
  if (!model.name.trim()) errors.push('A display name is required.')
  if (!IDENTIFIER_RE.test(model.modelName)) {
    errors.push('Model name must be a valid Verilog-A/SPICE identifier.')
  }
  if (!model.sourcePath.trim()) {
    errors.push('A source file path is required.')
  } else if (!isSafeRelativeModelPath(model.sourcePath)) {
    errors.push('Source path must stay inside the managed device-model directory.')
  }
  if (model.format === 'verilog-a' && model.status === 'ready' && !model.compiledPath) {
    errors.push('A Verilog-A model must have a compiled OSDI file before it is marked ready.')
  }
  if (model.compiledPath && !isSafeRelativeModelPath(model.compiledPath)) {
    errors.push('Compiled path must stay inside the managed device-model directory.')
  }

  if (model.terminals.length === 0) errors.push('At least one terminal is required.')
  const terminalIds = new Set<string>()
  const terminalOrders = new Set<number>()
  for (const terminal of model.terminals) {
    if (!IDENTIFIER_RE.test(terminal.id)) errors.push(`Invalid terminal ID: ${terminal.id}`)
    if (!terminal.name.trim()) errors.push(`Terminal ${terminal.id} needs a display name.`)
    if (!Number.isInteger(terminal.order) || terminal.order < 0) {
      errors.push(`Terminal ${terminal.id} has an invalid order.`)
    }
    if (terminalIds.has(terminal.id)) errors.push(`Duplicate terminal ID: ${terminal.id}`)
    if (terminalOrders.has(terminal.order)) {
      errors.push(`Duplicate terminal order: ${terminal.order}`)
    }
    terminalIds.add(terminal.id)
    terminalOrders.add(terminal.order)
  }

  const parameterNames = new Set<string>()
  for (const parameter of model.parameters) {
    if (!IDENTIFIER_RE.test(parameter.name)) errors.push(`Invalid parameter name: ${parameter.name}`)
    if (parameterNames.has(parameter.name)) errors.push(`Duplicate parameter: ${parameter.name}`)
    if (String(parameter.value).trim() === '') {
      errors.push(`Parameter ${parameter.name} needs a value.`)
    }
    parameterNames.add(parameter.name)
  }

  return { valid: errors.length === 0, errors }
}

/** Return terminals in the exact positional order expected by a simulator. */
export function getOrderedDeviceTerminals(model: DeviceModelRecord): DeviceTerminal[] {
  return [...model.terminals].sort((a, b) => a.order - b.order)
}

/** Format parameter overrides into a valid SPICE `.model` argument string. */
export function formatModelParameters(
  params: DeviceModelParameter[] | Record<string, string | number>
): string {
  const entries: [string, string | number][] = Array.isArray(params)
    ? params.map((p) => [p.name, p.value])
    : Object.entries(params)
  return entries
    .filter(([k, v]) => IDENTIFIER_RE.test(k) && String(v).trim() !== '')
    .map(([k, v]) => `${k}=${String(v).trim()}`)
    .join(' ')
}

/** Produce a clean, safe model ID slug from a display name or filename. */
export function sanitizeModelId(input: string): string {
  const base = input
    .trim()
    .toLowerCase()
    .replace(/\.(va|osdi|lib|cir|mod|sp)$/i, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base || 'custom-model'
}
