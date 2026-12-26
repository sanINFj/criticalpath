/**
 * Managed Device Model Library, OpenVAF Compiler, Characterization & Export Service
 * (Electron Main Process)
 *
 * Implements ASAP Milestones 1–3:
 *  - Safe managed storage for Verilog-A (.va) and SPICE (.model/.subckt) device models
 *  - Auto-registration of the 14 precompiled OSDI compact models bundled with ngspice-44.2
 *  - User-installed OpenVAF compiler detection & safe compilation with load smoke tests
 *  - Built-in device characterization sweeps (I-V, Id-Vds, Id-Vgs, Ic-Vce) + metric extraction
 *  - Portable self-contained export bundles (.va + .osdi + .inc.cir + model.json + README.md)
 */

import { spawn, execSync } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import { app } from 'electron'
import {
  getOrderedDeviceTerminals,
  isSafeRelativeModelPath,
  sanitizeModelId,
  validateDeviceModel,
  type CharacterizationMode,
  type DeviceCharacterizationMetrics,
  type DeviceCharacterizationRequest,
  type DeviceCharacterizationResult,
  type DeviceCompileResult,
  type DeviceExportResult,
  type DeviceModelCategory,
  type DeviceModelFormat,
  type DeviceModelParameter,
  type DeviceModelRecord,
  type DeviceTerminal,
  type DeviceToolchainStatus,
  type OpenvafToolchainStatus
} from '../shared/deviceModels'
import { parseSpiceModelSource, parseVerilogASource } from '../shared/verilogAParser'
import {
  findBundledOsdiDirectory,
  getNgspiceStatus,
  listBundledOsdiModels,
  runNgspiceSimulation,
  testOsdiModelLoad
} from './spiceRunner'

const MAX_SOURCE_BYTES = 2 * 1024 * 1024 // 2 MB limit for imported model source files
const COMPILE_TIMEOUT_MS = 60_000
const REGISTRY_FILENAME = 'registry.json'

interface BundledOsdiSpec {
  id: string
  filename: string
  name: string
  modelName: string
  category: DeviceModelCategory
  description: string
  terminals: DeviceTerminal[]
  parameters: DeviceModelParameter[]
}

/**
 * Curated metadata for the 14 precompiled OSDI compact models bundled inside
 * `simulation/ngspice/Spice64/lib/ngspice/`. Module names verified against ngspice-44.2.
 */
