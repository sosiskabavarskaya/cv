import { describe, expect, test } from 'bun:test'
import type {
  DesktopAiGenerationRequest,
  DesktopDocumentAssistantRequest,
} from '@cv/application-registry-desktop-contract'
import type { JsonSchema } from 'effect/JsonSchema'

import {
  type AntigravityProcessRunner,
  type AntigravitySchemaWriter,
  makeAntigravityAdapter,
} from './antigravity'
import { AiProviderError, AiSessionRunner } from './shared'

const schema = {
  additionalProperties: false,
  properties: { value: { type: 'integer' } },
  required: ['value'],
  type: 'object',
} satisfies JsonSchema

const request = (
  overrides: Partial<DesktopAiGenerationRequest> = {}
): DesktopAiGenerationRequest => ({
  instructions: 'Use only reviewed facts.',
  operationId: 'operation-1',
  outputSchema: schema,
  prompt: 'Return the value.',
  ...overrides,
})

const assistantRequest = (
  overrides: Partial<DesktopDocumentAssistantRequest> = {}
): DesktopDocumentAssistantRequest => ({
  checkpointId: 'draft-3',
  document: {
    $schema: 'cover-letter.v1',
    body: 'A careful current draft.',
    locale: 'en',
  },
  operationId: 'assistant-operation-1',
  prompt: 'Make the opening more direct.',
  ...overrides,
})

const fakeSchemaWriter = (
  cleaned: Array<string> = [],
  written: Array<string> = []
): AntigravitySchemaWriter => {
  return async (directory, schemaJson) => {
    const path = `${directory}/schema.json`
    written.push(schemaJson)
    return {
      cleanup: async () => {
        cleaned.push(path)
      },
      path,
    }
  }
}

const streamResultStdout = (result: Record<string, unknown>): string =>
  [
    JSON.stringify({ event: 'init', conversation_id: result.conversation_id }),
    JSON.stringify({ event: 'result', result }),
  ].join('\n')

