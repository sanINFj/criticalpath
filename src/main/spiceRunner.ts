/**
 * SPICE Simulation Runner Service (Electron Main Process)
 * CriticalPath EDA - Native ngspice Engine Integration
 */

import { spawn, execSync, type ChildProcess } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { app } from 'electron'
import type {
  SimulationRunResult,
  SimulationVariable,
  NgspiceEngineStatus
} from '../shared/simulation'

let cachedExecutablePath: string | null = null
let cachedVersion: string | null = null
let activeSimulationProcess: ChildProcess | null = null

/**
 * Searches and locates the ngspice executable on Windows, Linux, or macOS.
 * Prefers the bundled console-mode binary (ngspice_con.exe) on Windows.
 */
export function findNgspiceExecutable(): string | null {
  if (
    cachedExecutablePath &&
    !cachedExecutablePath.includes('app.asar') &&
    fs.existsSync(cachedExecutablePath)
  ) {
    return cachedExecutablePath
  }

  const isWin = process.platform === 'win32'
  const appRoot = app ? app.getAppPath() : process.cwd()
  const cwd = process.cwd()
  const resourcesPath = (process as any).resourcesPath || ''

  const candidateBinaries: string[] = isWin ? ['ngspice_con.exe', 'ngspice.exe'] : ['ngspice']

  // 1. Check user-defined environment variable
  if (process.env.NGSPICE_PATH && fs.existsSync(process.env.NGSPICE_PATH)) {
    cachedExecutablePath = process.env.NGSPICE_PATH
    return cachedExecutablePath
  }

  // 2. Search project bundled directories
  // In a packaged Electron app, extraResources places ngspice into process.resourcesPath.
  // Note: Executables inside app.asar CANNOT be spawned by the OS kernel (causes ENOENT).
  const searchRoots = [
    resourcesPath,
    path.join(resourcesPath, '..'),
    cwd,
    path.resolve(__dirname, '../..'),
    path.resolve(__dirname, '..'),
    appRoot,
    __dirname,
    path.resolve(appRoot, '..'),
    path.resolve(cwd, '..')
  ].filter(Boolean)

  for (const root of searchRoots) {
    for (const binName of candidateBinaries) {
      const candidates = [
        path.join(root, 'simulation', 'ngspice', 'Spice64', 'bin', binName),
        path.join(root, 'simulation', 'ngspice', 'bin', binName),
        path.join(root, 'simulation', 'bin', binName),
        path.join(root, 'ngspice', 'bin', binName)
      ]
      for (const cand of candidates) {
        // Binaries inside app.asar archive cannot be spawned by the OS kernel
        if (cand.includes('app.asar') && !cand.includes('app.asar.unpacked')) {
          continue
        }
        if (fs.existsSync(cand)) {
          cachedExecutablePath = path.normalize(cand)
          return cachedExecutablePath
        }
      }
    }
  }
  // 3. Search system default locations
  if (isWin) {
    const winDefaults = [
      'C:\\Spice64\\bin\\ngspice_con.exe',
      'C:\\Spice64\\bin\\ngspice.exe',
      'C:\\Program Files\\Spice\\bin\\ngspice.exe',
      'C:\\Program Files\\ngspice\\bin\\ngspice.exe',
      'C:\\Program Files (x86)\\Spice\\bin\\ngspice.exe'
    ]
    for (const cand of winDefaults) {
      if (fs.existsSync(cand)) {
        cachedExecutablePath = cand
        return cachedExecutablePath
      }
    }

    // 4. Check system PATH via where.exe
    for (const binName of candidateBinaries) {
      try {
        const out = execSync(`where.exe ${binName}`, {
          encoding: 'utf-8',
          stdio: ['ignore', 'pipe', 'ignore']
        })
        const first = out.trim().split(/\r?\n/)[0]
        if (first && fs.existsSync(first)) {
          cachedExecutablePath = first
          return cachedExecutablePath
        }
      } catch {}
    }
  } else {
    // Linux / macOS default locations
    const unixDefaults = ['/usr/bin/ngspice', '/usr/local/bin/ngspice', '/opt/homebrew/bin/ngspice']
    for (const cand of unixDefaults) {
      if (fs.existsSync(cand)) {
        cachedExecutablePath = cand
        return cachedExecutablePath
      }
    }

    try {
      const out = execSync('which ngspice', {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore']
      })
      const first = out.trim().split(/\n/)[0]
      if (first && fs.existsSync(first)) {
        cachedExecutablePath = first
        return cachedExecutablePath
      }
    } catch {}
  }

  return null
}

