import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import * as FileSystem from 'effect/FileSystem'
import * as PlatformError from 'effect/PlatformError'

import {
  DesktopDiagnostics,
  type DesktopDiagnosticsShape,
} from '../diagnostics'
import { cleanupAiWorkingDirectory, DesktopAi, desktopAiLayer } from './service'

const cleanupError = (tag: PlatformError.SystemErrorTag) =>
  PlatformError.systemError({
    _tag: tag,
    method: 'remove',
    module: 'FileSystem',
    pathOrDescriptor: 'C:\\Temp\\cv-registry-ai-test',
  })

describe('AI working-directory cleanup', () => {
  test('retries a transient Windows handle-release failure', async () => {
    let attempts = 0
    const events: Array<string> = []
    const fs = FileSystem.makeNoop({
      remove: () =>
        Effect.suspend(() => {
          attempts += 1
          return attempts < 3 ? Effect.fail(cleanupError('Busy')) : Effect.void
        }),
    })
    const diagnostics: DesktopDiagnosticsShape = {
      log: (_level, event) =>
        Effect.sync(() => {
          events.push(event)
        }),
    }

    await Effect.runPromise(
      cleanupAiWorkingDirectory(
        fs,
        diagnostics,
        'C:\\Temp\\cv-registry-ai-test',
        {
          delay: '0 millis',
          times: 4,
        }
      )
    )

    expect(attempts).toBe(3)
    expect(events).toEqual([])
  })

  test('logs exhausted cleanup without failing the completed operation', async () => {
    let attempts = 0
    const events: Array<string> = []
    const fs = FileSystem.makeNoop({
      remove: () =>
        Effect.suspend(() => {
          attempts += 1
          return Effect.fail(cleanupError('Busy'))
        }),
    })
    const diagnostics: DesktopDiagnosticsShape = {
      log: (_level, event) =>
        Effect.sync(() => {
          events.push(event)
        }),
    }

    await Effect.runPromise(
      cleanupAiWorkingDirectory(
        fs,
        diagnostics,
        'C:\\Temp\\cv-registry-ai-test',
        {
          delay: '0 millis',
          times: 2,
        }
      )
    )

    expect(attempts).toBe(3)
    expect(events).toEqual(['ai-temp-cleanup-failed'])
  })

  test('does not retry a permanent cleanup failure', async () => {
    let attempts = 0
    const events: Array<string> = []
    const fs = FileSystem.makeNoop({
      remove: () =>
        Effect.suspend(() => {
          attempts += 1
          return Effect.fail(cleanupError('InvalidData'))
        }),
    })
    const diagnostics: DesktopDiagnosticsShape = {
      log: (_level, event) =>
        Effect.sync(() => {
          events.push(event)
        }),
    }

    await Effect.runPromise(
      cleanupAiWorkingDirectory(
        fs,
        diagnostics,
        'C:\\Temp\\cv-registry-ai-test',
        {
          delay: '0 millis',
          times: 4,
        }
      )
    )

    expect(attempts).toBe(1)
    expect(events).toEqual(['ai-temp-cleanup-failed'])
  })
})

describe('DesktopAi service status', () => {
  const diagnosticsLayer = Layer.succeed(DesktopDiagnostics, {
    log: () => Effect.void,
  })

  test('reports Antigravity status with resolved executable, model, and effort', async () => {
    const fs = FileSystem.makeNoop({
      exists: (path) => Effect.succeed(path === '/home/tester/.gemini/bin/agy'),
    })
    const layer = desktopAiLayer({
      environment: {
        CV_AI_EFFORT: 'high',
        CV_AI_MODEL: 'gemini-3-pro',
        CV_AI_PROVIDER: 'antigravity',
        HOME: '/home/tester',
      },
      platform: 'linux',
      temporaryPath: '/tmp',
      userDataPath: '/tmp/user-data',
    }).pipe(
      Layer.provide(
        Layer.merge(Layer.succeed(FileSystem.FileSystem, fs), diagnosticsLayer)
      )
    )

    const status = await Effect.runPromise(
      Effect.flatMap(DesktopAi, (ai) => ai.status).pipe(Effect.provide(layer))
    )

    expect(status).toEqual({
      available: true,
      effort: 'high',
      executable: '/home/tester/.gemini/bin/agy',
      message:
        'Antigravity (model gemini-3-pro, effort high) is ready and will use your local agy sign-in.',
      model: 'gemini-3-pro',
      provider: 'antigravity',
    })
  })

  test('reports acprelay status using the health probe', async () => {
    const fs = FileSystem.makeNoop({
      exists: () => Effect.succeed(false),
    })
    const layer = desktopAiLayer({
      acpRelayHealthProbe: async () => ({ ok: true }),
      environment: {
        CV_ACPRELAY_TOKEN: 'tok',
        CV_ACPRELAY_URL: 'https://relay.tailnet.ts.net',
        CV_AI_EFFORT: 'medium',
        CV_AI_MODEL: 'gemini-3-pro',
        CV_AI_PROVIDER: 'acprelay',
      },
      readAcpRelaySettingsFile: () => null,
      temporaryPath: '/tmp',
      userDataPath: '/tmp/user-data',
    }).pipe(
      Layer.provide(
        Layer.merge(Layer.succeed(FileSystem.FileSystem, fs), diagnosticsLayer)
      )
    )

    const status = await Effect.runPromise(
      Effect.flatMap(DesktopAi, (ai) => ai.status).pipe(Effect.provide(layer))
    )

    expect(status).toEqual({
      available: true,
      effort: 'medium',
      executable: 'wss://relay.tailnet.ts.net/v1/tunnel',
      message:
        'Antigravity (acprelay) (model gemini-3-pro, effort medium) is ready via wss://relay.tailnet.ts.net/v1/tunnel (profile antigravity).',
      model: 'gemini-3-pro',
      provider: 'acprelay',
    })
  })

  test('reports invalid env configuration cleanly without crashing startup', async () => {
    const fs = FileSystem.makeNoop({
      exists: () => Effect.succeed(false),
    })
    const layer = desktopAiLayer({
      environment: { CV_AI_PROVIDER: 'invalid-provider' },
      temporaryPath: '/tmp',
    }).pipe(
      Layer.provide(
        Layer.merge(Layer.succeed(FileSystem.FileSystem, fs), diagnosticsLayer)
      )
    )

    const status = await Effect.runPromise(
      Effect.flatMap(DesktopAi, (ai) => ai.status).pipe(Effect.provide(layer))
    )

    expect(status.available).toBe(false)
    expect(status.message).toContain('Unsupported CV_AI_PROVIDER')
  })
})