const BUNDLED_OSDI_SPECS: BundledOsdiSpec[] = [
  {
    id: 'builtin-bsim480',
    filename: 'bsim480.osdi',
    name: 'BSIM4.8.0 MOSFET (OSDI)',
    modelName: 'bsim4va',
    category: 'mosfet',
    description: 'Industry-standard bulk CMOS compact model (OpenVAF/OSDI Verilog-A build).',
    terminals: [
      { id: 'd', name: 'D', order: 0 },
      { id: 'g', name: 'G', order: 1 },
      { id: 's', name: 'S', order: 2 },
      { id: 'b', name: 'B', order: 3 }
    ],
    parameters: [
      { name: 'TYPE', value: 1, description: '1 = NMOS, -1 = PMOS' },
      { name: 'L', value: '1e-7', unit: 'm' },
      { name: 'W', value: '1e-6', unit: 'm' }
    ]
  },
  {
    id: 'builtin-bsimcmg',
    filename: 'BSIMCMG.osdi',
    name: 'BSIM-CMG FinFET / GAA (OSDI)',
    modelName: 'bsimcmg_va',
    category: 'finfet',
    description: 'Berkeley Common Multi-Gate compact model for FinFET, Nanosheet & GAA transistors.',
    terminals: [
      { id: 'd', name: 'D', order: 0 },
      { id: 'g', name: 'G', order: 1 },
      { id: 's', name: 'S', order: 2 },
      { id: 'e', name: 'E', order: 3 }
    ],
    parameters: [
      { name: 'TYPE', value: 1, description: '1 = nFinFET, 0 = pFinFET' },
      { name: 'L', value: '30e-9', unit: 'm' },
      { name: 'NFIN', value: 1 }
    ]
  },
  {
    id: 'builtin-bsimbulk107',
    filename: 'BSIMBULK107.osdi',
    name: 'BSIM-BULK 107 MOSFET (OSDI)',
    modelName: 'bsimbulk',
    category: 'mosfet',
    description: 'Charge-based bulk MOSFET model (BSIM6 successor) compiled via OpenVAF.',
    terminals: [
      { id: 'd', name: 'D', order: 0 },
      { id: 'g', name: 'G', order: 1 },
      { id: 's', name: 'S', order: 2 },
      { id: 'b', name: 'B', order: 3 }
    ],
    parameters: [
      { name: 'TYPE', value: 1, description: '1 = NMOS, -1 = PMOS' },
      { name: 'L', value: '1e-7', unit: 'm' },
      { name: 'W', value: '1e-6', unit: 'm' }
    ]
  },
  {
    id: 'builtin-bsimbulk106',
    filename: 'BSIMBULK106.osdi',
    name: 'BSIM-BULK 106 MOSFET (OSDI)',
    modelName: 'bsimbulk',
    category: 'mosfet',
    description: 'BSIM-BULK 106 compact model for analog/RF bulk CMOS simulation.',
    terminals: [
      { id: 'd', name: 'D', order: 0 },
      { id: 'g', name: 'G', order: 1 },
      { id: 's', name: 'S', order: 2 },
      { id: 'b', name: 'B', order: 3 }
    ],
    parameters: [
      { name: 'TYPE', value: 1, description: '1 = NMOS, -1 = PMOS' },
      { name: 'L', value: '1e-7', unit: 'm' },
      { name: 'W', value: '1e-6', unit: 'm' }
    ]
  },
  {
    id: 'builtin-asmhemt',
    filename: 'asmhemt.osdi',
    name: 'ASM-HEMT GaN Transistor (OSDI)',
    modelName: 'asmhemt',
    category: 'hemt',
    description: 'Industry-standard surface-potential compact model for AlGaN/GaN HEMTs.',
    terminals: [
      { id: 'd', name: 'D', order: 0 },
      { id: 'g', name: 'G', order: 1 },
      { id: 's', name: 'S', order: 2 }
    ],
    parameters: [
      { name: 'L', value: '0.25e-6', unit: 'm' },
      { name: 'W', value: '100e-6', unit: 'm' }
    ]
  },
  {
    id: 'builtin-psp103',
    filename: 'psp103_nqs.osdi',
    name: 'PSP 103.8 NQS MOSFET (OSDI)',
    modelName: 'PSPNQS103VA',
    category: 'mosfet',
    description: 'Surface-potential-based MOS model with non-quasi-static RF effects.',
    terminals: [
      { id: 'd', name: 'D', order: 0 },
      { id: 'g', name: 'G', order: 1 },
      { id: 's', name: 'S', order: 2 },
      { id: 'b', name: 'B', order: 3 }
    ],
    parameters: [
      { name: 'TYPE', value: 1, description: '1 = NMOS, -1 = PMOS' },
      { name: 'L', value: '1e-7', unit: 'm' },
      { name: 'W', value: '1e-6', unit: 'm' }
    ]
  },
  {
    id: 'builtin-ekv3',
    filename: 'EKV3.osdi',
    name: 'EKV3 RF MOSFET (OSDI)',
    modelName: 'ekv3_rf',
    category: 'mosfet',
    description: 'EKV3 compact MOS model suited for low-power analog & RF IC design.',
    terminals: [
      { id: 'd', name: 'D', order: 0 },
      { id: 'g', name: 'G', order: 1 },
      { id: 's', name: 'S', order: 2 },
      { id: 'b', name: 'B', order: 3 }
    ],
    parameters: [
      { name: 'TYPE', value: 1, description: '1 = NMOS, -1 = PMOS' },
      { name: 'L', value: '1e-7', unit: 'm' },
      { name: 'W', value: '1e-6', unit: 'm' }
    ]
  },
  {
    id: 'builtin-hicuml0',
    filename: 'HICUMl0-2.0.osdi',
    name: 'HICUM/L0 v2.0 SiGe HBT (OSDI)',
    modelName: 'hicumL0va',
    category: 'bjt',
    description: 'High-current compact model (Level 0) for bipolar and SiGe HBT devices.',
    terminals: [
      { id: 'c', name: 'C', order: 0 },
      { id: 'b', name: 'B', order: 1 },
      { id: 'e', name: 'E', order: 2 },
      { id: 's', name: 'S', order: 3 }
    ],
    parameters: []
  },
  {
    id: 'builtin-hicuml2',
    filename: 'hicumL2_v31.osdi',
    name: 'HICUM/L2 v3.1 SiGe HBT (OSDI)',
    modelName: 'hicumL2va',
    category: 'bjt',
    description: 'Full physics-based high-speed SiGe HBT compact model (Level 2).',
    terminals: [
      { id: 'c', name: 'C', order: 0 },
      { id: 'b', name: 'B', order: 1 },
      { id: 'e', name: 'E', order: 2 },
      { id: 's', name: 'S', order: 3 }
    ],
    parameters: []
  },
  {
    id: 'builtin-bjt504t',
    filename: 'bjt504t.osdi',
    name: 'MEXTRAM 504T BJT (OSDI)',
    modelName: 'bjt504tva',
    category: 'bjt',
    description: 'NXP/TU Delft MEXTRAM 504 bipolar transistor model with self-heating.',
    terminals: [
      { id: 'c', name: 'C', order: 0 },
      { id: 'b', name: 'B', order: 1 },
      { id: 'e', name: 'E', order: 2 },
      { id: 's', name: 'S', order: 3 }
    ],
    parameters: []
  },
  {
    id: 'builtin-bjt505t',
    filename: 'bjt505t.osdi',
    name: 'MEXTRAM 505T BJT (OSDI)',
    modelName: 'bjt505t_va',
    category: 'bjt',
    description: 'MEXTRAM 505 advanced SiGe HBT / bipolar compact model with thermal node.',
    terminals: [
      { id: 'c', name: 'C', order: 0 },
      { id: 'b', name: 'B', order: 1 },
      { id: 'e', name: 'E', order: 2 },
      { id: 's', name: 'S', order: 3 }
    ],
    parameters: []
  },
  {
    id: 'builtin-vbic',
    filename: 'vbic_4T_et_cf.osdi',
    name: 'VBIC 4T Self-Heating BJT (OSDI)',
    modelName: 'vbic_4T_et_cf',
    category: 'bjt',
    description: 'Vertical Bipolar Inter-Company 4-terminal electrothermal compact model.',
    terminals: [
      { id: 'c', name: 'C', order: 0 },
      { id: 'b', name: 'B', order: 1 },
      { id: 'e', name: 'E', order: 2 },
      { id: 's', name: 'S', order: 3 }
    ],
    parameters: []
  },
  {
    id: 'builtin-r2cmc',
    filename: 'r2_cmc.osdi',
    name: 'CMC 2-Terminal Resistor (OSDI)',
    modelName: 'r2_cmc',
    category: 'resistor',
    description: 'Compact Model Coalition 2-terminal nonlinear resistor (ideal OSDI smoke test).',
    terminals: [
      { id: 'p', name: 'P', order: 0 },
      { id: 'n', name: 'N', order: 1 }
    ],
    parameters: []
  },
  {
    id: 'builtin-r3cmc',
    filename: 'r3_cmc.osdi',
    name: 'CMC 3-Terminal Resistor (OSDI)',
    modelName: 'r3_cmc',
    category: 'resistor',
    description: 'Compact Model Coalition 3-terminal diffused resistor with substrate coupling.',
    terminals: [
      { id: 'p', name: 'P', order: 0 },
      { id: 'n', name: 'N', order: 1 },
      { id: 'b', name: 'B', order: 2 }
    ],
    parameters: []
  }
]

