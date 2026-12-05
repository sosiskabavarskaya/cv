import { delimiter, join } from 'node:path'
import type { DesktopAiProvider } from '@cv/application-registry-desktop-contract'
import type { ModelReasoningEffort } from '@openai/codex-sdk'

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

export type ResolvedAiConfig =
  | ResolvedCodexAiConfig
  | ResolvedAntigravityAiConfig

export type AiConfigResolution =
  | { readonly config: ResolvedAiConfig; readonly ok: true }
  | {
      readonly message: string
      readonly ok: false
      readonly provider: DesktopAiProvider
    }

const trimmedEnv = (
  environment: NodeJS.ProcessEnv,
  key: string
): string | undefined => {
  const value = environment[key]?.trim()
  return value && value.length > 0 ? value : undefined
}

export const aiProviderDisplayName = (provider: DesktopAiProvider): string =>
  provider === 'antigravity' ? 'Antigravity' : 'Codex'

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

export const resolveAiConfig = ({
  environment = process.env,
  packagedCodexExecutable,
}: {
  readonly environment?: NodeJS.ProcessEnv
  readonly packagedCodexExecutable?: string
} = {}): AiConfigResolution => {
  const rawProvider = trimmedEnv(environment, 'CV_AI_PROVIDER')?.toLowerCase()
  const provider: DesktopAiProvider | null =
    rawProvider === undefined || rawProvider === 'codex'
      ? 'codex'
      : rawProvider === 'antigravity'
        ? 'antigravity'
        : null

  if (provider === null) {
    return {
      message: `Unsupported CV_AI_PROVIDER "${rawProvider}". Supported values are "codex" and "antigravity".`,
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
      message: `Unsupported CV_AI_EFFORT "${rawEffort}" for Antigravity. Supported values: ${antigravityReasoningEfforts.join(', ')}.`,
      ok: false,
      provider: 'antigravity',
    }
  }

  const rawTimeout =
    trimmedEnv(environment, 'CV_AI_TIMEOUT') ??
    trimmedEnv(environment, 'CV_AGY_TIMEOUT')
  if (rawTimeout !== undefined && !durationPattern.test(rawTimeout)) {
    return {
      message: `Invalid CV_AI_TIMEOUT "${rawTimeout}". Use a duration such as "10m", "300s", or "0s".`,
      ok: false,
      provider: 'antigravity',
    }
  }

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
