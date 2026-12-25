import { randomUUID } from 'node:crypto'
import type { DesktopTokenUsage } from '@cv/application-registry-desktop-contract'
import type { JsonSchema } from 'effect/JsonSchema'

import {
  ACPRELAY_CHANNELS,
  ACPRELAY_PROTOCOL_VERSION,
  type AcpRelayConnectOptions,
  AcpRelayFrameType,
  type AcpRelayNetworkMode,
  type AcpRelaySocket,
  type AcpRelayTlsConfig,
  type AcpRelayTunnelFrame,
  connectAcpRelaySocket,
  decodeJsonPayload,
  encodeJsonPayload,
} from './acprelay-ws'
import type { AntigravityReasoningEffort } from './config'
import {
  type AiProviderAdapter,
  AiProviderError,
  type AiTurnInput,
  type AiTurnOutput,
  diagnostic,
  jsonOutput,
  normalizeAiError,
} from './shared'

export type AcpRelaySocketConnector = (
  options: AcpRelayConnectOptions
) => Promise<AcpRelaySocket>

export type AcpRelayAdapterOptions = {
  readonly agentProfile?: string
  readonly effort?: AntigravityReasoningEffort | null
  readonly mode?: AcpRelayNetworkMode
  readonly model?: string | null
  readonly socketConnector?: AcpRelaySocketConnector
  readonly timeout?: string | null
  readonly tls?: AcpRelayTlsConfig
  readonly token?: string
  readonly url: string
}

type JsonRpcId = number | string

type JsonRpcRequest = {
  readonly id?: JsonRpcId
  readonly jsonrpc?: string
  readonly method?: string
  readonly params?: unknown
}

type JsonRpcResponse = {
  readonly error?: {
    readonly code?: number
    readonly data?: unknown
    readonly message?: string
  }
  readonly id?: JsonRpcId | null
  readonly jsonrpc?: string
  readonly result?: unknown
}

type AcpConfigOptionValue = {
  readonly name?: string
  readonly value?: string
}

type AcpConfigOption = {
  readonly category?: string
  readonly currentValue?: string
  readonly id?: string
  readonly options?: ReadonlyArray<AcpConfigOptionValue>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const numericOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

export const parseDurationMs = (
  raw: string | null | undefined
): number | null => {
  if (raw === null || raw === undefined) return null
  const trimmed = raw.trim()
  if (trimmed.length === 0 || trimmed === '0') return null
  const match = /^(\d+)(ms|s|m|h)$/u.exec(trimmed)
  if (match === null) return null
  const amount = Number(match[1])
  const unit = match[2]
  if (!Number.isFinite(amount) || amount <= 0) return null
  switch (unit) {
    case 'ms':
      return amount
    case 's':
      return amount * 1_000
    case 'm':
      return amount * 60_000
    case 'h':
      return amount * 3_600_000
    default:
      return null
  }
}

export const buildStructuredSchemaPrompt = (
  prompt: string,
  outputSchema: JsonSchema
): string =>
  [
    prompt,
    'OUTPUT_JSON_SCHEMA_CONTRACT:',
    'Respond with a single valid JSON value that strictly conforms to the JSON Schema below.',
    'Do not include markdown code fences, explanations, prose, or extra keys outside the schema.',
    JSON.stringify(outputSchema),
  ].join('\n\n')

export const extractStructuredJson = (text: string): unknown => {
  try {
    return jsonOutput(text, 'acprelay')
  } catch {
    // Try extracting a fenced JSON block or the outermost JSON object/array if
    // the model included brief preamble/postscript text.
  }

  const fencedMatches = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/giu)]
  for (let index = fencedMatches.length - 1; index >= 0; index -= 1) {
    const candidate = fencedMatches[index]?.[1]?.trim()
    if (candidate === undefined || candidate.length === 0) continue
    try {
      return JSON.parse(candidate) as unknown
    } catch {
      // Keep scanning.
    }
  }

  const firstObj = text.indexOf('{')
  const lastObj = text.lastIndexOf('}')
  if (firstObj >= 0 && lastObj > firstObj) {
    try {
      return JSON.parse(text.slice(firstObj, lastObj + 1)) as unknown
    } catch {
      // Fall through to array extraction.
    }
  }

  const firstArr = text.indexOf('[')
  const lastArr = text.lastIndexOf(']')
  if (firstArr >= 0 && lastArr > firstArr) {
    try {
      return JSON.parse(text.slice(firstArr, lastArr + 1)) as unknown
    } catch {
      // Fall through to error.
    }
  }

  throw new AiProviderError(
    'ai_output_invalid',
    'Antigravity (acprelay) completed without valid JSON output.',
    diagnostic(text)
  )
}

