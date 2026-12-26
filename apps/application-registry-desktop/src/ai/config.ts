import { existsSync, readFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import type { DesktopAiProvider } from '@cv/application-registry-desktop-contract'
import type { ModelReasoningEffort } from '@openai/codex-sdk'

import type { AcpRelayNetworkMode, AcpRelayTlsConfig } from './acprelay-ws'

export type AntigravityReasoningEffort =
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max'

export const codexReasoningEfforts = [
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
] as const satisfies ReadonlyArray<ModelReasoningEffort>

export const antigravityReasoningEfforts = [
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const satisfies ReadonlyArray<AntigravityReasoningEffort>

const codexEffortSet = new Set<string>(codexReasoningEfforts)
const antigravityEffortSet = new Set<string>(antigravityReasoningEfforts)

const durationPattern = /^(?:0|\d+(?:ms|s|m|h))$/u

export type ResolvedCodexAiConfig = {
  readonly effort: ModelReasoningEffort | null
  readonly executable: string | undefined
  readonly model: string | null
  readonly provider: 'codex'
}

export type ResolvedAntigravityAiConfig = {
  readonly effort: AntigravityReasoningEffort | null
  readonly executable: string | undefined
  readonly model: string | null
  readonly provider: 'antigravity'
  readonly timeout: string | null
}

export type ResolvedAcpRelayAiConfig = {
  readonly agentProfile: string
  readonly effort: AntigravityReasoningEffort | null
  readonly mode: AcpRelayNetworkMode
  readonly model: string | null
  readonly provider: 'acprelay'
  readonly timeout: string | null
  readonly tls: AcpRelayTlsConfig | undefined
  readonly token: string | undefined
  readonly url: string
}

export type ResolvedAiConfig =
  | ResolvedCodexAiConfig
  | ResolvedAntigravityAiConfig
  | ResolvedAcpRelayAiConfig

export type AiConfigResolution =
  | { readonly config: ResolvedAiConfig; readonly ok: true }
  | {
      readonly message: string
      readonly ok: false
      readonly provider: DesktopAiProvider
    }

type StoredAcpRelaySettings = {
  readonly agentProfile?: string
  readonly mode?: string
  readonly tlsCaFile?: string
  readonly tlsCertFile?: string
  readonly tlsKeyFile?: string
  readonly tlsServername?: string
  readonly token?: string
  readonly url?: string
}

const trimmedEnv = (
  environment: NodeJS.ProcessEnv,
  key: string
): string | undefined => {
  const value = environment[key]?.trim()
  return value && value.length > 0 ? value : undefined
}

const trimmedString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

export const aiProviderDisplayName = (provider: DesktopAiProvider): string =>
  provider === 'acprelay'
    ? 'Antigravity (acprelay)'
    : provider === 'antigravity'
      ? 'Antigravity'
      : 'Codex'

export const resolveCodexExecutable = ({
  environment = process.env,
}: {
  readonly environment?: NodeJS.ProcessEnv
} = {}): string | undefined =>
  trimmedEnv(environment, 'CV_AI_EXECUTABLE') ??
  trimmedEnv(environment, 'CV_CODEX_EXECUTABLE')

export const resolveAntigravityExecutableOverride = ({
  environment = process.env,
}: {
  readonly environment?: NodeJS.ProcessEnv
} = {}): string | undefined =>
  trimmedEnv(environment, 'CV_AI_EXECUTABLE') ??
  trimmedEnv(environment, 'CV_AGY_EXECUTABLE')

export const antigravityExecutableCandidates = ({
  environment = process.env,
  platform = process.platform,
}: {
  readonly environment?: NodeJS.ProcessEnv
  readonly platform?: NodeJS.Platform
} = {}): ReadonlyArray<string> => {
  const binaryName = platform === 'win32' ? 'agy.exe' : 'agy'
  const candidates: Array<string> = []
  const seen = new Set<string>()
  const add = (candidate: string) => {
    if (candidate.length === 0 || seen.has(candidate)) return
    seen.add(candidate)
    candidates.push(candidate)
  }

  const rawPath = environment.PATH ?? environment.Path ?? ''
  for (const directory of rawPath.split(delimiter)) {
    const trimmed = directory.trim()
    if (trimmed.length > 0) {
      add(join(trimmed, binaryName))
    }
  }

  const home =
    trimmedEnv(environment, 'HOME') ?? trimmedEnv(environment, 'USERPROFILE')
  if (home !== undefined) {
    add(join(home, '.gemini', 'bin', binaryName))
    add(join(home, '.local', 'bin', binaryName))
  }

  if (platform === 'win32') {
    const localAppData = trimmedEnv(environment, 'LOCALAPPDATA')
    if (localAppData !== undefined) {
      add(join(localAppData, 'Programs', 'antigravity', binaryName))
    }
  } else {
    add(join('/usr/local/bin', binaryName))
    add(join('/usr/bin', binaryName))
  }

  return candidates
}

export const normalizeAcpRelayUrl = (rawUrl: string): string | null => {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return null
  }
  if (parsed.protocol === 'https:') {
    parsed.protocol = 'wss:'
  } else if (parsed.protocol === 'http:') {
    parsed.protocol = 'ws:'
  } else if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
    return null
  }
  if (parsed.pathname === '' || parsed.pathname === '/') {
    parsed.pathname = '/v1/tunnel'
  }
  return parsed.toString()
}