/**
 * Locate the bundled ngspice lib/ngspice directory that hosts precompiled .osdi models.
 */
export function findBundledOsdiDirectory(): string | null {
  const exePath = findNgspiceExecutable()
  if (exePath) {
    const candidate = path.resolve(path.dirname(exePath), '..', 'lib', 'ngspice')
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }
  const appRoot = app ? app.getAppPath() : process.cwd()
  const resourcesPath = (process as any).resourcesPath || ''
  const roots = [resourcesPath, process.cwd(), path.resolve(__dirname, '../..'), appRoot].filter(
    Boolean
  )
  for (const root of roots) {
    const candidate = path.join(root, 'simulation', 'ngspice', 'Spice64', 'lib', 'ngspice')
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }
  return null
}

/**
 * List precompiled .osdi Verilog-A compact model libraries bundled with ngspice.
 */
export function listBundledOsdiModels(): string[] {
  const osdiDir = findBundledOsdiDirectory()
  if (!osdiDir) return []
  try {
    return fs
      .readdirSync(osdiDir)
      .filter((f) => f.toLowerCase().endsWith('.osdi'))
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

/**
 * Returns the status, version, OSDI capability, and path of the local ngspice simulation engine.
 */
export function getNgspiceStatus(): NgspiceEngineStatus {
  const exePath = findNgspiceExecutable()
  if (!exePath) {
    return {
      available: false,
      osdiSupported: false,
      bundledOsdiModels: [],
      error:
        'ngspice executable not found. Place the engine in simulation/ngspice/Spice64/bin or ensure ngspice is in your PATH.'
    }
  }

  if (!cachedVersion) {
    try {
      const out = execSync(`"${exePath}" -v`, {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 3000
      })
      const firstLine = out
        .split(/\r?\n/)
        .find((l) => l.includes('ngspice-') || l.includes('Circuit level simulation'))
      cachedVersion = firstLine ? firstLine.replace(/\*+/g, '').trim() : 'ngspice (verified)'
    } catch {
      cachedVersion = 'ngspice (detected)'
    }
  }

  const bundledOsdiModels = listBundledOsdiModels()
  const versionMatch = cachedVersion.match(/ngspice-(\d+)/i)
  const majorVersion = versionMatch ? parseInt(versionMatch[1], 10) : 0
  const osdiSupported = majorVersion >= 39 || bundledOsdiModels.length > 0

  return {
    available: true,
    executablePath: exePath,
    version: cachedVersion,
    osdiSupported,
    bundledOsdiModels
  }
}

/**
 * Smoke-test that a compiled .osdi file actually loads inside ngspice and registers
 * the expected Verilog-A module name with the declared terminal count.
 */
export async function testOsdiModelLoad(
  osdiPath: string,
  moduleName: string,
  terminalCount: number = 2,
  timeoutMs: number = 10000
): Promise<{ success: boolean; error?: string; stdout: string; stderr: string }> {
  if (!osdiPath || !fs.existsSync(osdiPath)) {
    return {
      success: false,
      error: `OSDI artifact not found: ${osdiPath}`,
      stdout: '',
      stderr: ''
    }
  }
  const safeNodes = Array.from({ length: Math.max(1, terminalCount) }, (_, i) =>
    i === terminalCount - 1 ? '0' : 'n_probe'
  ).join(' ')
  const netlist = [
    '* OSDI Load Smoke Test',
    `pre_osdi ${osdiPath}`,
    'v_probe n_probe 0 0.5',
    `.model m_probe ${moduleName}`,
    `n_probe ${safeNodes} m_probe`,
    '.op',
    '.end'
  ].join('\n')

  const result = await runNgspiceSimulation(netlist, 'op', timeoutMs)
  const combined = `${result.stdout}\n${result.stderr}`
  const loadFailed =
    /error opening osdi lib|couldn't be loaded|unknown model type|incorrect model type|could not find a valid modelname/i.test(
      combined
    )
  if (loadFailed || (result.exitCode !== 0 && result.exitCode !== null)) {
    return {
      success: false,
      error: result.error || 'ngspice failed to load or instantiate the OSDI model.',
      stdout: result.stdout,
      stderr: result.stderr
    }
  }
  return { success: true, stdout: result.stdout, stderr: result.stderr }
}

/**
 * Parses standardized ASCII SPICE raw files into structured numerical arrays.
 * Supports real (.tran, .dc) and complex (.ac) simulation datasets.
 */
export function parseAsciiRaw(rawText: string): {
  plotName?: string
  isComplex: boolean
  xVariable?: string
  variables: SimulationVariable[]
  data: Record<string, number[]>
  pointCount: number
} {
  const lines = rawText.split(/\r?\n/)
  let plotName: string | undefined
  let isComplex = false
  let pointCount = 0
  const rawVariables: SimulationVariable[] = []
  const data: Record<string, number[]> = {}

  let inVariables = false
  let valuesLineIdx = -1

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue

    if (line.startsWith('Plotname:')) {
      plotName = line.replace('Plotname:', '').trim()
    } else if (line.startsWith('Flags:')) {
      if (line.toLowerCase().includes('complex')) {
        isComplex = true
      }
    } else if (line.startsWith('No. Points:')) {
      pointCount = parseInt(line.replace('No. Points:', '').trim(), 10) || 0
    } else if (line.startsWith('Variables:')) {
      inVariables = true
      continue
    } else if (line.startsWith('Values:')) {
      inVariables = false
      valuesLineIdx = i
      break
    }

    if (inVariables) {
      const parts = line.split(/\s+/)
      if (parts.length >= 2) {
        const idx = parseInt(parts[0], 10)
        const name = parts[1].toLowerCase()
        const rawType = parts.slice(2).join(' ') || 'voltage'

        let unit = 'V'
        if (name === 'time') unit = 's'
        else if (name === 'frequency') unit = 'Hz'
        else if (name.startsWith('i(') || rawType.includes('current')) unit = 'A'
        else if (name.startsWith('v(') || rawType.includes('voltage')) unit = 'V'
        else if (rawType.includes('power') || name.includes('[p]')) unit = 'W'
        else if (rawType.includes('admittance') || name.includes('[gm]') || name.includes('[gds]'))
          unit = 'S'
        else if (rawType.includes('resistance')) unit = 'Ω'
        else if (rawType.includes('capacitance')) unit = 'F'
        else if (rawType.includes('inductance')) unit = 'H'
        else if (rawType.includes('charge')) unit = 'C'

        rawVariables.push({ index: idx, name, type: rawType, unit })
        data[name] = []
      }
    }
  }

  const xVariable = rawVariables.length > 0 ? rawVariables[0].name : undefined

  // If AC complex analysis, allocate companion arrays for dB, phase, real, and imag
  if (isComplex) {
    for (let v = 1; v < rawVariables.length; v++) {
      const baseName = rawVariables[v].name
      data[`${baseName}_db`] = []
      data[`${baseName}_phase`] = []
      data[`${baseName}_real`] = []
      data[`${baseName}_imag`] = []
    }
  }

  if (valuesLineIdx !== -1 && rawVariables.length > 0) {
    const valuesContent = lines.slice(valuesLineIdx + 1).join(' ')
    const tokens = valuesContent.trim().split(/\s+/).filter(Boolean)
    const numVars = rawVariables.length
    const stride = numVars + 1 // [pointIndex, val0, val1, ..., valN-1]

    let actualPoints = 0
    for (let i = 0; i < tokens.length; i += stride) {
      if (i + numVars > tokens.length) break
      actualPoints++

      for (let v = 0; v < numVars; v++) {
        const valToken = tokens[i + 1 + v]
        const varName = rawVariables[v].name

        let re = 0
        let im = 0

        if (valToken.includes(',')) {
          const parts = valToken.split(',')
          re = parseFloat(parts[0]) || 0
          im = parseFloat(parts[1]) || 0
        } else {
          re = parseFloat(valToken) || 0
        }

        if (v === 0) {
          // Independent sweep variable (time, frequency, v-sweep)
          data[varName].push(isNaN(re) ? 0 : re)
        } else if (isComplex) {
          const mag = Math.hypot(re, im)
          const phase = (Math.atan2(im, re) * 180) / Math.PI
          const magDb = 20 * Math.log10(Math.max(mag, 1e-15))

          data[varName].push(mag)
          data[`${varName}_db`].push(magDb)
          data[`${varName}_phase`].push(phase)
          data[`${varName}_real`].push(re)
          data[`${varName}_imag`].push(im)
        } else {
          data[varName].push(isNaN(re) ? 0 : re)
        }
      }
    }
    if (actualPoints > 0) {
      pointCount = actualPoints
    }
  }

  // Construct complete variables list including AC dB and Phase representations,
  // plus normalized current aliases and ground node 0
  const variables: SimulationVariable[] = []
  const knownVarNames = new Set<string>()

  for (let v = 0; v < rawVariables.length; v++) {
    const rv = rawVariables[v]
    variables.push(rv)
    knownVarNames.add(rv.name.toLowerCase())

    if (isComplex && v > 0) {
      const dbName = `${rv.name}_db`
      const phaseName = `${rv.name}_phase`
      const realName = `${rv.name}_real`
      const imagName = `${rv.name}_imag`
      variables.push({
        index: variables.length,
        name: dbName,
        type: `${rv.type} (dB)`,
        unit: 'dB'
      })
      knownVarNames.add(dbName.toLowerCase())
      variables.push({
        index: variables.length,
        name: phaseName,
        type: `${rv.type} (Phase)`,
        unit: '°'
      })
      knownVarNames.add(phaseName.toLowerCase())
      variables.push({
        index: variables.length,
        name: realName,
        type: `${rv.type} (Real)`,
        unit: rv.unit
      })
      knownVarNames.add(realName.toLowerCase())
      variables.push({
        index: variables.length,
        name: imagName,
        type: `${rv.type} (Imag)`,
        unit: rv.unit
      })
      knownVarNames.add(imagName.toLowerCase())
    }

    // Current & Parameter Aliasing: v1#branch -> i(v1), @r1[i] -> i(r1), @m1[id] / i(@m1[id]) -> i(m1)
    const lowerName = rv.name.toLowerCase()
    let aliasName: string | null = null
    let aliasType = 'current'
    let aliasUnit = 'A'

    if (lowerName.endsWith('#branch')) {
      const dev = lowerName.replace(/#branch$/, '')
      aliasName = `i(${dev})`
    } else if (
      (lowerName.startsWith('@') || lowerName.startsWith('i(@') || lowerName.startsWith('v(@')) &&
      lowerName.includes('[')
    ) {
      const match = lowerName.match(/^(?:([iv])\()?@([a-z0-9_]+)\[([a-z0-9_]+)\]\)?$/)
      if (match) {
        const dev = match[2]
        const param = match[3]
        if (param === 'i' || param === 'id') {
          aliasName = `i(${dev})`
          aliasType = 'current'
          aliasUnit = 'A'
          // Also store bare @dev[id] and i(@dev[id]) in data lookup
          data[`@${dev}[${param}]`] = data[rv.name]
          data[`i(@${dev}[${param}])`] = data[rv.name]
        } else if (param === 'ic') {
          aliasName = `i(${dev}:c)`
          aliasType = 'current'
          aliasUnit = 'A'
          data[`@${dev}[ic]`] = data[rv.name]
        } else if (param === 'ib') {
          aliasName = `i(${dev}:b)`
          aliasType = 'current'
          aliasUnit = 'A'
          data[`@${dev}[ib]`] = data[rv.name]
        } else if (param === 'vgs' || param === 'vds' || param === 'vbe' || param === 'vce') {
          aliasName = `v(${dev}:${param})`
          aliasType = 'voltage'
          aliasUnit = 'V'
          data[`@${dev}[${param}]`] = data[rv.name]
          data[`v(@${dev}[${param}])`] = data[rv.name]
        }
      }
    }

    if (aliasName && !knownVarNames.has(aliasName)) {
      knownVarNames.add(aliasName)
      data[aliasName] = data[rv.name]
      if (isComplex && v > 0) {
        if (data[`${rv.name}_db`]) data[`${aliasName}_db`] = data[`${rv.name}_db`]
        if (data[`${rv.name}_phase`]) data[`${aliasName}_phase`] = data[`${rv.name}_phase`]
        if (data[`${rv.name}_real`]) data[`${aliasName}_real`] = data[`${rv.name}_real`]
        if (data[`${rv.name}_imag`]) data[`${aliasName}_imag`] = data[`${rv.name}_imag`]
      }
      variables.push({
        index: variables.length,
        name: aliasName,
        type: aliasType,
        unit: aliasUnit
      })
    }
  }

  // Ensure Ground reference (Node 0) is accessible as a 0V array
  if (pointCount > 0 && !data['0'] && !data['v(0)']) {
    const zeroArr = new Array(pointCount).fill(0)
    data['0'] = zeroArr
    data['v(0)'] = zeroArr
    if (!knownVarNames.has('v(0)')) {
      variables.push({
        index: variables.length,
        name: 'v(0)',
        type: 'voltage',
        unit: 'V'
      })
      knownVarNames.add('v(0)')
    }
  }

  // Populate case-insensitive keys in data lookup
  for (const k of Object.keys(data)) {
    data[k.toLowerCase()] = data[k]
    data[k.toUpperCase()] = data[k]
  }

  return { plotName, isComplex, xVariable, variables, data, pointCount }
}

/**
 * Resolves external .include, .lib, and pre_osdi/osdi files, staging files in the
 * simulation temp directory so relative paths and paths with spaces work reliably.
 *
 * Note: ngspice-44.2 does NOT strip quotes around `pre_osdi` arguments, so we stage
 * each .osdi into tmpDir and emit an unquoted basename (`pre_osdi model.osdi`).
 * When `pre_osdi` is present, this function also ensures it runs inside a `.control`
 * block with explicit ASCII `write output.raw` so batch mode produces output.raw.
 */
function resolveDirectivesAndLibraries(
  netlist: string,
  tmpDir: string,
  workingDir?: string
): string {
  const appRoot = app ? app.getAppPath() : process.cwd()
  const resourcesPath = (process as any).resourcesPath || ''
  const osdiDir = findBundledOsdiDirectory()
  const searchRoots = [
    workingDir,
    path.resolve(appRoot, 'models'),
    path.resolve(process.cwd(), 'models'),
    resourcesPath ? path.join(resourcesPath, 'models') : null,
    resourcesPath,
    path.resolve(__dirname, '../../models'),
    path.resolve(__dirname, '../models'),
    osdiDir,
    appRoot,
    process.cwd()
  ].filter(Boolean) as string[]

  // Also include ASAP's managed userData device-models directory when available
  try {
    if (app && typeof app.getPath === 'function') {
      const managedRoot = path.join(app.getPath('userData'), 'device-models')
      if (fs.existsSync(managedRoot)) {
        searchRoots.unshift(managedRoot)
      }
    }
  } catch {}

  const preOsdiStaged: string[] = []
  let hasControlBlock = false
  let hasWriteDirective = false
  let hasEndControl = false

  const lines = netlist.split(/\r?\n/)
  const intermediateLines: string[] = []

  for (const line of lines) {
    const trimmed = line.trim()

    if (/^\.control\b/i.test(trimmed)) hasControlBlock = true
    if (/^\.endc\b/i.test(trimmed)) hasEndControl = true
    if (/^write\s+/i.test(trimmed)) hasWriteDirective = true

    // Match `pre_osdi <path>` or `osdi <path>` (with optional quotes)
    const osdiMatch = trimmed.match(/^(?:pre_)?osdi\s+["']?([^"'\r\n]+?)["']?$/i)
    if (osdiMatch) {
      const rawPath = osdiMatch[1].trim()
      let resolvedOsdi: string | null = null
      if (path.isAbsolute(rawPath) && fs.existsSync(rawPath)) {
        resolvedOsdi = rawPath
      } else {
        for (const root of searchRoots) {
          const candidate = path.resolve(root, rawPath)
          if (fs.existsSync(candidate)) {
            resolvedOsdi = candidate
            break
          }
        }
      }

      if (resolvedOsdi) {
        // Stage with space-free filename inside tmpDir because ngspice pre_osdi rejects quotes
        const safeBase = path.basename(resolvedOsdi).replace(/\s+/g, '_')
        const dest = path.join(tmpDir, safeBase)
        try {
          if (!fs.existsSync(dest)) fs.copyFileSync(resolvedOsdi, dest)
        } catch {}
        if (!preOsdiStaged.includes(safeBase)) {
          preOsdiStaged.push(safeBase)
        }
        // If already inside a .control block, emit in-place unquoted
        if (hasControlBlock && !hasEndControl) {
          intermediateLines.push(`pre_osdi ${safeBase}`)
        }
        continue
      }

      // Leave unquoted fallback if not found so ngspice emits a clear load diagnostic
      if (hasControlBlock && !hasEndControl) {
        intermediateLines.push(`pre_osdi ${rawPath.replace(/^["']|["']$/g, '')}`)
      } else {
        preOsdiStaged.push(rawPath.replace(/^["']|["']$/g, ''))
      }
      continue
    }

    // Match .include or .inc
    const incMatch = trimmed.match(/^(\.(?:include|inc))\s+["']?([^"'\r\n]+?)["']?$/i)
    if (incMatch) {
      const directive = incMatch[1]
      const rawPath = incMatch[2].trim()
      if (path.isAbsolute(rawPath) && fs.existsSync(rawPath)) {
        intermediateLines.push(`${directive} "${rawPath.replace(/\\/g, '/')}"`)
        continue
      }
      let found = false
      for (const root of searchRoots) {
        const candidate = path.resolve(root, rawPath)
        if (fs.existsSync(candidate)) {
          try {
            const dest = path.join(tmpDir, path.basename(candidate))
            if (!fs.existsSync(dest)) fs.copyFileSync(candidate, dest)
          } catch {}
          intermediateLines.push(`${directive} "${candidate.replace(/\\/g, '/')}"`)
          found = true
          break
        }
      }
      if (found) continue
    }

    // Match .lib with optional entry/corner
    const libMatch = trimmed.match(/^(\.lib)\s+["']?([^"'\s]+)["']?(?:\s+(.*))?$/i)
    if (libMatch) {
      const directive = libMatch[1]
      const rawPath = libMatch[2].trim()
      const section = libMatch[3]?.trim() || ''
      if (path.isAbsolute(rawPath) && fs.existsSync(rawPath)) {
        intermediateLines.push(`${directive} "${rawPath.replace(/\\/g, '/')}" ${section}`.trim())
        continue
      }
      let found = false
      for (const root of searchRoots) {
        const candidate = path.resolve(root, rawPath)
        if (fs.existsSync(candidate)) {
          try {
            const dest = path.join(tmpDir, path.basename(candidate))
            if (!fs.existsSync(dest)) fs.copyFileSync(candidate, dest)
          } catch {}
          intermediateLines.push(`${directive} "${candidate.replace(/\\/g, '/')}" ${section}`.trim())
          found = true
          break
        }
      }
      if (found) continue
    }

    intermediateLines.push(line)
  }

  // If pre_osdi directives were present outside a .control block, wrap them in one
  // and ensure output.raw is written in ASCII format before exiting batch mode.
  if (preOsdiStaged.length > 0 && !hasControlBlock) {
    const endIdx = intermediateLines.findIndex((l) => /^\.end$/i.test(l.trim()))
    const controlBlock = [
      '.control',
      ...preOsdiStaged.map((name) => `pre_osdi ${name}`),
      'set filetype=ascii',
      'run',
      'write output.raw',
      'quit',
      '.endc'
    ]
    if (endIdx >= 0) {
      intermediateLines.splice(endIdx, 0, ...controlBlock)
    } else {
      intermediateLines.push(...controlBlock)
    }
  } else if (hasControlBlock && preOsdiStaged.length > 0 && !hasWriteDirective) {
    const endcIdx = intermediateLines.findIndex((l) => /^\.endc$/i.test(l.trim()))
    if (endcIdx >= 0) {
      const quitIdx = intermediateLines.findIndex(
        (l, idx) => idx < endcIdx && /^quit$/i.test(l.trim())
      )
      const insertAt = quitIdx >= 0 ? quitIdx : endcIdx
      intermediateLines.splice(insertAt, 0, 'set filetype=ascii', 'write output.raw')
    }
  }

  return intermediateLines.join('\n')
}

/**
 * Executes a generated SPICE netlist using ngspice in batch mode (-b -a -r).
 * Captures genuine numerical outputs, exit code, stdout, stderr, and cleans up temporary files.
 */
export async function runNgspiceSimulation(
  netlist: string,
  analysisType: string = 'tran',
  timeoutMs: number = 30000,
  workingDir?: string
): Promise<SimulationRunResult> {
  const exePath = findNgspiceExecutable()
  if (!exePath) {
    return {
      success: false,
      exitCode: -1,
      stdout: '',
      stderr: '',
      error:
        'ngspice simulation engine not found on this system. Please check simulation/ngspice installation.',
      analysisType,
      variables: [],
      data: {},
      pointCount: 0,
      elapsedMs: 0
    }
  }

  // Abort any currently running simulation
  if (activeSimulationProcess) {
    stopNgspiceSimulation()
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'criticalpath_sim_'))
  const cirFile = path.join(tmpDir, 'circuit.cir')
  const rawFile = path.join(tmpDir, 'output.raw')

  // Resolve any external .include or .lib paths
  let finalNetlist = resolveDirectivesAndLibraries(netlist, tmpDir, workingDir).trim()

  // Ensure netlist ends with .end
  if (!/\.end$/i.test(finalNetlist)) {
    finalNetlist += '\n.end\n'
  }

  fs.writeFileSync(cirFile, finalNetlist, 'utf-8')

  const startTime = Date.now()

  return new Promise<SimulationRunResult>((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false

    const timer = setTimeout(() => {
      timedOut = true
      if (activeSimulationProcess) {
        try {
          activeSimulationProcess.kill()
        } catch {}
      }
    }, timeoutMs)

    try {
      const child = spawn(exePath, ['-b', '-a', '-r', rawFile, cirFile], {
        cwd: tmpDir,
        windowsHide: true
      })

      activeSimulationProcess = child

      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString()
      })

      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString()
      })

      child.on('error', (err) => {
        clearTimeout(timer)
        activeSimulationProcess = null
        cleanupDir(tmpDir)
        resolve({
          success: false,
          exitCode: -1,
          stdout,
          stderr: `${stderr}\n${err.message}`,
          error: `Failed to spawn ngspice: ${err.message}`,
          analysisType,
          variables: [],
          data: {},
          pointCount: 0,
          elapsedMs: Date.now() - startTime
        })
      })

      child.on('close', (exitCode) => {
        clearTimeout(timer)
        activeSimulationProcess = null
        const elapsedMs = Date.now() - startTime

        if (timedOut) {
          cleanupDir(tmpDir)
          resolve({
            success: false,
            exitCode: -1,
            stdout,
            stderr: `${stderr}\nSimulation exceeded timeout limit of ${timeoutMs / 1000}s.`,
            error: `Simulation timed out after ${timeoutMs / 1000} seconds. Possible convergence difficulty.`,
            analysisType,
            variables: [],
            data: {},
            pointCount: 0,
            elapsedMs
          })
          return
        }

        let rawContent = ''
        if (fs.existsSync(rawFile)) {
          try {
            rawContent = fs.readFileSync(rawFile, 'utf-8')
          } catch {}
        }

        cleanupDir(tmpDir)

        if (!rawContent && exitCode !== 0) {
          const errMsg = extractNgspiceErrorMessage(stdout, stderr)
          resolve({
            success: false,
            exitCode,
            stdout,
            stderr,
            error: errMsg || `ngspice terminated with exit code ${exitCode}`,
            analysisType,
            variables: [],
            data: {},
            pointCount: 0,
            elapsedMs
          })
          return
        }

        const parsed = parseAsciiRaw(rawContent)
        const errMsg = extractNgspiceErrorMessage(stdout, stderr)

        // Determine if simulation succeeded: must have points, at least one circuit node besides independent sweep variable, and no fatal errors
        const hasCircuitNodes = parsed.variables.some(
          (v) => v.name !== 'time' && v.name !== 'frequency' && !v.name.includes('sweep')
        )
        const hasData = parsed.pointCount > 0 && hasCircuitNodes
        const isSuccessful = (exitCode === 0 || exitCode === null) && hasData && !errMsg

        resolve({
          success: isSuccessful,
          exitCode,
          stdout,
          stderr,
          error: !isSuccessful
            ? errMsg ||
              (parsed.variables.length <= 1
                ? 'No valid circuit nodes found to simulate'
                : 'Simulation produced no output vectors')
            : undefined,
          analysisType,
          plotName: parsed.plotName,
          isComplex: parsed.isComplex,
          xVariable: parsed.xVariable,
          variables: parsed.variables,
          data: parsed.data,
          pointCount: parsed.pointCount,
          elapsedMs,
          engineVersion: cachedVersion || undefined
        })
      })
    } catch (err: any) {
      clearTimeout(timer)
      activeSimulationProcess = null
      cleanupDir(tmpDir)
      resolve({
        success: false,
        exitCode: -1,
        stdout: '',
        stderr: err.message,
        error: `Unexpected error starting simulation: ${err.message}`,
        analysisType,
        variables: [],
        data: {},
        pointCount: 0,
        elapsedMs: Date.now() - startTime
      })
    }
  })
}

