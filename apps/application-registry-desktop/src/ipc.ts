import { Schema } from 'effect'

export class DesktopIpcRequestError extends Schema.TaggedErrorClass<DesktopIpcRequestError>()(
  'DesktopIpcRequestError',
  {
    cause: Schema.Defect(),
    message: Schema.String,
  }
) {}

export const desktopIpc = {
  aiAssist: 'cv-desktop:ai:assist',
  aiCancel: 'cv-desktop:ai:cancel',
  aiGenerate: 'cv-desktop:ai:generate',
  aiStatus: 'cv-desktop:ai:status',
  networkFetch: 'cv-desktop:network:fetch',
  registryConfigure: 'cv-desktop:registry:configure',
  registryStatus: 'cv-desktop:registry:status',
} as const
