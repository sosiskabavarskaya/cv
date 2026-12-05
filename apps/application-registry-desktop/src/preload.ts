import type {
  DesktopAiGenerationRequest,
  DesktopDocumentAssistantRequest,
  DesktopFetchRequest,
  DesktopHostBridge,
} from '@cv/application-registry-desktop-contract'
import { contextBridge, ipcRenderer } from 'electron'

import { desktopIpc } from './ipc'

const bridge: DesktopHostBridge = {
  ai: {
    assist: (request: DesktopDocumentAssistantRequest) =>
      ipcRenderer.invoke(desktopIpc.aiAssist, request),
    cancel: (operationId) =>
      ipcRenderer.invoke(desktopIpc.aiCancel, operationId),
    generate: (request: DesktopAiGenerationRequest) =>
      ipcRenderer.invoke(desktopIpc.aiGenerate, request),
    status: () => ipcRenderer.invoke(desktopIpc.aiStatus),
  },
  network: {
    fetch: (request: DesktopFetchRequest) =>
      ipcRenderer.invoke(desktopIpc.networkFetch, request),
  },
  registry: {
    configure: (input) =>
      ipcRenderer.invoke(desktopIpc.registryConfigure, input),
    status: () => ipcRenderer.invoke(desktopIpc.registryStatus),
  },
}

contextBridge.exposeInMainWorld('cvDesktop', bridge)
