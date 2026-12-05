import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DesktopTokenUsage } from '@cv/application-registry-desktop-contract'

import type { AntigravityReasoningEffort } from './config'
import {
  type AiProviderAdapter,
  AiProviderError,
  type AiTurnInput,
  type AiTurnOutput,
  diagnostic,
  jsonOutput,
  normalizeAiError,
  providerEnvironment,
} from './shared'

const authPromptPattern =
  /authentication required|please visit the url to log in/iu

export type AntigravityProcessResult = {
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
  readonly stderr: string
  readonly stdout: string
}

export type AntigravityProcessRunner = (input: {
  readonly args: ReadonlyArray<string>
  readonly cwd: string | undefined
  readonly env: Record<string, string>
  readonly executable: string
  readonly signal: AbortSignal
  readonly stdin: string
}) => Promise<AntigravityProcessResult>

export type AntigravitySchemaWriter = (
  directory: string,
  schemaJson: string
) => Promise<{
  readonly cleanup: () => Promise<void>
  readonly path: string
}>

export type AntigravityAdapterOptions = {
  readonly effort?: AntigravityReasoningEffort | null
  readonly environment?: NodeJS.ProcessEnv
  readonly executable?: string
  readonly model?: string | null
  readonly processRunner?: AntigravityProcessRunner
  readonly schemaWriter?: AntigravitySchemaWriter
  readonly timeout?: string | null
}

type AntigravityEnvelope = {
  readonly conversation_id?: unknown
  readonly error?: unknown
  readonly response?: unknown
  readonly status?: unknown
  readonly structured_output?: unknown
  readonly usage?: {
    readonly input_tokens?: unknown
    readonly output_tokens?: unknown
    readonly total_tokens?: unknown
  } | null
}

const antigravityAllowedPrefixes = [
  'AGY_',
  'ANTIGRAVITY_',
  'GEMINI_',
  'GOOGLE_',
] as const

export const antigravityEnvironment = (
  environment: NodeJS.ProcessEnv
): Record<string, string> =>
  providerEnvironment(environment, antigravityAllowedPrefixes)

const numericOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

const tokenUsage = (usage: AntigravityEnvelope['usage']): DesktopTokenUsage => {
  if (usage === null || usage === undefined || typeof usage !== 'object') {
    return { inputTokens: null, outputTokens: null, totalTokens: null }
  }
  const inputTokens = numericOrNull(usage.input_tokens)
  const outputTokens = numericOrNull(usage.output_tokens)
  const reportedTotal = numericOrNull(usage.total_tokens)
  const totalTokens =
    reportedTotal ??
    (inputTokens !== null && outputTokens !== null
      ? inputTokens + outputTokens
      : null)
  return { inputTokens, outputTokens, totalTokens }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const unwrapResultEnvelope = (value: unknown): AntigravityEnvelope | null => {
  if (!isRecord(value)) return null
  if (value.event === 'result' && isRecord(value.result)) {
    return value.result as AntigravityEnvelope
  }
  if (
    'status' in value ||
    'structured_output' in value ||
    'response' in value ||
    'error' in value
  ) {
    return value as AntigravityEnvelope
  }
  return null
}

const parseEnvelope = (stdout: string): AntigravityEnvelope | null => {
  const trimmed = stdout.trim()
  if (trimmed.length === 0) return null
  const lines = trimmed
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('{') && line.endsWith('}'))

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const candidate = lines[index]
    if (candidate === undefined) continue
    try {
      const envelope = unwrapResultEnvelope(JSON.parse(candidate))
      if (envelope !== null) return envelope
    } catch {
      // Keep scanning backwards for a valid JSON envelope line.
    }
  }

  try {
    return unwrapResultEnvelope(JSON.parse(trimmed))
  } catch {
    return null
  }
}

const defaultSchemaWriter: AntigravitySchemaWriter = async (
  directory,
  schemaJson
) => {
  const filePath = join(directory, `.cv-ai-schema-${randomUUID()}.json`)
  await writeFile(filePath, schemaJson, { encoding: 'utf8', mode: 0o600 })
  return {
    cleanup: async () => {
      await rm(filePath, { force: true }).catch(() => undefined)
    },
    path: filePath,
  }
}