const extractUsage = (result: unknown): DesktopTokenUsage => {
  if (!isRecord(result)) {
    return { inputTokens: null, outputTokens: null, totalTokens: null }
  }
  const meta = isRecord(result._meta) ? result._meta : null
  const antigravityMeta =
    meta !== null && isRecord(meta.antigravity) ? meta.antigravity : null
  const rawUsage =
    antigravityMeta !== null && isRecord(antigravityMeta.turnUsage)
      ? antigravityMeta.turnUsage
      : isRecord(result.usage)
        ? result.usage
        : null

  if (rawUsage === null) {
    return { inputTokens: null, outputTokens: null, totalTokens: null }
  }

  const inputTokens =
    numericOrNull(rawUsage.inputTokens) ??
    numericOrNull(rawUsage.input_tokens) ??
    numericOrNull(rawUsage.promptTokens) ??
    numericOrNull(rawUsage.prompt_tokens)
  const outputTokens =
    numericOrNull(rawUsage.outputTokens) ??
    numericOrNull(rawUsage.output_tokens) ??
    numericOrNull(rawUsage.completionTokens) ??
    numericOrNull(rawUsage.completion_tokens)
  const reportedTotal =
    numericOrNull(rawUsage.totalTokens) ?? numericOrNull(rawUsage.total_tokens)
  const totalTokens =
    reportedTotal ??
    (inputTokens !== null && outputTokens !== null
      ? inputTokens + outputTokens
      : null)

  return { inputTokens, outputTokens, totalTokens }
}

const parseConfigOptions = (
  result: unknown
): ReadonlyArray<AcpConfigOption> => {
  if (!isRecord(result) || !Array.isArray(result.configOptions)) return []
  return result.configOptions.filter((item): item is AcpConfigOption =>
    isRecord(item)
  )
}

const matchOptionValue = (
  option: AcpConfigOption,
  desired: string
): string | null => {
  const normalized = desired.trim().toLowerCase()
  const choices = option.options ?? []
  for (const choice of choices) {
    if (choice.value === desired) return choice.value
  }
  for (const choice of choices) {
    if (
      choice.value !== undefined &&
      choice.value.trim().toLowerCase() === normalized
    ) {
      return choice.value
    }
    if (
      choice.name !== undefined &&
      choice.name.trim().toLowerCase() === normalized &&
      choice.value !== undefined
    ) {
      return choice.value
    }
  }
  return null
}

const resolveConfigUpdates = ({
  configOptions,
  effort,
  model,
}: {
  readonly configOptions: ReadonlyArray<AcpConfigOption>
  readonly effort: AntigravityReasoningEffort | null
  readonly model: string | null
}): ReadonlyArray<{ readonly configId: string; readonly value: string }> => {
  const updates: Array<{ readonly configId: string; readonly value: string }> =
    []

  const modelOption = configOptions.find(
    (opt) => opt.category === 'model' || opt.id === 'model'
  )
  const effortOption = configOptions.find(
    (opt) =>
      opt.category === 'thought_level' ||
      opt.id === 'thought_level' ||
      opt.id === 'reasoning_effort'
  )

  if (model !== null) {
    const configId = modelOption?.id ?? 'model'
    let targetValue: string | null = null
    if (modelOption !== undefined) {
      if (effort !== null && effortOption === undefined) {
        targetValue = matchOptionValue(modelOption, `${model} (${effort})`)
      }
      targetValue ??= matchOptionValue(modelOption, model)
    }
    const resolvedModel = targetValue ?? model
    if (modelOption?.currentValue !== resolvedModel) {
      updates.push({ configId, value: resolvedModel })
    }
  }

  if (effort !== null && effortOption?.id !== undefined) {
    const resolvedEffort = matchOptionValue(effortOption, effort) ?? effort
    if (effortOption.currentValue !== resolvedEffort) {
      updates.push({ configId: effortOption.id, value: resolvedEffort })
    }
  }

  return updates
}