let customManagedDirOverride: string | null = null

export function setManagedDeviceModelsDirForTesting(dirPath: string | null): void {
  customManagedDirOverride = dirPath
}

export function getManagedDeviceModelsDir(): string {
  if (customManagedDirOverride) {
    fs.mkdirSync(customManagedDirOverride, { recursive: true })
    return customManagedDirOverride
  }
  const baseDir =
    app && typeof app.getPath === 'function'
      ? path.join(app.getPath('userData'), 'device-models')
      : path.join(process.cwd(), '.asap-device-models')
  fs.mkdirSync(baseDir, { recursive: true })
  return baseDir
}

function getRegistryPath(): string {
  return path.join(getManagedDeviceModelsDir(), REGISTRY_FILENAME)
}

/**
 * Safely resolve a relative path inside ASAP's managed device-model directory.
 * Throws if path escapes the directory.
 */
export function resolveManagedPath(relativePath: string): string {
  if (!isSafeRelativeModelPath(relativePath)) {
    throw new Error(`Unsafe model path rejected: ${relativePath}`)
  }
  const root = path.resolve(getManagedDeviceModelsDir())
  const resolved = path.resolve(root, relativePath)
  if (!resolved.startsWith(root + path.sep) && resolved !== root) {
    throw new Error(`Path escapes managed device-model directory: ${relativePath}`)
  }
  return resolved
}