const defaultProcessRunner: AntigravityProcessRunner = ({
  args,
  cwd,
  env,
  executable,
  signal,
  stdin,
}) =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }

    const child = spawn(executable, [...args], {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })

    let stdout = ''
    let stderr = ''
    let settled = false
    let killTimer: ReturnType<typeof setTimeout> | undefined

    const finish = (callback: () => void) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      if (killTimer !== undefined) clearTimeout(killTimer)
      callback()
    }

    const terminateChild = () => {
      try {
        child.kill('SIGTERM')
      } catch {
        // Process already exited.
      }
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          // Process already exited.
        }
      }, 1_500)
    }

    const onAbort = () => {
      terminateChild()
      finish(() => reject(new DOMException('Aborted', 'AbortError')))
    }

    const checkAuthPrompt = (chunk: string) => {
      if (!authPromptPattern.test(chunk)) return
      terminateChild()
      finish(() =>
        reject(
          new AiProviderError(
            'ai_not_authenticated',
            'Antigravity (agy) is not signed in. Sign in with `agy`, then run the workflow again.',
            [stderr, stdout].filter((part) => part.length > 0).join('\n')
          )
        )
      )
    }

    signal.addEventListener('abort', onAbort, { once: true })

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')

    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
      checkAuthPrompt(chunk)
    })

    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
      checkAuthPrompt(chunk)
    })

    child.on('error', (error) => {
      finish(() => reject(error))
    })

    child.on('close', (code, exitSignal) => {
      finish(() => resolve({ code, signal: exitSignal, stderr, stdout }))
    })

    child.stdin.on('error', () => {
      // Ignore EPIPE if the process exits early (e.g., invalid flag or auth error).
    })
    child.stdin.end(stdin, 'utf8')
  })

export const makeAntigravityAdapter = (
  options: AntigravityAdapterOptions = {}
): AiProviderAdapter => {
  const environment = options.environment ?? process.env
  const executable = options.executable ?? 'agy'
  const model = options.model ?? null
  const effort = options.effort ?? null
  const timeout = options.timeout ?? null
  const processRunner = options.processRunner ?? defaultProcessRunner
  const schemaWriter = options.schemaWriter ?? defaultSchemaWriter

  return {
    effort,
    executable,
    executor: 'antigravity-local',
    model,
    provider: 'antigravity',
    runTurn: async ({
      outputSchema,
      prompt,
      signal,
      threadId,
      workingDirectory,
    }: AiTurnInput): Promise<AiTurnOutput> => {
      const schemaDirectory = workingDirectory ?? tmpdir()
      const schemaHandle = await schemaWriter(
        schemaDirectory,
        JSON.stringify(outputSchema)
      )
      try {
        if (signal.aborted) {
          throw new DOMException('Aborted', 'AbortError')
        }
        const args = [
          '--input-format',
          'stream-json',
          '--output-format',
          'stream-json',
          '--disable-slash-commands',
          '--sandbox',
          '--json-schema',
          schemaHandle.path,
          ...(model === null ? [] : ['--model', model]),
          ...(effort === null ? [] : ['--effort', effort]),
          ...(timeout === null ? [] : ['--print-timeout', timeout]),
          ...(threadId === undefined ? [] : ['--conversation', threadId]),
        ]
        const stdin = `${JSON.stringify({
          event: 'user',
          message: { content: prompt },
        })}\n`

        const result = await processRunner({
          args,
          cwd: workingDirectory,
          env: antigravityEnvironment(environment),
          executable,
          signal,
          stdin,
        })

        const envelope = parseEnvelope(result.stdout)
        const envelopeError =
          typeof envelope?.error === 'string' &&
          envelope.error.trim().length > 0
            ? envelope.error.trim()
            : null
        const envelopeFailed =
          typeof envelope?.status === 'string' &&
          envelope.status.toUpperCase() === 'ERROR'

        if (envelopeFailed || envelopeError !== null || result.code !== 0) {
          const failureText =
            [envelopeError, result.stderr.trim(), result.stdout.trim()]
              .filter(
                (part): part is string => part !== null && part.length > 0
              )
              .join('\n') ||
            `Antigravity CLI exited with code ${result.code ?? 'unknown'}.`
          throw normalizeAiError(
            'antigravity',
            new Error(failureText),
            signal.aborted
          )
        }

        if (envelope === null) {
          throw new AiProviderError(
            'ai_output_invalid',
            'Antigravity completed without a valid JSON response envelope.',
            diagnostic(result.stdout || result.stderr)
          )
        }

        const output =
          envelope.structured_output !== undefined &&
          envelope.structured_output !== null
            ? envelope.structured_output
            : typeof envelope.response === 'string' &&
                envelope.response.trim().length > 0
              ? jsonOutput(envelope.response, 'antigravity')
              : (() => {
                  throw new AiProviderError(
                    'ai_output_invalid',
                    'Antigravity completed without structured JSON output.',
                    diagnostic(result.stdout)
                  )
                })()

        const conversationId =
          typeof envelope.conversation_id === 'string' &&
          envelope.conversation_id.trim().length > 0
            ? envelope.conversation_id.trim()
            : null

        return {
          output,
          threadId: conversationId,
          usage: tokenUsage(envelope.usage),
        }
      } finally {
        await schemaHandle.cleanup()
      }
    },
  }
}