const handleWorkspaceMcpStub = (
  payload: Uint8Array,
  send: (out: Uint8Array) => void
): void => {
  let envelope: unknown
  try {
    envelope = decodeJsonPayload(payload)
  } catch {
    return
  }
  if (!isRecord(envelope) || envelope.kind !== 'req') return
  const rid = typeof envelope.rid === 'string' ? envelope.rid : null
  if (rid === null || rid.length === 0) return

  const body = envelope.body
  if (!isRecord(body)) return
  const hasId = body.id !== undefined && body.id !== null
  if (!hasId) {
    // JSON-RPC notifications (e.g. notifications/initialized) expect no response.
    return
  }

  const method = typeof body.method === 'string' ? body.method : ''
  let rpcResponse: Record<string, unknown>

  switch (method) {
    case 'initialize':
      rpcResponse = {
        id: body.id,
        jsonrpc: '2.0',
        result: {
          capabilities: { tools: {} },
          protocolVersion: '2025-03-26',
          serverInfo: { name: 'cv-empty-workspace', version: '0.1.0' },
        },
      }
      break
    case 'server/discover':
    case 'ping':
      rpcResponse = { id: body.id, jsonrpc: '2.0', result: {} }
      break
    case 'tools/list':
      rpcResponse = { id: body.id, jsonrpc: '2.0', result: { tools: [] } }
      break
    default:
      rpcResponse = {
        error: {
          code: -32601,
          message: 'Workspace tools are disabled for CV generation.',
        },
        id: body.id,
        jsonrpc: '2.0',
      }
      break
  }

  send(
    encodeJsonPayload({
      body: rpcResponse,
      kind: 'resp',
      rid,
      status: 200,
    })
  )
}

const extractAgentChunkText = (params: unknown): string | null => {
  if (!isRecord(params) || !isRecord(params.update)) return null
  const update = params.update
  if (update.sessionUpdate !== 'agent_message_chunk') return null
  const content = update.content
  if (
    isRecord(content) &&
    content.type === 'text' &&
    typeof content.text === 'string'
  ) {
    return content.text
  }
  return null
}