function readCustomRegistry(): DeviceModelRecord[] {
  const regPath = getRegistryPath()
  if (!fs.existsSync(regPath)) return []
  try {
    const raw = fs.readFileSync(regPath, 'utf-8')
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeCustomRegistry(records: DeviceModelRecord[]): void {
  const regPath = getRegistryPath()
  fs.mkdirSync(path.dirname(regPath), { recursive: true })
  fs.writeFileSync(regPath, JSON.stringify(records, null, 2), 'utf-8')
}

function getBundledRecords(): DeviceModelRecord[] {
  const osdiDir = findBundledOsdiDirectory()
  if (!osdiDir) return []
  const files = new Set(listBundledOsdiModels())
  const stamp = '2025-01-11T00:00:00.000Z'
  return BUNDLED_OSDI_SPECS.filter((spec) => files.has(spec.filename)).map((spec) => ({
    id: spec.id,
    name: spec.name,
    description: spec.description,
    format: 'verilog-a',
    origin: 'builtin-osdi',
    category: spec.category,
    modelName: spec.modelName,
    sourcePath: spec.filename,
    compiledPath: spec.filename,
    readOnly: true,
    terminals: spec.terminals,
    parameters: spec.parameters,
    status: 'ready',
    diagnostics: `Bundled precompiled OSDI model (${spec.filename}) verified with ngspice-44.2.`,
    version: 'bundled',
    createdAt: stamp,
    updatedAt: stamp
  }))
}

/**
 * List all available device models (bundled precompiled OSDI models + user-managed custom models).
 */
export function listDeviceModels(): DeviceModelRecord[] {
  const bundled = getBundledRecords()
  const custom = readCustomRegistry().map((rec) => {
    try {
      const srcAbs = resolveManagedPath(rec.sourcePath)
      const sourceCode = fs.existsSync(srcAbs) ? fs.readFileSync(srcAbs, 'utf-8') : rec.sourceCode
      return { ...rec, sourceCode }
    } catch {
      return rec
    }
  })
  return [...bundled, ...custom]
}

export function getDeviceModel(id: string): DeviceModelRecord | null {
  return listDeviceModels().find((m) => m.id === id) || null
}

/**
 * Resolve the absolute `.osdi` path for any Verilog-A device model (bundled or custom).
 */
export function resolveModelOsdiPath(model: DeviceModelRecord): string | null {
  if (model.format !== 'verilog-a' || !model.compiledPath) return null
  if (model.origin === 'builtin-osdi') {
    const osdiDir = findBundledOsdiDirectory()
    if (!osdiDir) return null
    const candidate = path.join(osdiDir, path.basename(model.compiledPath))
    return fs.existsSync(candidate) ? candidate : null
  }
  try {
    const abs = resolveManagedPath(model.compiledPath)
    return fs.existsSync(abs) ? abs : null
  } catch {
    return null
  }
}

export interface ImportDeviceModelInput {
  id?: string
  name: string
  description?: string
  format: DeviceModelFormat
  category?: DeviceModelCategory
  sourceCode: string
  filename?: string
  modelName?: string
  terminals?: DeviceTerminal[]
  parameters?: DeviceModelParameter[]
}

/**
 * Import or create a custom Verilog-A (.va) or SPICE (.lib/.mod) device model inside
 * ASAP's managed model directory. Does NOT compile or execute the source automatically.
 */
export function importDeviceModel(input: ImportDeviceModelInput): {
  success: boolean
  model?: DeviceModelRecord
  errors?: string[]
} {
  if (!input.sourceCode || !input.sourceCode.trim()) {
    return { success: false, errors: ['Model source code cannot be empty.'] }
  }
  if (Buffer.byteLength(input.sourceCode, 'utf-8') > MAX_SOURCE_BYTES) {
    return {
      success: false,
      errors: [`Model source exceeds the ${MAX_SOURCE_BYTES / (1024 * 1024)} MB safety limit.`]
    }
  }

  const parsed =
    input.format === 'verilog-a'
      ? parseVerilogASource(input.sourceCode)
      : parseSpiceModelSource(input.sourceCode)

  const id = sanitizeModelId(input.id || input.name || parsed.modelName || 'custom-device')
  const existingAll = listDeviceModels()
  if (existingAll.some((m) => m.id === id)) {
    return { success: false, errors: [`A device model with ID "${id}" already exists.`] }
  }

  const modelName = input.modelName || parsed.modelName || sanitizeModelId(id).replace(/-/g, '_')
  const terminals =
    input.terminals && input.terminals.length > 0
      ? input.terminals
      : parsed.terminals.length > 0
        ? parsed.terminals
        : [
            { id: 'p', name: 'P', order: 0 },
            { id: 'n', name: 'N', order: 1 }
          ]
  const parameters = input.parameters ?? parsed.parameters
  const ext = input.format === 'verilog-a' ? '.va' : '.lib'
  const safeFile = `${sanitizeModelId(modelName)}${ext}`
  const relativeSourcePath = path.posix.join(id, safeFile)
  const now = new Date().toISOString()

  const record: DeviceModelRecord = {
    id,
    name: input.name.trim() || modelName,
    description: input.description?.trim(),
    format: input.format,
    origin: input.format === 'verilog-a' ? 'custom-verilog-a' : 'custom-spice',
    category: input.category || 'custom',
    modelName,
    sourcePath: relativeSourcePath,
    readOnly: false,
    terminals,
    parameters,
    status: input.format === 'spice' ? 'ready' : 'draft',
    diagnostics:
      parsed.warnings.length > 0
        ? parsed.warnings.join(' ')
        : input.format === 'verilog-a'
          ? 'Saved as draft. Click Compile (OpenVAF) to generate an OSDI plugin.'
          : 'SPICE model saved and ready for use.',
    version: '1.0.0',
    createdAt: now,
    updatedAt: now
  }

  const validation = validateDeviceModel(record)
  if (!validation.valid) {
    return { success: false, errors: validation.errors }
  }

  const absSource = resolveManagedPath(relativeSourcePath)
  fs.mkdirSync(path.dirname(absSource), { recursive: true })
  fs.writeFileSync(absSource, input.sourceCode, 'utf-8')

  const custom = readCustomRegistry()
  custom.push(record)
  writeCustomRegistry(custom)

  return { success: true, model: { ...record, sourceCode: input.sourceCode } }
}

/**
 * Update the source code of an existing custom model and re-parse its module header.
 * Verilog-A models are reset to `draft` until explicitly recompiled.
 */
export function saveDeviceModelSource(
  id: string,
  sourceCode: string,
  name?: string
): { success: boolean; model?: DeviceModelRecord; errors?: string[] } {
  if (Buffer.byteLength(sourceCode, 'utf-8') > MAX_SOURCE_BYTES) {
    return {
      success: false,
      errors: [`Model source exceeds the ${MAX_SOURCE_BYTES / (1024 * 1024)} MB safety limit.`]
    }
  }
  const custom = readCustomRegistry()
  const idx = custom.findIndex((m) => m.id === id)
  if (idx === -1) {
    return { success: false, errors: ['Model not found or is a read-only built-in model.'] }
  }

  const existing = custom[idx]
  const parsed =
    existing.format === 'verilog-a'
      ? parseVerilogASource(sourceCode)
      : parseSpiceModelSource(sourceCode)

  const updated: DeviceModelRecord = {
    ...existing,
    name: name?.trim() || existing.name,
    modelName: parsed.modelName || existing.modelName,
    terminals: parsed.terminals.length > 0 ? parsed.terminals : existing.terminals,
    parameters: parsed.parameters.length > 0 ? parsed.parameters : existing.parameters,
    status: existing.format === 'verilog-a' ? 'draft' : 'ready',
    compiledPath: existing.format === 'verilog-a' ? undefined : existing.compiledPath,
    diagnostics:
      parsed.warnings.length > 0
        ? parsed.warnings.join(' ')
        : existing.format === 'verilog-a'
          ? 'Source updated. Recompile with OpenVAF to refresh the OSDI artifact.'
          : 'SPICE source updated.',
    updatedAt: new Date().toISOString()
  }

  const validation = validateDeviceModel(updated)
  if (!validation.valid) {
    return { success: false, errors: validation.errors }
  }

  const absSource = resolveManagedPath(updated.sourcePath)
  fs.mkdirSync(path.dirname(absSource), { recursive: true })
  fs.writeFileSync(absSource, sourceCode, 'utf-8')

  custom[idx] = updated
  writeCustomRegistry(custom)

  return { success: true, model: { ...updated, sourceCode } }
}

/**
 * Delete a custom device model and its managed directory. Built-in models cannot be deleted.
 */
export function deleteDeviceModel(id: string): { success: boolean; error?: string } {
  const custom = readCustomRegistry()
  const idx = custom.findIndex((m) => m.id === id)
  if (idx === -1) {
    return { success: false, error: 'Model not found or is a read-only built-in model.' }
  }
  const target = custom[idx]
  try {
    const absSource = resolveManagedPath(target.sourcePath)
    const modelDir = path.dirname(absSource)
    const managedRoot = path.resolve(getManagedDeviceModelsDir())
    if (modelDir.startsWith(managedRoot + path.sep) && fs.existsSync(modelDir)) {
      fs.rmSync(modelDir, { recursive: true, force: true })
    }
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to delete model files.' }
  }
  custom.splice(idx, 1)
  writeCustomRegistry(custom)
  return { success: true }
}

/* ============================================================
   OPENVAF COMPILER DETECTION & COMPILATION (MILESTONE 2)
   ============================================================ */

export function findOpenvafExecutable(): string | null {
  if (process.env.OPENVAF_PATH && fs.existsSync(process.env.OPENVAF_PATH)) {
    return process.env.OPENVAF_PATH
  }
  const isWin = process.platform === 'win32'
  const binNames = isWin ? ['openvaf.exe', 'openvaf-r.exe'] : ['openvaf', 'openvaf-r']
  const commonDirs = isWin
    ? ['C:\\openvaf', 'C:\\Program Files\\openvaf', 'C:\\tools\\openvaf']
    : ['/usr/local/bin', '/usr/bin', '/opt/homebrew/bin']

  for (const dir of commonDirs) {
    for (const bin of binNames) {
      const cand = path.join(dir, bin)
      if (fs.existsSync(cand)) return cand
    }
  }

  for (const bin of binNames) {
    try {
      const out = execSync(isWin ? `where.exe ${bin}` : `which ${bin}`, {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 3000
      })
      const first = out.trim().split(/\r?\n/)[0]
      if (first && fs.existsSync(first)) return first
    } catch {}
  }

  return null
}

export function getOpenvafStatus(): OpenvafToolchainStatus {
  const exePath = findOpenvafExecutable()
  if (!exePath) {
    return {
      available: false,
      error:
        'OpenVAF compiler not found on PATH. Install OpenVAF (https://openvaf.semimod.de) or set OPENVAF_PATH to compile custom .va files. Note: the 14 bundled .osdi models already work without OpenVAF!'
    }
  }
  let version = 'OpenVAF (detected)'
  try {
    const out = execSync(`"${exePath}" --version`, {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 3000
    })
    version = out.trim().split(/\r?\n/)[0] || version
  } catch {}

  return {
    available: true,
    executablePath: exePath,
    version
  }
}

export function getDeviceToolchainStatus(): DeviceToolchainStatus {
  const ng = getNgspiceStatus()
  return {
    openvaf: getOpenvafStatus(),
    ngspiceAvailable: ng.available,
    ngspiceVersion: ng.version,
    osdiSupported: Boolean(ng.osdiSupported),
    bundledOsdiCount: ng.bundledOsdiModels?.length || 0
  }
}

/**
 * Compile a managed Verilog-A model to `.osdi` using OpenVAF (`shell: false`),
 * verify the artifact exists, and run a real ngspice load smoke test before marking ready.
 */
export async function compileVerilogAModel(id: string): Promise<DeviceCompileResult> {
  const start = Date.now()
  const custom = readCustomRegistry()
  const idx = custom.findIndex((m) => m.id === id)
  if (idx === -1) {
    const existing = getDeviceModel(id)
    if (existing?.readOnly) {
      return {
        success: true,
        model: existing,
        stdout: '',
        stderr: '',
        exitCode: 0,
        elapsedMs: Date.now() - start,
        loadVerified: true
      }
    }
    throw new Error(`Device model "${id}" not found.`)
  }

  const record = custom[idx]
  if (record.format !== 'verilog-a') {
    return {
      success: true,
      model: record,
      stdout: '',
      stderr: '',
      exitCode: 0,
      elapsedMs: Date.now() - start,
      loadVerified: true
    }
  }

  const openvaf = getOpenvafStatus()
  if (!openvaf.available || !openvaf.executablePath) {
    const updated: DeviceModelRecord = {
      ...record,
      status: 'compile-error',
      diagnostics: openvaf.error || 'OpenVAF compiler is not installed.',
      updatedAt: new Date().toISOString()
    }
    custom[idx] = updated
    writeCustomRegistry(custom)
    return {
      success: false,
      model: updated,
      stdout: '',
      stderr: openvaf.error || '',
      exitCode: -1,
      elapsedMs: Date.now() - start,
      loadVerified: false,
      error: openvaf.error
    }
  }

  const absSource = resolveManagedPath(record.sourcePath)
  const modelDir = path.dirname(absSource)
  const osdiName = `${sanitizeModelId(record.modelName).replace(/-/g, '_')}.osdi`
  const absOsdi = path.join(modelDir, osdiName)
  const relOsdi = path.posix.join(path.posix.dirname(record.sourcePath), osdiName)

  const compileRun = await new Promise<{
    exitCode: number | null
    stdout: string
    stderr: string
    timedOut: boolean
  }>((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const child = spawn(openvaf.executablePath!, [absSource, '-o', absOsdi], {
      cwd: modelDir,
      shell: false,
      windowsHide: true
    })
    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill()
      } catch {}
    }, COMPILE_TIMEOUT_MS)

    child.stdout.on('data', (d) => (stdout += d.toString()))
    child.stderr.on('data', (d) => (stderr += d.toString()))
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ exitCode: -1, stdout, stderr: `${stderr}\n${err.message}`, timedOut: false })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ exitCode: code, stdout, stderr, timedOut })
    })
  })

  if (compileRun.timedOut || compileRun.exitCode !== 0 || !fs.existsSync(absOsdi)) {
    const errMsg = compileRun.timedOut
      ? `OpenVAF compilation timed out after ${COMPILE_TIMEOUT_MS / 1000}s.`
      : compileRun.stderr.trim() ||
        compileRun.stdout.trim() ||
        `OpenVAF exited with code ${compileRun.exitCode} without producing ${osdiName}.`
    const updated: DeviceModelRecord = {
      ...record,
      status: 'compile-error',
      compiledPath: undefined,
      diagnostics: errMsg,
      updatedAt: new Date().toISOString()
    }
    custom[idx] = updated
    writeCustomRegistry(custom)
    return {
      success: false,
      model: updated,
      stdout: compileRun.stdout,
      stderr: compileRun.stderr,
      exitCode: compileRun.exitCode,
      elapsedMs: Date.now() - start,
      loadVerified: false,
      error: errMsg
    }
  }

  // Verify the generated .osdi actually loads inside ngspice before marking ready
  const loadTest = await testOsdiModelLoad(absOsdi, record.modelName, record.terminals.length)
  if (!loadTest.success) {
    const updated: DeviceModelRecord = {
      ...record,
      status: 'compile-error',
      compiledPath: relOsdi,
      diagnostics: `Compiled ${osdiName}, but ngspice load verification failed: ${loadTest.error}`,
      updatedAt: new Date().toISOString()
    }
    custom[idx] = updated
    writeCustomRegistry(custom)
    return {
      success: false,
      model: updated,
      stdout: `${compileRun.stdout}\n${loadTest.stdout}`.trim(),
      stderr: `${compileRun.stderr}\n${loadTest.stderr}`.trim(),
      exitCode: compileRun.exitCode,
      elapsedMs: Date.now() - start,
      loadVerified: false,
      error: updated.diagnostics
    }
  }

  const updated: DeviceModelRecord = {
    ...record,
    status: 'ready',
    compiledPath: relOsdi,
    diagnostics: `Compiled with ${openvaf.version || 'OpenVAF'} and verified in ngspice.`,
    updatedAt: new Date().toISOString()
  }
  custom[idx] = updated
  writeCustomRegistry(custom)

  const sourceCode = fs.existsSync(absSource) ? fs.readFileSync(absSource, 'utf-8') : undefined
  return {
    success: true,
    model: { ...updated, sourceCode },
    stdout: compileRun.stdout,
    stderr: compileRun.stderr,
    exitCode: 0,
    elapsedMs: Date.now() - start,
    loadVerified: true
  }
}

