import { join } from 'node:path'
import type {
  DesktopAiGenerationRequest,
  DesktopAiGenerationResult,
  DesktopAiStatus,
  DesktopDocumentAssistantRequest,
  DesktopDocumentAssistantResult,
} from '@cv/application-registry-desktop-contract'
import { Context, Effect, Layer, Schedule } from 'effect'
import type { Input as DurationInput } from 'effect/Duration'
import * as FileSystem from 'effect/FileSystem'
import type { PlatformError } from 'effect/PlatformError'

import {
  DesktopDiagnostics,
  type DesktopDiagnosticsShape,
} from '../diagnostics'
import { makeAcpRelayAdapter } from './acprelay'
import {
  type AcpRelayHealthResult,
  type AcpRelayNetworkMode,
  type AcpRelayTlsConfig,
  probeAcpRelayHealth,
} from './acprelay-ws'
import { makeAntigravityAdapter } from './antigravity'
import { makeCodexAdapter } from './codex'
import {
  antigravityExecutableCandidates,
  formatAiRuntimeSummary,
  resolveAiConfig,
} from './config'
import { AiProviderError, AiSessionRunner, normalizeAiError } from './shared'

export interface DesktopAiShape {
  readonly assist: (
    request: DesktopDocumentAssistantRequest
  ) => Effect.Effect<DesktopDocumentAssistantResult, AiProviderError>
  readonly cancel: (operationId: string) => Effect.Effect<void>
  readonly generate: (
    request: DesktopAiGenerationRequest
  ) => Effect.Effect<DesktopAiGenerationResult, AiProviderError>
  readonly status: Effect.Effect<DesktopAiStatus>
}

export class DesktopAi extends Context.Service<DesktopAi, DesktopAiShape>()(
  'cv-desktop/DesktopAi'
) {}

type CleanupRetryOptions = {
  readonly delay?: DurationInput
  readonly times?: number
}

const transientCleanupFailure = (error: PlatformError): boolean =>
  error.reason._tag === 'Busy' || error.reason._tag === 'PermissionDenied'

export const cleanupAiWorkingDirectory = (
  fs: FileSystem.FileSystem,
  diagnostics: DesktopDiagnosticsShape,
  directory: string,
  options: CleanupRetryOptions = {}
): Effect.Effect<void> =>
  fs.remove(directory, { force: true, recursive: true }).pipe(
    Effect.retry({
      schedule: Schedule.spaced(options.delay ?? '50 millis'),
      times: options.times ?? 4,
      while: transientCleanupFailure,
    }),
    Effect.catch((error) =>
      diagnostics.log('error', 'ai-temp-cleanup-failed', error)
    )
  )

const findFirstExistingPath = (
  fs: FileSystem.FileSystem,
  candidates: ReadonlyArray<string>
): Effect.Effect<string | null> =>
  Effect.gen(function* () {
    for (const candidate of candidates) {
      const exists = yield* fs
        .exists(candidate)
        .pipe(Effect.orElseSucceed(() => false))
      if (exists) return candidate
    }
    return null
  })

