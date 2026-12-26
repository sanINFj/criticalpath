/**
 * Pure TypeScript parser for Verilog-A (.va) modules and SPICE .model/.subckt headers.
 *
 * Extracts module/model identity, exact ordered terminal list, and parameter
 * declarations without running any compiler or shell command.
 */

import type { DeviceModelParameter, DeviceTerminal } from './deviceModels'

export interface ParsedDeviceHeader {
  format: 'verilog-a' | 'spice'
  modelName: string | null
  spiceKind?: 'model' | 'subckt'
  spiceBaseType?: string
  terminals: DeviceTerminal[]
  parameters: DeviceModelParameter[]
  warnings: string[]
}

/** Strip C/Verilog-A block comments and single-line comments while preserving newlines. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

/**
 * Parse a Verilog-A source file for its primary module name, ordered terminals,
 * and `parameter real/integer` declarations.
 */
export function parseVerilogASource(source: string): ParsedDeviceHeader {
  const warnings: string[] = []
  const cleaned = stripComments(source)

  // Match `module name (a, b, c);`
  const moduleMatch = cleaned.match(/\bmodule\s+([A-Za-z_][A-Za-z0-9_$]*)\s*\(([^)]*)\)\s*;/)
  if (!moduleMatch) {
    return {
      format: 'verilog-a',
      modelName: null,
      terminals: [],
      parameters: [],
      warnings: ['No Verilog-A `module <name>(<terminals>);` declaration found.']
    }
  }

  const modelName = moduleMatch[1]
  const rawPorts = moduleMatch[2]
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)

  const terminals: DeviceTerminal[] = rawPorts.map((port, idx) => ({
    id: port.replace(/[^A-Za-z0-9_$]/g, '_'),
    name: port.toUpperCase(),
    order: idx
  }))

  if (terminals.length === 0) {
    warnings.push(`Module "${modelName}" declares no terminals.`)
  }

  // Extract parameter declarations: parameter real/integer name = default [from ...];
  const parameters: DeviceModelParameter[] = []
  const seenParams = new Set<string>()
  const paramRegex =
    /\bparameter\s+(?:real|integer|string)?\s*([A-Za-z_][A-Za-z0-9_$]*)\s*=\s*([^\s;,]+)/g

  let match: RegExpExecArray | null
  while ((match = paramRegex.exec(cleaned)) !== null) {
    const name = match[1]
    const rawValue = match[2].replace(/^["']|["']$/g, '').trim()
    if (seenParams.has(name)) continue
    seenParams.add(name)

    const numeric = Number(rawValue)
    parameters.push({
      name,
      value: Number.isFinite(numeric) && /^[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?$/.test(rawValue) ? numeric : rawValue
    })
  }

  return {
    format: 'verilog-a',
    modelName,
    terminals,
    parameters,
    warnings
  }
}

/**
 * Parse a native SPICE `.model` or `.subckt` source snippet to infer its name,
 * terminals, and parameters.
 */
export function parseSpiceModelSource(source: string): ParsedDeviceHeader {
  const warnings: string[] = []
  const lines = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('*') && !l.startsWith(';'))

  // Join SPICE continuation lines starting with '+'
  const joined: string[] = []
  for (const line of lines) {
    if (line.startsWith('+') && joined.length > 0) {
      joined[joined.length - 1] += ' ' + line.slice(1).trim()
    } else {
      joined.push(line)
    }
  }

  // Check .subckt first
  const subcktLine = joined.find((l) => /^\.subckt\s+/i.test(l))
  if (subcktLine) {
    const tokens = subcktLine.replace(/^\.subckt\s+/i, '').split(/\s+/).filter(Boolean)
    const modelName = tokens[0] || null
    const terminals: DeviceTerminal[] = []
    const parameters: DeviceModelParameter[] = []

    for (let i = 1; i < tokens.length; i++) {
      const tok = tokens[i]
      if (/^params:$/i.test(tok)) continue
      if (tok.includes('=')) {
        const [k, v] = tok.split('=')
        if (k && v !== undefined) {
          parameters.push({ name: k, value: v })
        }
      } else {
        terminals.push({
          id: tok.replace(/[^A-Za-z0-9_$]/g, '_'),
          name: tok.toUpperCase(),
          order: terminals.length
        })
      }
    }

    return {
      format: 'spice',
      modelName,
      spiceKind: 'subckt',
      terminals,
      parameters,
      warnings
    }
  }

  // Check .model
  const modelLine = joined.find((l) => /^\.model\s+/i.test(l))
  if (modelLine) {
    const m = modelLine.match(/^\.model\s+([A-Za-z_][A-Za-z0-9_$]*)\s+([A-Za-z_][A-Za-z0-9_$]*)\s*(.*)$/i)
    if (!m) {
      return {
        format: 'spice',
        modelName: null,
        terminals: [],
        parameters: [],
        warnings: ['Could not parse `.model` directive syntax.']
      }
    }

    const modelName = m[1]
    const baseType = m[2].toUpperCase()
    const paramText = m[3].replace(/[()]/g, ' ')

    let pinIds: string[] = ['p', 'n']
    if (['NMOS', 'PMOS'].includes(baseType)) pinIds = ['d', 'g', 's', 'b']
    else if (['NPN', 'PNP'].includes(baseType)) pinIds = ['c', 'b', 'e']
    else if (['NJF', 'PJF'].includes(baseType)) pinIds = ['d', 'g', 's']
    else if (baseType === 'D') pinIds = ['a', 'k']

    const terminals: DeviceTerminal[] = pinIds.map((id, idx) => ({
      id,
      name: id.toUpperCase(),
      order: idx
    }))

    const parameters: DeviceModelParameter[] = []
    const kvRe = /([A-Za-z_][A-Za-z0-9_$]*)\s*=\s*([^\s,]+)/g
    let kv: RegExpExecArray | null
    while ((kv = kvRe.exec(paramText)) !== null) {
      parameters.push({ name: kv[1], value: kv[2] })
    }

    return {
      format: 'spice',
      modelName,
      spiceKind: 'model',
      spiceBaseType: baseType,
      terminals,
      parameters,
      warnings
    }
  }

  return {
    format: 'spice',
    modelName: null,
    terminals: [],
    parameters: [],
    warnings: ['No SPICE `.model` or `.subckt` declaration found.']
  }
}

/**
 * Starter Verilog-A template for creating a new compact device model.
 */
export const DEFAULT_VERILOG_A_TEMPLATE = `\`include "constants.vams"
\`include "disciplines.vams"

// Simple nonlinear diode/resistor compact model for ASAP + OpenVAF
module custom_resistor(p, n);
    inout p, n;
    electrical p, n;

    parameter real R = 1000.0 from (0:inf);
    parameter real Vnl = 0.7 from (0:inf);
    parameter real k_nl = 0.0 from [0:inf);

    analog begin
        I(p, n) <+ V(p, n) / R + k_nl * (V(p, n) / Vnl) * (V(p, n) / Vnl);
    end
endmodule
`

/**
 * Starter 4-terminal compact MOSFET template in Verilog-A (Level-1 style).
 */
export const MOSFET_VERILOG_A_TEMPLATE = `\`include "constants.vams"
\`include "disciplines.vams"

// Compact Shichman-Hodges NMOS model for ASAP + OpenVAF
module custom_nmos(d, g, s, b);
    inout d, g, s, b;
    electrical d, g, s, b;

    parameter real Vth = 0.45 from (0:inf);
    parameter real Kp = 200e-6 from (0:inf);
    parameter real W = 1e-6 from (0:inf);
    parameter real L = 1e-7 from (0:inf);
    parameter real lambda = 0.02 from [0:inf);

    real vgs, vds, vov, ids, beta;

    analog begin
        vgs = V(g, s);
        vds = V(d, s);
        beta = Kp * (W / L);
        vov = vgs - Vth;

        if (vov <= 0.0) begin
            ids = 1e-12 * vds;
        end else if (vds < vov) begin
            ids = beta * (vov * vds - 0.5 * vds * vds) * (1.0 + lambda * vds);
        end else begin
            ids = 0.5 * beta * vov * vov * (1.0 + lambda * vds);
        end

        I(d, s) <+ ids;
    end
endmodule
`
