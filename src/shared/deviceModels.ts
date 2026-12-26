/**
 * Shared device-model contracts for ASAP.
 *
 * These types are deliberately renderer- and Electron-independent so the
 * schematic editor, model library, and simulation process can share one
 * canonical representation.
 */

export type DeviceModelFormat = 'spice' | 'verilog-a'
export type DeviceModelStatus = 'draft' | 'ready' | 'compile-error'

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
  /** Verilog-A module name or SPICE model/subcircuit name. */
  modelName: string
  /** Relative path inside ASAP's managed device-model directory. */
  sourcePath: string
  /** Relative path to compiled OSDI output for Verilog-A models. */
  compiledPath?: string
  terminals: DeviceTerminal[]
  parameters: DeviceModelParameter[]
  status: DeviceModelStatus
  /** Compiler output or a user-facing explanation when compilation fails. */
  diagnostics?: string
  createdAt: string
  updatedAt: string
}

export interface DeviceModelValidationResult {
  valid: boolean
  errors: string[]
}

/**
 * Validate the model metadata before it is persisted or used to create a
 * schematic component. File paths are relative and may not escape the model
 * library directory.
 */
export function validateDeviceModel(model: DeviceModelRecord): DeviceModelValidationResult {
  const errors: string[] = []
  const identifier = /^[A-Za-z_][A-Za-z0-9_$]*$/

  if (!model.id.trim()) errors.push('A model ID is required.')
  if (!model.name.trim()) errors.push('A display name is required.')
  if (!identifier.test(model.modelName)) {
    errors.push('Model name must be a valid Verilog-A/SPICE identifier.')
  }
  if (!model.sourcePath.trim()) errors.push('A source file path is required.')
  if (
    model.sourcePath.startsWith('/') ||
    model.sourcePath.startsWith('\\') ||
    model.sourcePath.split(/[\\/]/).includes('..') ||
    /[\r\n\0]/.test(model.sourcePath)
  ) {
    errors.push('Source path must stay inside the managed device-model directory.')
  }
  if (model.format === 'verilog-a' && model.status === 'ready' && !model.compiledPath) {
    errors.push('A Verilog-A model must have a compiled OSDI file before it is marked ready.')
  }
  if (model.compiledPath) {
    if (
      model.compiledPath.startsWith('/') ||
      model.compiledPath.startsWith('\\') ||
      model.compiledPath.split(/[\\/]/).includes('..') ||
      /[\r\n\0]/.test(model.compiledPath)
    ) {
      errors.push('Compiled path must stay inside the managed device-model directory.')
    }
  }

  if (model.terminals.length === 0) errors.push('At least one terminal is required.')
  const terminalIds = new Set<string>()
  const terminalOrders = new Set<number>()
  for (const terminal of model.terminals) {
    if (!identifier.test(terminal.id)) errors.push(`Invalid terminal ID: ${terminal.id}`)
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
    if (!identifier.test(parameter.name)) errors.push(`Invalid parameter name: ${parameter.name}`)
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