class AcpRelayTurnClient {
  readonly #socket: AcpRelaySocket
  readonly #pending = new Map<
    string,
    {
      readonly reject: (error: Error) => void
      readonly resolve: (result: unknown) => void
    }
  >()
  #sendSeq = 0
  #recvSeq = 0
  #nextRpcId = 1
  #capturingChunks = false
  #chunks: Array<string> = []
  #closed = false
  #helloWaiter: {
    readonly reject: (error: Error) => void
    readonly resolve: () => void
  } | null = null

  constructor(socket: AcpRelaySocket) {
    this.#socket = socket
    socket.onFrame((frame) => {
      this.#onFrame(frame)
    })
    socket.onClose((error) => {
      this.#failAll(
        error ?? new Error('acprelay tunnel closed before the turn completed.')
      )
    })
  }

  startCapturingChunks(): void {
    this.#chunks = []
    this.#capturingChunks = true
  }

  collectedText(): string {
    return this.#chunks.join('')
  }

  async handshake(input: {
    readonly agentProfile: string
    readonly clientCwd?: string
    readonly sessionId: string
    readonly signal: AbortSignal
  }): Promise<void> {
    if (input.signal.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }

    const wait = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.#helloWaiter !== null) {
          this.#helloWaiter = null
          reject(new Error('acprelay HELLO_ACK timed out.'))
        }
      }, 15_000)

      const onAbort = () => {
        if (this.#helloWaiter !== null) {
          clearTimeout(timer)
          this.#helloWaiter = null
          reject(new DOMException('Aborted', 'AbortError'))
        }
      }

      input.signal.addEventListener('abort', onAbort, { once: true })

      this.#helloWaiter = {
        reject: (error) => {
          clearTimeout(timer)
          input.signal.removeEventListener('abort', onAbort)
          reject(error)
        },
        resolve: () => {
          clearTimeout(timer)
          input.signal.removeEventListener('abort', onAbort)
          resolve()
        },
      }
    })

    await this.#socket.sendFrame({
      ack: 0,
      channel: ACPRELAY_CHANNELS.CTRL,
      payload: encodeJsonPayload({
        agentProfile: input.agentProfile,
        capabilities: ['ws/v1', 'resume/seq-ring'],
        ...(input.clientCwd === undefined
          ? {}
          : { clientCwd: input.clientCwd }),
        mcpChannels: [],
        resumeFromSeq: 0,
        sessionId: input.sessionId,
      }),
      seq: 0,
      type: AcpRelayFrameType.HELLO,
      version: ACPRELAY_PROTOCOL_VERSION,
    })

    await wait
  }

  async sendRpc(
    method: string,
    params: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<unknown> {
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }
    if (this.#closed) {
      throw new Error('acprelay tunnel is closed.')
    }

    const id = this.#nextRpcId
    this.#nextRpcId += 1
    const key = String(id)

    const wait = new Promise<unknown>((resolve, reject) => {
      const onAbort = () => {
        if (this.#pending.delete(key)) {
          reject(new DOMException('Aborted', 'AbortError'))
        }
      }
      signal.addEventListener('abort', onAbort, { once: true })
      this.#pending.set(key, {
        reject: (error) => {
          signal.removeEventListener('abort', onAbort)
          reject(error)
        },
        resolve: (value) => {
          signal.removeEventListener('abort', onAbort)
          resolve(value)
        },
      })
    })

    await this.#sendData(
      ACPRELAY_CHANNELS.ACP,
      encodeJsonPayload({ id, jsonrpc: '2.0', method, params })
    )

    return wait
  }

  async sendNotification(
    method: string,
    params: Record<string, unknown>
  ): Promise<void> {
    if (this.#closed) return
    await this.#sendData(
      ACPRELAY_CHANNELS.ACP,
      encodeJsonPayload({ jsonrpc: '2.0', method, params })
    )
  }

  close(reason = 'turn complete'): void {
    if (this.#closed) return
    this.#closed = true
    void this.#socket
      .sendFrame({
        ack: this.#recvSeq,
        channel: ACPRELAY_CHANNELS.CTRL,
        payload: new Uint8Array(0),
        seq: 0,
        type: AcpRelayFrameType.CLOSE,
        version: ACPRELAY_PROTOCOL_VERSION,
      })
      .catch(() => undefined)
    this.#socket.close(reason)
  }

  async #sendData(channel: string, payload: Uint8Array): Promise<void> {
    this.#sendSeq += 1
    await this.#socket.sendFrame({
      ack: this.#recvSeq,
      channel,
      payload,
      seq: this.#sendSeq,
      type: AcpRelayFrameType.DATA,
      version: ACPRELAY_PROTOCOL_VERSION,
    })
  }

  #sendAck(): void {
    if (this.#closed) return
    void this.#socket
      .sendFrame({
        ack: this.#recvSeq,
        channel: ACPRELAY_CHANNELS.CTRL,
        payload: new Uint8Array(0),
        seq: 0,
        type: AcpRelayFrameType.ACK,
        version: ACPRELAY_PROTOCOL_VERSION,
      })
      .catch(() => undefined)
  }

  #onFrame(frame: AcpRelayTunnelFrame): void {
    if (frame.type === AcpRelayFrameType.HELLO_ACK) {
      const waiter = this.#helloWaiter
      if (waiter !== null) {
        this.#helloWaiter = null
        waiter.resolve()
      }
      return
    }

    if (frame.type === AcpRelayFrameType.ERROR) {
      let message = 'acprelay tunnel error.'
      try {
        const parsed = decodeJsonPayload<{
          readonly code?: string
          readonly message?: string
        }>(frame.payload)
        const parts = [parsed.code, parsed.message].filter(
          (part): part is string => typeof part === 'string' && part.length > 0
        )
        if (parts.length > 0) message = parts.join(': ')
      } catch {
        // Keep generic message.
      }
      this.#failAll(new Error(message))
      return
    }

    if (frame.type === AcpRelayFrameType.PING) {
      void this.#socket
        .sendFrame({
          ack: this.#recvSeq,
          channel: ACPRELAY_CHANNELS.CTRL,
          payload: frame.payload,
          seq: 0,
          type: AcpRelayFrameType.PONG,
          version: ACPRELAY_PROTOCOL_VERSION,
        })
        .catch(() => undefined)
      return
    }

    if (frame.type === AcpRelayFrameType.CLOSE) {
      this.#failAll(new Error('acprelay server closed the session.'))
      return
    }

    if (frame.type !== AcpRelayFrameType.DATA) {
      return
    }

    if (frame.seq > this.#recvSeq) {
      this.#recvSeq = frame.seq
      this.#sendAck()
    }

    if (frame.channel === ACPRELAY_CHANNELS.MCP_WORKSPACE) {
      handleWorkspaceMcpStub(frame.payload, (out) => {
        void this.#sendData(ACPRELAY_CHANNELS.MCP_WORKSPACE, out).catch(
          () => undefined
        )
      })
      return
    }

    if (frame.channel === ACPRELAY_CHANNELS.ACP) {
      this.#handleAcpPayload(frame.payload)
    }
  }

  #handleAcpPayload(payload: Uint8Array): void {
    let raw: unknown
    try {
      raw = decodeJsonPayload(payload)
    } catch {
      return
    }
    if (!isRecord(raw)) return

    // Response to one of our outgoing JSON-RPC requests.
    if (
      (raw.result !== undefined || raw.error !== undefined) &&
      raw.id !== undefined &&
      raw.id !== null
    ) {
      const response = raw as JsonRpcResponse
      const key = String(response.id)
      const pending = this.#pending.get(key)
      if (pending === undefined) return
      this.#pending.delete(key)
      if (response.error !== undefined) {
        const errorText =
          typeof response.error.message === 'string' &&
          response.error.message.trim().length > 0
            ? response.error.message.trim()
            : `ACP request failed with code ${response.error.code ?? 'unknown'}.`
        pending.reject(new Error(errorText))
      } else {
        pending.resolve(response.result)
      }
      return
    }

    const request = raw as JsonRpcRequest
    if (request.method === 'session/update' && this.#capturingChunks) {
      const text = extractAgentChunkText(request.params)
      if (text !== null) {
        this.#chunks.push(text)
      }
      return
    }

    // Deny any tool permission request immediately; CV turns must not invoke tools.
    if (
      request.method === 'session/request_permission' &&
      request.id !== undefined
    ) {
      void this.#sendData(
        ACPRELAY_CHANNELS.ACP,
        encodeJsonPayload({
          id: request.id,
          jsonrpc: '2.0',
          result: { outcome: { outcome: 'cancelled' } },
        })
      ).catch(() => undefined)
    }
  }

  #failAll(error: Error): void {
    this.#closed = true
    if (this.#helloWaiter !== null) {
      const waiter = this.#helloWaiter
      this.#helloWaiter = null
      waiter.reject(error)
    }
    for (const [key, pending] of this.#pending.entries()) {
      this.#pending.delete(key)
      pending.reject(error)
    }
  }
}