/* ============================================================
   DEVICE CHARACTERIZATION BENCH & METRIC EXTRACTION
   ============================================================ */

function buildCharacterizationNetlist(
  model: DeviceModelRecord,
  req: DeviceCharacterizationRequest,
  osdiPath: string | null
): { netlist: string; xLabel: string; yLabel: string; modeUsed: CharacterizationMode } {
  const ordered = getOrderedDeviceTerminals(model)
  const mergedParams: Record<string, string | number> = {}
  for (const p of model.parameters) {
    mergedParams[p.name] = p.value
  }
  if (req.parameterOverrides) {
    for (const [k, v] of Object.entries(req.parameterOverrides)) {
      if (String(v).trim() !== '') mergedParams[k] = v
    }
  }
  const paramStr = Object.entries(mergedParams)
    .map(([k, v]) => `${k}=${v}`)
    .join(' ')

  const instModelName = `${model.modelName}_char`
  const headerLines = [`* ASAP Device Characterization: ${model.name} (${req.mode})`]
  if (model.format === 'verilog-a' && osdiPath) {
    headerLines.push(`pre_osdi ${osdiPath}`)
    headerLines.push(`.model ${instModelName} ${model.modelName}${paramStr ? ` ${paramStr}` : ''}`)
  } else if (model.format === 'spice') {
    const absSrc = resolveManagedPath(model.sourcePath).replace(/\\/g, '/')
    headerLines.push(`.include "${absSrc}"`)
  }

  const prefix = model.format === 'verilog-a' ? 'Ndev1' : 'Mdev1'
  const targetModel = model.format === 'verilog-a' ? instModelName : model.modelName

  const start = Number.isFinite(req.sweepStart) ? req.sweepStart : 0
  const stop = Number.isFinite(req.sweepStop) ? req.sweepStop : 1.2
  const step = Number.isFinite(req.sweepStep) && req.sweepStep > 0 ? req.sweepStep : 0.05
  const bias = Number.isFinite(req.biasVoltage) ? req.biasVoltage : 1.0

  if (ordered.length <= 2 || req.mode === 'iv-2t') {
    const nodes = ordered.map((_, i) => (i === 0 ? 'p1' : '0')).join(' ')
    const netlist = [
      ...headerLines,
      `V_SWEEP p1 0 ${bias}`,
      `${prefix} ${nodes} ${targetModel}`,
      `.dc V_SWEEP ${start} ${stop} ${step}`,
      '.end'
    ].join('\n')
    return { netlist, xLabel: 'V (V)', yLabel: 'I (A)', modeUsed: 'iv-2t' }
  }

  if (req.mode === 'ic-vce' || model.category === 'bjt') {
    const nodes = ordered.map((_, i) => (i === 0 ? 'nc' : i === 1 ? 'nb' : '0')).join(' ')
    const netlist = [
      ...headerLines,
      `V_CE nc 0 ${bias}`,
      `V_BE nb 0 ${req.mode === 'ic-vce' ? bias : 0.7}`,
      `${prefix} ${nodes} ${targetModel}`,
      `.dc V_CE ${start} ${stop} ${step}`,
      '.end'
    ].join('\n')
    return { netlist, xLabel: 'Vce (V)', yLabel: 'Ic (A)', modeUsed: 'ic-vce' }
  }

  // 3/4-terminal MOSFET / FinFET / HEMT
  const nodes = ordered
    .map((_, i) => (i === 0 ? 'nd' : i === 1 ? 'ng' : '0'))
    .join(' ')

  if (req.mode === 'id-vgs') {
    const netlist = [
      ...headerLines,
      `V_DS nd 0 ${bias}`,
      `V_GS ng 0 ${start}`,
      `${prefix} ${nodes} ${targetModel}`,
      `.dc V_GS ${start} ${stop} ${step}`,
      '.end'
    ].join('\n')
    return { netlist, xLabel: 'Vgs (V)', yLabel: 'Id (A)', modeUsed: 'id-vgs' }
  }

  const netlist = [
    ...headerLines,
    `V_DS nd 0 ${start}`,
    `V_GS ng 0 ${bias}`,
    `${prefix} ${nodes} ${targetModel}`,
    `.dc V_DS ${start} ${stop} ${step}`,
    '.end'
  ].join('\n')
  return { netlist, xLabel: 'Vds (V)', yLabel: 'Id (A)', modeUsed: 'id-vds' }
}