export const defaultAcpRelaySettingsPath = (
  environment: NodeJS.ProcessEnv = process.env
): string | undefined => {
  const explicit = trimmedEnv(environment, 'CV_ACPRELAY_CONFIG')
  if (explicit !== undefined) return explicit
  const home =
    trimmedEnv(environment, 'HOME') ?? trimmedEnv(environment, 'USERPROFILE')
  if (home === undefined) return undefined
  return join(home, '.paseo', 'plugin-settings', 'acprelay', 'acprelay.json')
}

const loadStoredAcpRelaySettings = (
  environment: NodeJS.ProcessEnv,
  readSettingsFile?: (path: string) => string | null
): StoredAcpRelaySettings => {
  const settingsPath = defaultAcpRelaySettingsPath(environment)
  if (settingsPath === undefined) return {}
  let raw: string | null = null
  try {
    if (readSettingsFile !== undefined) {
      raw = readSettingsFile(settingsPath)
    } else if (existsSync(settingsPath)) {
      raw = readFileSync(settingsPath, 'utf8')
    }
  } catch {
    return {}
  }
  if (raw === null || raw.trim().length === 0) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed)
    ) {
      return {}
    }
    const outer = parsed as Record<string, unknown>
    const record =
      outer.values !== null &&
      typeof outer.values === 'object' &&
      !Array.isArray(outer.values)
        ? (outer.values as Record<string, unknown>)
        : outer
    return {
      agentProfile: trimmedString(record.agentProfile),
      mode: trimmedString(record.mode),
      tlsCaFile: trimmedString(record.tlsCaFile),
      tlsCertFile: trimmedString(record.tlsCertFile),
      tlsKeyFile: trimmedString(record.tlsKeyFile),
      tlsServername: trimmedString(record.tlsServername),
      token: trimmedString(record.token),
      url: trimmedString(record.url),
    }
  } catch {
    return {}
  }
}

