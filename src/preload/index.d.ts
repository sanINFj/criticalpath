import { ElectronAPI } from '@electron-toolkit/preload'
import type { SimulationRunResult, NgspiceEngineStatus } from '../shared/simulation'
import type { AiChatRequest, AiChatResponse } from '../shared/ai'
import type {
  DeviceCharacterizationRequest,
  DeviceCharacterizationResult,
  DeviceCompileResult,
  DeviceExportResult,
  DeviceModelCategory,
  DeviceModelFormat,
  DeviceModelParameter,
  DeviceModelRecord,
  DeviceTerminal,
  DeviceToolchainStatus
} from '../shared/deviceModels'

export interface DeviceModelsAPI {
  list: () => Promise<DeviceModelRecord[]>
  get: (id: string) => Promise<DeviceModelRecord | null>
  toolchain: () => Promise<DeviceToolchainStatus>
  importModel: (input: {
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
  }) => Promise<{ success: boolean; model?: DeviceModelRecord; errors?: string[] }>
  saveSource: (
    id: string,
    sourceCode: string,
    name?: string
  ) => Promise<{ success: boolean; model?: DeviceModelRecord; errors?: string[] }>
  deleteModel: (id: string) => Promise<{ success: boolean; error?: string }>
  compile: (id: string) => Promise<DeviceCompileResult>
  characterize: (req: DeviceCharacterizationRequest) => Promise<DeviceCharacterizationResult>
  exportBundle: (id: string) => Promise<DeviceExportResult>
  pickSourceFile: () => Promise<{
    canceled: boolean
    filename?: string
    content?: string
    error?: string
  }>
}

export interface CriticalPathAPI {
  runSimulation: (
    netlist: string,
    analysisType?: string,
    workingDir?: string
  ) => Promise<SimulationRunResult>
  stopSimulation: () => Promise<{ stopped: boolean }>
  checkEngine: () => Promise<NgspiceEngineStatus>
  openFile: () => Promise<{
    canceled: boolean
    filePath?: string
    content?: string
    error?: string
  }>
  readFile: (
    filePath: string
  ) => Promise<{ success: boolean; content?: string; filePath?: string; error?: string }>
  saveFile: (payload: {
    filePath?: string | null
    content: string
    defaultPath?: string
  }) => Promise<{ canceled: boolean; filePath?: string; error?: string }>
  confirmClose: (filename: string) => Promise<{ action: 'save' | 'discard' | 'cancel' }>
  aiChat: (payload: AiChatRequest) => Promise<AiChatResponse>
  deviceModels: DeviceModelsAPI
}

declare global {
  interface Window {
    electron: ElectronAPI
    api: CriticalPathAPI
  }
}