function extractMetrics(
  mode: CharacterizationMode,
  xValues: number[],
  yValues: number[]
): DeviceCharacterizationMetrics {
  if (xValues.length === 0 || yValues.length === 0) return {}
  const iMax = Math.max(...yValues)
  const iMin = Math.min(...yValues)
  const absY = yValues.map((y) => Math.abs(y))
  const iOn = Math.max(...absY)
  const iOff = Math.min(...absY.filter((v) => v >= 0))
  const metrics: DeviceCharacterizationMetrics = {
    iMax,
    iMin,
    iOn,
    iOff
  }

  if (iOff > 0) {
    metrics.onOffRatio = iOn / iOff
  }

  // Maximum derivative (gm for Id-Vgs, conductance for I-V)
  let maxSlope = 0
  let maxSlopeIdx = 0
  for (let i = 1; i < xValues.length; i++) {
    const dx = xValues[i] - xValues[i - 1]
    if (Math.abs(dx) < 1e-18) continue
    const slope = Math.abs((yValues[i] - yValues[i - 1]) / dx)
    if (slope > maxSlope) {
      maxSlope = slope
      maxSlopeIdx = i
    }
  }

  if (mode === 'id-vgs') {
    metrics.gmMax = maxSlope
    if (maxSlope > 1e-15) {
      // Linear extrapolation from max-gm point to Id = 0
      const x0 = xValues[maxSlopeIdx]
      const y0 = Math.abs(yValues[maxSlopeIdx])
      metrics.vthEst = x0 - y0 / maxSlope
    }
  } else if (mode === 'iv-2t' && maxSlope > 1e-15) {
    metrics.rEff = 1 / maxSlope
  }

  return metrics
}