export const resolveAiConfig = ({
  environment = process.env,
  packagedCodexExecutable,
  readAcpRelaySettingsFile,
}: {
  readonly environment?: NodeJS.ProcessEnv
  readonly packagedCodexExecutable?: string
  readonly readAcpRelaySettingsFile?: (path: string) => string | null
} = {}): AiConfigResolution => {
  const rawProvider = trimmedEnv(environment, 'CV_AI_PROVIDER')?.toLowerCase()
  const provider: DesktopAiProvider | null =
    rawProvider === undefined || rawProvider === 'codex'
      ? 'codex'
      : rawProvider === 'antigravity'
        ? 'antigravity'
        : rawProvider === 'acprelay'
          ? 'acprelay'
          : null

  if (provider === null) {
    return {
      message: `Unsupported CV_AI_PROVIDER "${rawProvider}". Supported values are "codex", "antigravity", and "acprelay".`,
      ok: false,
      provider: 'codex',
    }
  }

  const model = trimmedEnv(environment, 'CV_AI_MODEL') ?? null
  const rawEffort = trimmedEnv(environment, 'CV_AI_EFFORT')?.toLowerCase()

  if (provider === 'codex') {
    if (rawEffort !== undefined && !codexEffortSet.has(rawEffort)) {
      return {
        message: `Unsupported CV_AI_EFFORT "${rawEffort}" for Codex. Supported values: ${codexReasoningEfforts.join(', ')}.`,
        ok: false,
        provider: 'codex',
      }
    }
    return {
      config: {
        effort: (rawEffort as ModelReasoningEffort | undefined) ?? null,
        executable:
          resolveCodexExecutable({ environment }) ?? packagedCodexExecutable,
        model,
        provider: 'codex',
      },
      ok: true,
    }
  }

  if (rawEffort !== undefined && !antigravityEffortSet.has(rawEffort)) {
    return {
      message: `Unsupported CV_AI_EFFORT "${rawEffort}" for ${aiProviderDisplayName(provider)}. Supported values: ${antigravityReasoningEfforts.join(', ')}.`,
      ok: false,
      provider,
    }
  }

  const rawTimeout =
    trimmedEnv(environment, 'CV_AI_TIMEOUT') ??
    trimmedEnv(environment, 'CV_AGY_TIMEOUT')
  if (rawTimeout !== undefined && !durationPattern.test(rawTimeout)) {
    return {
      message: `Invalid CV_AI_TIMEOUT "${rawTimeout}". Use a duration such as "10m", "300s", or "0s".`,
      ok: false,
      provider,
    }
  }

  if (provider === 'antigravity') {
    return {
      config: {
        effort: (rawEffort as AntigravityReasoningEffort | undefined) ?? null,
        executable: resolveAntigravityExecutableOverride({ environment }),
        model,
        provider: 'antigravity',
        timeout: rawTimeout ?? null,
      },
      ok: true,
    }
  }

  const stored = loadStoredAcpRelaySettings(
    environment,
    readAcpRelaySettingsFile
  )
  const rawUrl =
    trimmedEnv(environment, 'CV_ACPRELAY_URL') ??
    trimmedEnv(environment, 'ACPRELAY_URL') ??
    stored.url
  if (rawUrl === undefined) {
    return {
      message:
        'acprelay URL is not configured. Set CV_ACPRELAY_URL (or ACPRELAY_URL) or pair ~/.paseo/plugin-settings/acprelay/acprelay.json.',
      ok: false,
      provider: 'acprelay',
    }
  }

  const normalizedUrl = normalizeAcpRelayUrl(rawUrl)
  if (normalizedUrl === null) {
    return {
      message: `Invalid CV_ACPRELAY_URL "${rawUrl}". Use an https://, wss://, http://, or ws:// URL.`,
      ok: false,
      provider: 'acprelay',
    }
  }

  const rawMode = (
    trimmedEnv(environment, 'CV_ACPRELAY_MODE') ??
    trimmedEnv(environment, 'ACPRELAY_MODE') ??
    stored.mode ??
    'tailscale'
  ).toLowerCase()
  if (rawMode !== 'tailscale' && rawMode !== 'direct') {
    return {
      message: `Unsupported CV_ACPRELAY_MODE "${rawMode}". Supported values are "tailscale" and "direct".`,
      ok: false,
      provider: 'acprelay',
    }
  }
  const mode: AcpRelayNetworkMode = rawMode

  const certFile =
    trimmedEnv(environment, 'CV_ACPRELAY_TLS_CERT') ??
    trimmedEnv(environment, 'ACPRELAY_TLS_CERT') ??
    stored.tlsCertFile
  const keyFile =
    trimmedEnv(environment, 'CV_ACPRELAY_TLS_KEY') ??
    trimmedEnv(environment, 'ACPRELAY_TLS_KEY') ??
    stored.tlsKeyFile
  const caFile =
    trimmedEnv(environment, 'CV_ACPRELAY_TLS_CA') ??
    trimmedEnv(environment, 'ACPRELAY_TLS_CA') ??
    stored.tlsCaFile
  const servername =
    trimmedEnv(environment, 'CV_ACPRELAY_TLS_SERVERNAME') ??
    trimmedEnv(environment, 'ACPRELAY_TLS_SERVERNAME') ??
    stored.tlsServername

  if (mode === 'direct') {
    if (!normalizedUrl.startsWith('wss://')) {
      return {
        message:
          'acprelay direct mode requires an https:// or wss:// URL (plaintext ws:// is forbidden).',
        ok: false,
        provider: 'acprelay',
      }
    }
    if (certFile === undefined || keyFile === undefined) {
      return {
        message:
          'acprelay direct mode requires CV_ACPRELAY_TLS_CERT and CV_ACPRELAY_TLS_KEY.',
        ok: false,
        provider: 'acprelay',
      }
    }
  }

  const tls: AcpRelayTlsConfig | undefined =
    certFile !== undefined && keyFile !== undefined
      ? {
          ...(caFile === undefined ? {} : { caFile }),
          certFile,
          keyFile,
          ...(servername === undefined ? {} : { servername }),
        }
      : undefined

  const token =
    trimmedEnv(environment, 'CV_ACPRELAY_TOKEN') ??
    trimmedEnv(environment, 'ACPRELAY_TOKEN') ??
    stored.token
  const agentProfile =
    trimmedEnv(environment, 'CV_ACPRELAY_AGENT_PROFILE') ??
    trimmedEnv(environment, 'ACPRELAY_AGENT_PROFILE') ??
    stored.agentProfile ??
    'antigravity'

  return {
    config: {
      agentProfile,
      effort: (rawEffort as AntigravityReasoningEffort | undefined) ?? null,
      mode,
      model,
      provider: 'acprelay',
      timeout: rawTimeout ?? null,
      tls,
      token,
      url: normalizedUrl,
    },
    ok: true,
  }
}

export const formatAiRuntimeSummary = ({
  effort,
  model,
  provider,
}: {
  readonly effort: string | null
  readonly model: string | null
  readonly provider: DesktopAiProvider
}): string => {
  const details = [
    model === null ? null : `model ${model}`,
    effort === null ? null : `effort ${effort}`,
  ].filter((part): part is string => part !== null)
  const label = aiProviderDisplayName(provider)
  return details.length === 0 ? label : `${label} (${details.join(', ')})`
}