describe('Antigravity (agy) AI provider adapter', () => {
  test('invokes agy in stream-json mode with schema, model, effort, timeout, sandbox, and clean env', async () => {
    let captured: Parameters<AntigravityProcessRunner>[0] | undefined
    const cleaned: Array<string> = []
    const written: Array<string> = []

    const runner = new AiSessionRunner(
      makeAntigravityAdapter({
        effort: 'high',
        environment: {
          AGY_ACCOUNT: 'personal',
          HOME: '/home/tester',
          INFISICAL_TOKEN: 'must-not-leak',
          REGISTRY_API_TOKEN: 'must-not-leak-either',
        },
        executable: '/home/tester/.gemini/bin/agy',
        model: 'gemini-4-neon-high',
        processRunner: async (input) => {
          captured = input
          return {
            code: 0,
            signal: null,
            stderr: '',
            stdout: streamResultStdout({
              conversation_id: 'conv-1',
              response: '{"value":42}',
              status: 'SUCCESS',
              structured_output: { value: 42 },
              usage: {
                input_tokens: 100,
                output_tokens: 20,
                total_tokens: 120,
              },
            }),
          }
        },
        schemaWriter: fakeSchemaWriter(cleaned, written),
        timeout: '10m',
      }),
      '/tmp/work'
    )

    const result = await runner.generate(request())

    expect(captured?.executable).toBe('/home/tester/.gemini/bin/agy')
    expect(captured?.cwd).toBe('/tmp/work')
    expect(captured?.env).toEqual({
      AGY_ACCOUNT: 'personal',
      HOME: '/home/tester',
    })
    expect(captured?.args).toEqual([
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--disable-slash-commands',
      '--sandbox',
      '--json-schema',
      '/tmp/work/schema.json',
      '--model',
      'gemini-4-neon-high',
      '--effort',
      'high',
      '--print-timeout',
      '10m',
    ])
    const stdinPayload = JSON.parse(captured?.stdin.trim() ?? '{}') as {
      event?: string
      message?: { content?: string }
    }
    expect(stdinPayload.event).toBe('user')
    expect(stdinPayload.message?.content).toContain('Use only reviewed facts.')
    expect(written).toEqual([JSON.stringify(schema)])
    expect(cleaned).toEqual(['/tmp/work/schema.json'])
    expect(result).toEqual({
      executor: 'antigravity-local',
      output: { value: 42 },
      usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
    })
  })

  test('streams oversized prompts through NDJSON stdin without CLI arg limits', async () => {
    let captured: Parameters<AntigravityProcessRunner>[0] | undefined
    const largePrompt = 'A'.repeat(20_000)

    const runner = new AiSessionRunner(
      makeAntigravityAdapter({
        executable: 'agy',
        processRunner: async (input) => {
          captured = input
          return {
            code: 0,
            signal: null,
            stderr: '',
            stdout: streamResultStdout({
              response: '```json\n{"value":7}\n```',
              status: 'SUCCESS',
              usage: { input_tokens: 50, output_tokens: 10 },
            }),
          }
        },
        schemaWriter: fakeSchemaWriter(),
      }),
      '/tmp/work'
    )

    const result = await runner.generate(request({ prompt: largePrompt }))

    const stdinPayload = JSON.parse(captured?.stdin.trim() ?? '{}') as {
      message?: { content?: string }
    }
    expect(stdinPayload.message?.content).toContain(largePrompt)
    expect(captured?.args).not.toContain('--print')
    expect(result).toEqual({
      executor: 'antigravity-local',
      output: { value: 7 },
      usage: { inputTokens: 50, outputTokens: 10, totalTokens: 60 },
    })
  })

  test('starts and resumes document assistant conversations via --conversation', async () => {
    const invocations: Array<ReadonlyArray<string>> = []
    const runner = new AiSessionRunner(
      makeAntigravityAdapter({
        executable: 'agy',
        processRunner: async (input) => {
          invocations.push(input.args)
          const resumed = input.args.includes('--conversation')
          return {
            code: 0,
            signal: null,
            stderr: '',
            stdout: streamResultStdout({
              conversation_id: 'conv-123',
              status: 'SUCCESS',
              structured_output: {
                patches: resumed
                  ? []
                  : [
                      {
                        op: 'replace',
                        path: ['body'],
                        valueJson: JSON.stringify('Revised draft.'),
                      },
                    ],
                reply: resumed ? 'Looks good.' : 'Updated the opening.',
              },
              usage: { input_tokens: 30, output_tokens: 15, total_tokens: 45 },
            }),
          }
        },
        schemaWriter: fakeSchemaWriter(),
      }),
      '/tmp/assistant'
    )

    const first = await runner.assist(assistantRequest())
    const second = await runner.assist(
      assistantRequest({
        operationId: 'assistant-operation-2',
        threadId: first.threadId,
      })
    )

    expect(invocations[0]).not.toContain('--conversation')
    expect(invocations[1]).toContain('--conversation')
    expect(invocations[1]).toContain('conv-123')
    expect(first.threadId).toBe('conv-123')
    expect(first.response.patches).toEqual([
      { op: 'replace', path: ['body'], value: 'Revised draft.' },
    ])
    expect(second.threadId).toBe('conv-123')
    expect(second.response.patches).toEqual([])
  })

  test('maps agy auth, rate-limit, and cancellation failures to typed errors', async () => {
    const authRunner = new AiSessionRunner(
      makeAntigravityAdapter({
        executable: 'agy',
        processRunner: async () => ({
          code: 1,
          signal: null,
          stderr: 'Authentication required. Please visit the URL to log in:',
          stdout: '',
        }),
        schemaWriter: fakeSchemaWriter(),
      })
    )
    const authError = await authRunner
      .generate(request())
      .catch((cause: unknown) => cause)
    expect(authError).toBeInstanceOf(AiProviderError)
    expect(authError).toMatchObject({ code: 'ai_not_authenticated' })

    const quotaRunner = new AiSessionRunner(
      makeAntigravityAdapter({
        executable: 'agy',
        processRunner: async () => ({
          code: 1,
          signal: null,
          stderr: '',
          stdout: streamResultStdout({
            error: '429 Resource exhausted: quota exceeded',
            status: 'ERROR',
          }),
        }),
        schemaWriter: fakeSchemaWriter(),
      })
    )
    const quotaError = await quotaRunner
      .generate(request({ operationId: 'op-quota' }))
      .catch((cause: unknown) => cause)
    expect(quotaError).toBeInstanceOf(AiProviderError)
    expect(quotaError).toMatchObject({ code: 'ai_rate_limited' })

    let started: (() => void) | undefined
    const processStarted = new Promise<void>((resolve) => {
      started = resolve
    })
    const cancelRunner = new AiSessionRunner(
      makeAntigravityAdapter({
        executable: 'agy',
        processRunner: ({ signal }) =>
          new Promise((_resolve, reject) => {
            started?.()
            if (signal.aborted) {
              reject(new DOMException('Aborted', 'AbortError'))
              return
            }
            signal.addEventListener(
              'abort',
              () => reject(new DOMException('Aborted', 'AbortError')),
              { once: true }
            )
          }),
        schemaWriter: fakeSchemaWriter(),
      })
    )
    const running = cancelRunner.generate(request({ operationId: 'op-cancel' }))
    await processStarted
    cancelRunner.cancel('op-cancel')
    const cancelError = await running.catch((cause: unknown) => cause)
    expect(cancelError).toBeInstanceOf(AiProviderError)
    expect(cancelError).toMatchObject({ code: 'ai_cancelled' })
  })
})