export async function characterizeDeviceModel(
  req: DeviceCharacterizationRequest
): Promise<DeviceCharacterizationResult> {
  const model = getDeviceModel(req.modelId)
  if (!model) {
    return {
      success: false,
      modelId: req.modelId,
      modelName: '',
      mode: req.mode,
      xLabel: 'V (V)',
      yLabel: 'I (A)',
      xValues: [],
      yValues: [],
      netlist: '',
      metrics: {},
      elapsedMs: 0,
      error: `Model "${req.modelId}" not found.`
    }
  }

  const osdiPath = model.format === 'verilog-a' ? resolveModelOsdiPath(model) : null
  if (model.format === 'verilog-a' && !osdiPath) {
    return {
      success: false,
      modelId: model.id,
      modelName: model.modelName,
      mode: req.mode,
      xLabel: 'V (V)',
      yLabel: 'I (A)',
      xValues: [],
      yValues: [],
      netlist: '',
      metrics: {},
      elapsedMs: 0,
      error: 'Model has no compiled .osdi artifact yet. Compile it with OpenVAF first.'
    }
  }

  const { netlist, xLabel, yLabel, modeUsed } = buildCharacterizationNetlist(model, req, osdiPath)
  const sim = await runNgspiceSimulation(netlist, 'dc', 20_000)

  if (!sim.success || sim.pointCount === 0) {
    return {
      success: false,
      modelId: model.id,
      modelName: model.modelName,
      mode: modeUsed,
      xLabel,
      yLabel,
      xValues: [],
      yValues: [],
      netlist,
      metrics: {},
      elapsedMs: sim.elapsedMs,
      error: sim.error || 'Characterization simulation produced no data.',
      stdout: sim.stdout,
      stderr: sim.stderr
    }
  }

  const xKey = sim.xVariable || Object.keys(sim.data)[0]
  const xValues = sim.data[xKey] || []

  // Choose the drain/collector/sweep supply current (negate SPICE source sign so current INTO device is positive)
  const preferredCurrentKeys =
    modeUsed === 'iv-2t'
      ? ['i(v_sweep)', 'v_sweep#branch']
      : modeUsed === 'ic-vce'
        ? ['i(v_ce)', 'v_ce#branch']
        : ['i(v_ds)', 'v_ds#branch']

  let rawI: number[] = []
  for (const key of preferredCurrentKeys) {
    if (sim.data[key] && sim.data[key].length === xValues.length) {
      rawI = sim.data[key]
      break
    }
  }
  if (rawI.length === 0) {
    const fallbackKey = Object.keys(sim.data).find((k) => k.startsWith('i(') || k.endsWith('#branch'))
    if (fallbackKey) rawI = sim.data[fallbackKey]
  }
  const yValues = rawI.map((v) => -v)

  return {
    success: true,
    modelId: model.id,
    modelName: model.modelName,
    mode: modeUsed,
    xLabel,
    yLabel,
    xValues,
    yValues,
    netlist,
    metrics: extractMetrics(modeUsed, xValues, yValues),
    elapsedMs: sim.elapsedMs,
    stdout: sim.stdout,
    stderr: sim.stderr
  }
}