/**
 * Terminates the actively running ngspice simulation child process.
 */
export function stopNgspiceSimulation(): { stopped: boolean } {
  if (!activeSimulationProcess) {
    return { stopped: false }
  }

  try {
    const pid = activeSimulationProcess.pid
    if (process.platform === 'win32' && pid) {
      try {
        execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' })
      } catch {
        activeSimulationProcess.kill('SIGKILL')
      }
    } else {
      activeSimulationProcess.kill('SIGTERM')
    }
    activeSimulationProcess = null
    return { stopped: true }
  } catch {
    return { stopped: false }
  }
}

function cleanupDir(dirPath: string) {
  try {
    if (fs.existsSync(dirPath)) {
      fs.rmSync(dirPath, { recursive: true, force: true })
    }
  } catch {}
}

function extractNgspiceErrorMessage(stdout: string, stderr: string): string | null {
  const combined = `${stdout}\n${stderr}`
  const errLines = combined
    .split(/\r?\n/)
    .filter((l) =>
      /error|fatal|singular matrix|do not exist|syntax error|not a valid .* line|unknown device/i.test(
        l
      )
    )
    .map((l) => l.trim())
    .filter(Boolean)

  if (errLines.length > 0) {
    return errLines.slice(0, 3).join('; ')
  }
  return null
}