export const desktopAiLayer = (options: {
  readonly acpRelayHealthProbe?: (input: {
    readonly mode: AcpRelayNetworkMode
    readonly tls?: AcpRelayTlsConfig
    readonly token?: string
    readonly url: string
  }) => Promise<AcpRelayHealthResult>
  readonly environment?: NodeJS.ProcessEnv
  readonly packagedCodexExecutable?: string
  readonly platform?: NodeJS.Platform
  readonly readAcpRelaySettingsFile?: (path: string) => string | null
  readonly temporaryPath: string
  readonly userDataPath?: string
}) =>
  Layer.effect(
    DesktopAi,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const diagnostics = yield* DesktopDiagnostics
      const environment = options.environment ?? process.env
      const resolution = resolveAiConfig({
        environment,
        packagedCodexExecutable: options.packagedCodexExecutable,
        readAcpRelaySettingsFile: options.readAcpRelaySettingsFile,
      })

      if (!resolution.ok) {
        const failure = new AiProviderError(
          'configuration_invalid',
          resolution.message
        )
        return DesktopAi.of({
          assist: () => Effect.fail(failure),
          cancel: () => Effect.void,
          generate: () => Effect.fail(failure),
          status: Effect.succeed({
            available: false,
            effort: null,
            executable: null,
            message: resolution.message,
            model: null,
            provider: resolution.provider,
          }),
        })
      }

      const config = resolution.config
      const resolvedAntigravityExecutable =
        config.provider === 'antigravity'
          ? (config.executable ??
            (yield* findFirstExistingPath(
              fs,
              antigravityExecutableCandidates({
                environment,
                platform: options.platform,
              })
            )))
          : null

      const adapter =
        config.provider === 'acprelay'
          ? makeAcpRelayAdapter({
              agentProfile: config.agentProfile,
              effort: config.effort,
              mode: config.mode,
              model: config.model,
              timeout: config.timeout,
              tls: config.tls,
              token: config.token,
              url: config.url,
            })
          : config.provider === 'antigravity'
            ? makeAntigravityAdapter({
                effort: config.effort,
                environment,
                executable: resolvedAntigravityExecutable ?? 'agy',
                model: config.model,
                timeout: config.timeout,
              })
            : makeCodexAdapter({
                effort: config.effort,
                environment,
                executable: config.executable,
                model: config.model,
              })

      const runner = new AiSessionRunner(adapter)
      const summary = formatAiRuntimeSummary({
        effort: config.effort,
        model: config.model,
        provider: config.provider,
      })
      const healthProbe = options.acpRelayHealthProbe ?? probeAcpRelayHealth

      const status = Effect.gen(function* () {
        if (config.provider === 'acprelay') {
          const health = yield* Effect.promise(() =>
            healthProbe({
              mode: config.mode,
              tls: config.tls,
              token: config.token,
              url: config.url,
            })
          )
          return {
            available: health.ok,
            effort: config.effort,
            executable: config.url,
            message: health.ok
              ? `${summary} is ready via ${config.url} (profile ${config.agentProfile}).`
              : health.message,
            model: config.model,
            provider: 'acprelay',
          } satisfies DesktopAiStatus
        }

        if (config.provider === 'antigravity') {
          const explicit = config.executable ?? null
          const executable =
            explicit ??
            (yield* findFirstExistingPath(
              fs,
              antigravityExecutableCandidates({
                environment,
                platform: options.platform,
              })
            ))
          const available =
            executable !== null &&
            (yield* fs
              .exists(executable)
              .pipe(Effect.orElseSucceed(() => false)))
          return {
            available,
            effort: config.effort,
            executable,
            message: available
              ? `${summary} is ready and will use your local agy sign-in.`
              : explicit !== null
                ? `The configured Antigravity executable was not found at ${explicit}.`
                : 'Antigravity CLI (`agy`) was not found. Install `agy` or set CV_AGY_EXECUTABLE.',
            model: config.model,
            provider: 'antigravity',
          } satisfies DesktopAiStatus
        }

        const executable = runner.executable
        const available =
          executable === null
            ? true
            : yield* fs
                .exists(executable)
                .pipe(Effect.orElseSucceed(() => false))
        return {
          available,
          effort: config.effort,
          executable,
          message: available
            ? `${summary} is available and will use the sign-in for this account.`
            : `The Codex executable is missing at ${executable}.`,
          model: config.model,
          provider: 'codex',
        } satisfies DesktopAiStatus
      })

      const runInIsolatedWorkingDirectory = Effect.fn(
        'DesktopAi.runInIsolatedWorkingDirectory'
      )(function* <Value>(
        operationId: string,
        execute: (workingDirectory: string) => Promise<Value>
      ) {
        const workingDirectory = yield* Effect.acquireRelease(
          fs
            .makeTempDirectory({
              directory: options.temporaryPath,
              prefix: 'cv-registry-ai-',
            })
            .pipe(
              Effect.mapError(
                (cause) =>
                  new AiProviderError(
                    'ai_state_initialization_failed',
                    'AI runtime could not create an isolated working directory.',
                    String(cause)
                  )
              )
            ),
          (directory) => cleanupAiWorkingDirectory(fs, diagnostics, directory)
        )
        return yield* Effect.tryPromise({
          try: (signal) => {
            const cancel = () => runner.cancel(operationId)
            signal.addEventListener('abort', cancel, { once: true })
            return execute(workingDirectory).finally(() =>
              signal.removeEventListener('abort', cancel)
            )
          },
          catch: (error) => normalizeAiError(config.provider, error),
        })
      })

      const runInAssistantWorkingDirectory = Effect.fn(
        'DesktopAi.runInAssistantWorkingDirectory'
      )(function* <Value>(
        operationId: string,
        execute: (workingDirectory: string) => Promise<Value>
      ) {
        if (
          (config.provider !== 'antigravity' &&
            config.provider !== 'acprelay') ||
          options.userDataPath === undefined
        ) {
          return yield* runInIsolatedWorkingDirectory(operationId, execute)
        }
        const assistantDirectory = join(
          options.userDataPath,
          'ai-assistant-workspace'
        )
        yield* fs
          .makeDirectory(assistantDirectory, { recursive: true })
          .pipe(
            Effect.mapError(
              (cause) =>
                new AiProviderError(
                  'ai_state_initialization_failed',
                  `${config.provider === 'acprelay' ? 'acprelay' : 'Antigravity'} could not initialize its assistant workspace directory.`,
                  String(cause)
                )
            )
          )
        return yield* Effect.tryPromise({
          try: (signal) => {
            const cancel = () => runner.cancel(operationId)
            signal.addEventListener('abort', cancel, { once: true })
            return execute(assistantDirectory).finally(() =>
              signal.removeEventListener('abort', cancel)
            )
          },
          catch: (error) => normalizeAiError(config.provider, error),
        })
      })

      const assist = Effect.fn('DesktopAi.assist')(
        (request: DesktopDocumentAssistantRequest) =>
          Effect.scoped(
            runInAssistantWorkingDirectory(
              request.operationId,
              (workingDirectory) => runner.assist(request, workingDirectory)
            )
          )
      )

      const generate = Effect.fn('DesktopAi.generate')(
        (request: DesktopAiGenerationRequest) =>
          Effect.scoped(
            runInIsolatedWorkingDirectory(
              request.operationId,
              (workingDirectory) => runner.generate(request, workingDirectory)
            )
          )
      )

      return DesktopAi.of({
        assist,
        cancel: (operationId) => Effect.sync(() => runner.cancel(operationId)),
        generate,
        status,
      })
    })
  )