/* ============================================================
   PORTABLE EXPORT BUNDLE (REUSE IN ANY CIRCUIT)
   ============================================================ */

/**
 * Export a self-contained portable folder containing the model source (.va/.lib),
 * compiled binary (.osdi if available), ready-to-include ngspice wrapper (.inc.cir),
 * JSON manifest (`model.json`), and human-readable integration instructions (`README.md`).
 */
export function exportDeviceModelBundle(id: string, exportParentDir: string): DeviceExportResult {
  const model = getDeviceModel(id)
  if (!model) {
    return { success: false, error: `Model "${id}" not found.` }
  }

  const ordered = getOrderedDeviceTerminals(model)
  const folderName = `${sanitizeModelId(model.modelName)}_bundle`
  const targetDir = path.join(exportParentDir, folderName)
  fs.mkdirSync(targetDir, { recursive: true })
  const exportedFiles: string[] = []

  // 1. Copy compiled .osdi (for Verilog-A models)
  let osdiBasename: string | null = null
  if (model.format === 'verilog-a') {
    const osdiAbs = resolveModelOsdiPath(model)
    if (osdiAbs && fs.existsSync(osdiAbs)) {
      osdiBasename = path.basename(osdiAbs)
      const dest = path.join(targetDir, osdiBasename)
      fs.copyFileSync(osdiAbs, dest)
      exportedFiles.push(osdiBasename)
    }
  }

  // 2. Copy source .va / .lib (for custom models)
  let sourceBasename: string | null = null
  if (model.origin !== 'builtin-osdi') {
    try {
      const srcAbs = resolveManagedPath(model.sourcePath)
      if (fs.existsSync(srcAbs)) {
        sourceBasename = path.basename(srcAbs)
        fs.copyFileSync(srcAbs, path.join(targetDir, sourceBasename))
        exportedFiles.push(sourceBasename)
      }
    } catch {}
  }

  // 3. Emit ready-to-use ngspice wrapper `.inc.cir`
  const wrapperName = `${sanitizeModelId(model.modelName)}.inc.cir`
  const pinOrderStr = ordered.map((t) => t.name).join(' ')
  const defaultParamsStr = model.parameters.map((p) => `${p.name}=${p.value}`).join(' ')
  const wrapperLines = [
    `* ============================================================`,
    `* Portable ASAP Device Model Wrapper: ${model.name}`,
    `* Format: ${model.format.toUpperCase()} | Module/Model: ${model.modelName}`,
    `* Exact Terminal Order: ${pinOrderStr}`,
    `* ============================================================`,
    ''
  ]
  if (model.format === 'verilog-a' && osdiBasename) {
    wrapperLines.push(
      `* Place this inside your .control block before simulation:`,
      `*   pre_osdi ${osdiBasename}`,
      `* Model card:`,
      `.model ${model.modelName}_inst ${model.modelName}${defaultParamsStr ? ` ${defaultParamsStr}` : ''}`,
      `* Example instance (note the leading N for OSDI devices):`,
      `*   N1 ${ordered.map((t) => t.id).join(' ')} ${model.modelName}_inst`
    )
  } else if (sourceBasename) {
    wrapperLines.push(`.include "${sourceBasename}"`)
  }
  fs.writeFileSync(path.join(targetDir, wrapperName), wrapperLines.join('\n') + '\n', 'utf-8')
  exportedFiles.push(wrapperName)

  // 4. Emit JSON manifest (`model.json`) for re-importing into any ASAP workspace
  const manifest = {
    schemaVersion: 1,
    id: model.id,
    name: model.name,
    description: model.description,
    format: model.format,
    category: model.category,
    modelName: model.modelName,
    sourceFile: sourceBasename,
    osdiFile: osdiBasename,
    terminals: ordered,
    parameters: model.parameters,
    exportedAt: new Date().toISOString()
  }
  fs.writeFileSync(path.join(targetDir, 'model.json'), JSON.stringify(manifest, null, 2), 'utf-8')
  exportedFiles.push('model.json')

  // 5. Emit README.md with exact copy-paste usage notes
  const readme = [
    `# ${model.name}`,
    '',
    model.description || 'Portable semiconductor compact device model exported from ASAP.',
    '',
    `- **Format:** \`${model.format}\``,
    `- **Module / Model Name:** \`${model.modelName}\``,
    `- **Terminal Order:** \`${pinOrderStr}\``,
    `- **Files:** ${exportedFiles.map((f) => `\`${f}\``).join(', ')}`,
    '',
    '## Using in ngspice (39+)',
    '```spice',
    osdiBasename ? '.control\npre_osdi ' + osdiBasename + '\nrun\n.endc' : `.include "${sourceBasename || wrapperName}"`,
    `.model ${model.modelName}_inst ${model.modelName}${defaultParamsStr ? ` ${defaultParamsStr}` : ''}`,
    `${model.format === 'verilog-a' ? 'N1' : 'M1'} ${ordered.map((t) => t.id).join(' ')} ${model.modelName}_inst`,
    '```',
    '',
    '## Using in ASAP',
    'Open **Device Models** → **Import**, select the `.va` or `.lib` file (or use the built-in entry), and click **Add to Schematic**.'
  ].join('\n')
  fs.writeFileSync(path.join(targetDir, 'README.md'), readme + '\n', 'utf-8')
  exportedFiles.push('README.md')

  return {
    success: true,
    exportDir: targetDir,
    files: exportedFiles
  }
}
