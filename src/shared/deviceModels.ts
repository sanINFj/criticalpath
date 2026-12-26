/**
 * Shared device-model contracts for ASAP.
 *
 * These types are independent of Electron and React so the model library,
 * schematic editor, and simulator can share one canonical representation.
 */

export type DeviceModelFormat = 'spice' | 'verilog-a'
export type DeviceModelStatus = 'draft' | 'ready' | 'compile-error'

export interface DeviceTerminal {
  /** Stable key used by schematic pin mapping (for example: d, g, s, b). */
  id: string
  /** Human-readable terminal label. */
  name: string
  /** Zero-based positional order required by the model declaration. */
  order: number
}

export interface DeviceModelParameter {
  name: string
  value: string | number
  unit?: string
  description?: string
}

export interface DeviceModelRecord {
  /** Stable application identity; do not use a filename as the identity. */
  id: string
  name: string
  description?: string
  format: DeviceModelFormat
  /** Verilog-A module name or SPICE model/subcircuit name. */
  modelName: string
  /** Relative path inside ASAP's managed model directory. */
  sourcePath: string
  /** Relative path to the compiled OSDI artifact, for Verilog-A models. */
  compiledPath?: string
  terminals: DeviceTerminal[]
  parameters: DeviceModelParameter[]
  status: DeviceModelStatus
  diagnostics?: string
  createdAt: string
  updatedAt: string
}

export interface DeviceModelValidationResult {
  valid: boolean
  errors: string[]
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_$]*$/

function isSafeRelativeModelPath(path: string): boolean {
  return Boolean(path.trim()) &&
    !path.startsWith('/') &&
    !path.startsWith('\\\\') &&
    !path.split(/[\\/]/).includes('..') &&
    !/[\\r\\n\\0]/.test(path)
}

/** Validate model metadata before persistence or simulator use. */
export function validateDeviceModel(model: DeviceModelRecord): DeviceModelValidationResult {
  const errors: string[] = []

  if (!model.id.trim()) errors.push('A model ID is required.')
  if (!model.name.trim()) errors.push('A display name is required.')
  if (!IDENTIFIER.test(model.modelName)) {
    errors.push('Model name must be a valid Verilog-A/SPICE identifier.')
  }
  if (!isSafeRelativeModelPath(model.sourcePath)) {
    errors.push('Source path must stay inside the managed device-model directory.')
  }
  if (model.format === 'verilog-a' && model.status === 'ready' && !model.compiledPath) {
    errors.push('A Verilog-A model needs a compiled OSDI file before it can be marked ready.')
  }
  if (model.compiledPath && !isSafeRelativeModelPath(model.compiledPath)) {
    errors.push('Compiled path must stay inside the managed device-model directory.')
  }
  if (model.terminals.length === 0) errors.push('At least one terminal is required.')

  const terminalIds = new Set<string>()
  const terminalOrders = new Set<number>()
  for (const terminal of model.terminals) {
    if (!IDENTIFIER.test(terminal.id)) errors.push(`Invalid terminal ID: ${terminal.id}`)
    if (!terminal.name.trim()) errors.push(`Terminal ${terminal.id} needs a display name.`)
    if (!Number.isInteger(terminal.order) || terminal.order < 0) {
      errors.push(`Terminal ${terminal.id} has an invalid order.`)
    }
    if (terminalIds.has(terminal.id)) errors.push(`Duplicate terminal ID: ${terminal.id}`)
    if (terminalOrders.has(terminal.order)) errors.push(`Duplicate terminal order: ${terminal.order}`)
    terminalIds.add(terminal.id)
    terminalOrders.add(terminal.order)
  }

  const parameterNames = new Set<string>()
  for (const parameter of model.parameters) {
    if (!IDENTIFIER.test(parameter.name)) errors.push(`Invalid parameter name: ${parameter.name}`)
    if (parameterNames.has(parameter.name)) errors.push(`Duplicate parameter: ${parameter.name}`)
    if (String(parameter.value).trim() === '') {
      errors.push(`Parameter ${parameter.name} needs a value.`)
    }
    parameterNames.add(parameter.name)
  }

  return { valid: errors.length === 0, errors }
}

/** Return terminals in the exact positional order expected by the simulator. */
export function getOrderedDeviceTerminals(model: DeviceModelRecord): DeviceTerminal[] {
  return [...model.terminals].sort((a, b) => a.order - b.order)
}