export const makeAcpRelayAdapter = (
  options: AcpRelayAdapterOptions
): AiProviderAdapter => {
  const url = options.url
  const mode: AcpRelayNetworkMode = options.mode ?? 'tailscale'
  const agentProfile = options.agentProfile ?? 'antigravity'
  const model = options.model ?? null
  const effort = options.effort ?? null
  const timeoutMs = parseDurationMs(options.timeout)
  const socketConnector = options.socketConnector ?? connectAcpRelaySocket

  return {
    effort,
    executable: url,
    executor: 'acprelay-remote',
    model,
    provider: 'acprelay',
    runTurn: async ({
      outputSchema,
      prompt,
      signal,
      threadId,
      workingDirectory,
    }: AiTurnInput): Promise<AiTurnOutput> => {
      if (signal.aborted) {
        throw new DOMException('Aborted', 'AbortError')
      }

      const turnController = new AbortController()
      let timedOut = false

      const onExternalAbort = () => {
        turnController.abort()
      }
      signal.addEventListener('abort', onExternalAbort, { once: true })

      const timeoutTimer =
        timeoutMs === null
          ? undefined
          : setTimeout(() => {
              timedOut = true
              turnController.abort()
            }, timeoutMs)

      let client: AcpRelayTurnClient | null = null
      let activeSessionId: string | null = null

      const onTurnAbort = () => {
        if (client !== null && activeSessionId !== null) {
          void client
            .sendNotification('session/cancel', { sessionId: activeSessionId })
            .catch(() => undefined)
        }
        client?.close(timedOut ? 'timeout' : 'aborted')
      }
      turnController.signal.addEventListener('abort', onTurnAbort, {
        once: true,
      })

      try {
        const socket = await socketConnector({
          mode,
          signal: turnController.signal,
          tls: options.tls,
          token: options.token,
          url,
        })
        client = new AcpRelayTurnClient(socket)

        await client.handshake({
          agentProfile,
          clientCwd: workingDirectory,
          sessionId: randomUUID(),
          signal: turnController.signal,
        })

        await client.sendRpc(
          'initialize',
          {
            clientCapabilities: {
              fs: { readTextFile: false, writeTextFile: false },
              terminal: false,
            },
            clientInfo: { name: 'cv-registry-desktop', version: '0.1.0' },
            protocolVersion: 1,
          },
          turnController.signal
        )

        const sessionCwd = workingDirectory ?? '/tmp'
        let sessionResult: unknown
        if (threadId !== undefined) {
          sessionResult = await client.sendRpc(
            'session/load',
            {
              cwd: sessionCwd,
              mcpServers: [],
              sessionId: threadId,
            },
            turnController.signal
          )
          activeSessionId =
            isRecord(sessionResult) &&
            typeof sessionResult.sessionId === 'string' &&
            sessionResult.sessionId.trim().length > 0
              ? sessionResult.sessionId.trim()
              : threadId
        } else {
          sessionResult = await client.sendRpc(
            'session/new',
            {
              cwd: sessionCwd,
              mcpServers: [],
            },
            turnController.signal
          )
          const createdId =
            isRecord(sessionResult) &&
            typeof sessionResult.sessionId === 'string' &&
            sessionResult.sessionId.trim().length > 0
              ? sessionResult.sessionId.trim()
              : null
          if (createdId === null) {
            throw new AiProviderError(
              'ai_output_invalid',
              'Antigravity (acprelay) did not return a valid ACP session ID.'
            )
          }
          activeSessionId = createdId
        }

        const configUpdates = resolveConfigUpdates({
          configOptions: parseConfigOptions(sessionResult),
          effort,
          model,
        })
        for (const update of configUpdates) {
          await client.sendRpc(
            'session/set_config_option',
            {
              configId: update.configId,
              sessionId: activeSessionId,
              value: update.value,
            },
            turnController.signal
          )
        }

        // Start capturing only after session/load history replay has completed.
        client.startCapturingChunks()

        const promptResult = await client.sendRpc(
          'session/prompt',
          {
            prompt: [
              {
                text: buildStructuredSchemaPrompt(prompt, outputSchema),
                type: 'text',
              },
            ],
            sessionId: activeSessionId,
          },
          turnController.signal
        )

        const collected = client.collectedText().trim()
        if (collected.length === 0) {
          throw new AiProviderError(
            'ai_output_invalid',
            'Antigravity (acprelay) completed without response text.'
          )
        }

        const output = extractStructuredJson(collected)
        return {
          output,
          threadId: activeSessionId,
          usage: extractUsage(promptResult),
        }
      } catch (error) {
        if (timedOut) {
          throw new AiProviderError(
            'ai_generation_failed',
            `Antigravity (acprelay) timed out after ${options.timeout}.`,
            diagnostic(error)
          )
        }
        throw normalizeAiError('acprelay', error, signal.aborted)
      } finally {
        if (timeoutTimer !== undefined) clearTimeout(timeoutTimer)
        signal.removeEventListener('abort', onExternalAbort)
        turnController.signal.removeEventListener('abort', onTurnAbort)
        client?.close('turn complete')
      }
    },
  }
}
