import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import net, { type AddressInfo } from 'node:net'

import { makeAcpRelayAdapter } from './acprelay'
import {
  ACPRELAY_CHANNELS,
  ACPRELAY_PROTOCOL_VERSION,
  AcpRelayFrameType,
  type AcpRelayTunnelFrame,
  decodeJsonPayload,
  decodeTunnelFrame,
  encodeJsonPayload,
  encodeTunnelFrame,
  probeAcpRelayHealth,
} from './acprelay-ws'
import { AiSessionRunner } from './shared'

const wsGuid = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

const encodeServerWsFrame = (opcode: number, payload: Uint8Array): Buffer => {
  const len = payload.byteLength
  let headerLen = 2
  if (len >= 126 && len <= 0xffff) headerLen += 2
  else if (len > 0xffff) headerLen += 8

  const out = Buffer.allocUnsafe(headerLen + len)
  out[0] = 0x80 | (opcode & 0x0f)
  if (len < 126) {
    out[1] = len
  } else if (len <= 0xffff) {
    out[1] = 126
    out.writeUInt16BE(len, 2)
  } else {
    out[1] = 127
    out.writeBigUInt64BE(BigInt(len), 2)
  }
  Buffer.from(payload).copy(out, headerLen)
  return out
}

type MockConnection = {
  readonly close: () => void
  readonly sendFrame: (frame: AcpRelayTunnelFrame) => void
}

type MockRequestInfo = {
  readonly headers: Record<string, string>
  readonly path: string
}

type MockServerHandlers = {
  readonly onConnection?: (
    conn: MockConnection,
    request: MockRequestInfo
  ) => void
  readonly onFrame?: (conn: MockConnection, frame: AcpRelayTunnelFrame) => void
  readonly rejectUpgradeStatus?: number
}

const activeServers: Array<net.Server> = []

afterEach(async () => {
  while (activeServers.length > 0) {
    const server = activeServers.pop()
    if (server !== undefined) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
})

const startMockAcpRelayServer = async (
  handlers: MockServerHandlers
): Promise<{ readonly baseUrl: string; readonly wsUrl: string }> => {
  const openSockets = new Set<net.Socket>()
  const server = net.createServer((socket) => {
    openSockets.add(socket)
    socket.on('close', () => openSockets.delete(socket))

    let upgraded = false
    let buffer: Buffer = Buffer.alloc(0)

    const conn: MockConnection = {
      close: () => {
        try {
          socket.end()
        } catch {
          // Ignore close errors.
        }
      },
      sendFrame: (frame) => {
        if (!socket.destroyed) {
          socket.write(encodeServerWsFrame(0x02, encodeTunnelFrame(frame)))
        }
      },
    }

    const processWsBuffer = () => {
      while (buffer.length >= 2) {
        const second = buffer[1] ?? 0
        const opcode = (buffer[0] ?? 0) & 0x0f
        const masked = (second & 0x80) !== 0
        let payloadLen = second & 0x7f
        let offset = 2
        if (payloadLen === 126) {
          if (buffer.length < offset + 2) return
          payloadLen = buffer.readUInt16BE(offset)
          offset += 2
        } else if (payloadLen === 127) {
          if (buffer.length < offset + 8) return
          payloadLen = Number(buffer.readBigUInt64BE(offset))
          offset += 8
        }
        const maskLen = masked ? 4 : 0
        if (buffer.length < offset + maskLen + payloadLen) return

        const rawPayload = buffer.subarray(
          offset + maskLen,
          offset + maskLen + payloadLen
        )
        const payload = Buffer.allocUnsafe(payloadLen)
        if (masked) {
          const mask = buffer.subarray(offset, offset + 4)
          for (let index = 0; index < payloadLen; index += 1) {
            payload[index] = (rawPayload[index] ?? 0) ^ (mask[index & 3] ?? 0)
          }
        } else {
          rawPayload.copy(payload)
        }
        buffer = buffer.subarray(offset + maskLen + payloadLen)

        if (opcode === 0x08) {
          socket.end()
          return
        }
        if (opcode === 0x02) {
          const frame = decodeTunnelFrame(payload)
          handlers.onFrame?.(conn, frame)
        }
      }
    }

    socket.on('data', (chunk: Buffer) => {
      buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk])
      if (upgraded) {
        processWsBuffer()
        return
      }
      const headerEnd = buffer.indexOf('\r\n\r\n')
      if (headerEnd === -1) return

      const headerText = buffer.subarray(0, headerEnd).toString('utf8')
      buffer = buffer.subarray(headerEnd + 4)
      const lines = headerText.split('\r\n')
      const reqPath = (lines[0] ?? '').split(' ')[1] ?? '/'
      const headers: Record<string, string> = {}
      for (let index = 1; index < lines.length; index += 1) {
        const line = lines[index] ?? ''
        const sep = line.indexOf(':')
        if (sep > 0) {
          headers[line.slice(0, sep).trim().toLowerCase()] = line
            .slice(sep + 1)
            .trim()
        }
      }

      if (reqPath === '/healthz') {
        if (handlers.rejectUpgradeStatus !== undefined) {
          socket.end(
            `HTTP/1.1 ${handlers.rejectUpgradeStatus} Unauthorized\r\nContent-Length: 12\r\nConnection: close\r\n\r\nunauthorized`
          )
          return
        }
        const body = JSON.stringify({ ok: true })
        socket.end(
          `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`
        )
        return
      }

      if (handlers.rejectUpgradeStatus !== undefined) {
        socket.end(
          `HTTP/1.1 ${handlers.rejectUpgradeStatus} Unauthorized\r\nContent-Length: 12\r\nConnection: close\r\n\r\nunauthorized`
        )
        return
      }

      const key = headers['sec-websocket-key']
      if (key === undefined) {
        socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
        return
      }
      const accept = createHash('sha1')
        .update(`${key}${wsGuid}`)
        .digest('base64')
      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Accept: ${accept}`,
          '\r\n',
        ].join('\r\n')
      )
      upgraded = true
      handlers.onConnection?.(conn, { headers, path: reqPath })
      processWsBuffer()
    })
  })

  const origClose = server.close.bind(server)
  server.close = ((cb?: (err?: Error) => void) => {
    for (const sock of openSockets) {
      sock.destroy()
    }
    return origClose(cb)
  }) as typeof server.close

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve())
  })
  activeServers.push(server)
  const address = server.address() as AddressInfo
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    wsUrl: `ws://127.0.0.1:${address.port}/v1/tunnel`,
  }
}

describe('acprelay AI provider adapter', () => {
  test('runs structured generation over acprelay WS tunnel with model, effort, MCP stub, and turnUsage', async () => {
    let authHeader: string | undefined
    let helloPayload: Record<string, unknown> | undefined
    const rpcCalls: Array<{
      readonly method: string
      readonly params: Record<string, unknown>
    }> = []
    let mcpToolsReply: Record<string, unknown> | undefined
    let permissionOutcome: Record<string, unknown> | undefined
    let pendingPromptId: unknown
    let serverSeq = 0
    const nextSeq = () => {
      serverSeq += 1
      return serverSeq
    }

    const { wsUrl } = await startMockAcpRelayServer({
      onConnection: (_conn, req) => {
        authHeader = req.headers.authorization
      },
      onFrame: (conn, frame) => {
        if (frame.type === AcpRelayFrameType.HELLO) {
          helloPayload = decodeJsonPayload<Record<string, unknown>>(
            frame.payload
          )
          conn.sendFrame({
            ack: 0,
            channel: ACPRELAY_CHANNELS.CTRL,
            payload: encodeJsonPayload({
              agentProfile: 'antigravity',
              lastReceivedSeq: 0,
              resumed: false,
              sessionId: helloPayload.sessionId,
            }),
            seq: 0,
            type: AcpRelayFrameType.HELLO_ACK,
            version: ACPRELAY_PROTOCOL_VERSION,
          })
          return
        }

        if (
          frame.type === AcpRelayFrameType.DATA &&
          frame.channel === ACPRELAY_CHANNELS.MCP_WORKSPACE
        ) {
          mcpToolsReply = decodeJsonPayload<Record<string, unknown>>(
            frame.payload
          )
          return
        }

        if (
          frame.type !== AcpRelayFrameType.DATA ||
          frame.channel !== ACPRELAY_CHANNELS.ACP
        ) {
          return
        }

        const msg = decodeJsonPayload<Record<string, unknown>>(frame.payload)
        const sendAcpEarly = (body: unknown) => {
          conn.sendFrame({
            ack: frame.seq,
            channel: ACPRELAY_CHANNELS.ACP,
            payload: encodeJsonPayload(body),
            seq: nextSeq(),
            type: AcpRelayFrameType.DATA,
            version: ACPRELAY_PROTOCOL_VERSION,
          })
        }

        if (msg.result !== undefined && msg.id === 'perm-1') {
          permissionOutcome = msg.result as Record<string, unknown>
          // Stream response in two chunks after permission denial arrives.
          sendAcpEarly({
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId: 'acp-sess-1',
              update: {
                content: { text: '{"summary":', type: 'text' },
                sessionUpdate: 'agent_message_chunk',
              },
            },
          })
          sendAcpEarly({
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId: 'acp-sess-1',
              update: {
                content: { text: '"Remote ACP CV"}', type: 'text' },
                sessionUpdate: 'agent_message_chunk',
              },
            },
          })
          sendAcpEarly({
            id: pendingPromptId,
            jsonrpc: '2.0',
            result: {
              _meta: {
                antigravity: {
                  turnUsage: {
                    inputTokens: 120,
                    outputTokens: 45,
                    totalTokens: 165,
                  },
                },
              },
              stopReason: 'end_turn',
            },
          })
          return
        }

        const method = String(msg.method ?? '')
        const params = (msg.params ?? {}) as Record<string, unknown>
        rpcCalls.push({ method, params })

        const sendAcp = (body: unknown) => {
          conn.sendFrame({
            ack: frame.seq,
            channel: ACPRELAY_CHANNELS.ACP,
            payload: encodeJsonPayload(body),
            seq: nextSeq(),
            type: AcpRelayFrameType.DATA,
            version: ACPRELAY_PROTOCOL_VERSION,
          })
        }

        if (method === 'initialize') {
          // Exercise PING/PONG and mcp_workspace stub mid-session.
          conn.sendFrame({
            ack: frame.seq,
            channel: ACPRELAY_CHANNELS.CTRL,
            payload: new Uint8Array([1, 2, 3]),
            seq: 0,
            type: AcpRelayFrameType.PING,
            version: ACPRELAY_PROTOCOL_VERSION,
          })
          conn.sendFrame({
            ack: frame.seq,
            channel: ACPRELAY_CHANNELS.MCP_WORKSPACE,
            payload: encodeJsonPayload({
              body: {
                id: 99,
                jsonrpc: '2.0',
                method: 'tools/list',
                params: {},
              },
              kind: 'req',
              rid: 'rid-tools-list',
            }),
            seq: nextSeq(),
            type: AcpRelayFrameType.DATA,
            version: ACPRELAY_PROTOCOL_VERSION,
          })
          sendAcp({
            id: msg.id,
            jsonrpc: '2.0',
            result: { protocolVersion: 1 },
          })
          return
        }

        if (method === 'session/new') {
          sendAcp({
            id: msg.id,
            jsonrpc: '2.0',
            result: {
              configOptions: [
                {
                  category: 'model',
                  currentValue: 'default-model',
                  id: 'model',
                  options: [
                    { name: 'Gemini Pro', value: 'gemini-3-pro' },
                    { name: 'Default', value: 'default-model' },
                  ],
                },
                {
                  category: 'thought_level',
                  currentValue: 'medium',
                  id: 'thought_level',
                  options: [
                    { name: 'Medium', value: 'medium' },
                    { name: 'High', value: 'high' },
                  ],
                },
              ],
              sessionId: 'acp-sess-1',
            },
          })
          return
        }

        if (method === 'session/set_config_option') {
          sendAcp({ id: msg.id, jsonrpc: '2.0', result: { ok: true } })
          return
        }

        if (method === 'session/prompt') {
          pendingPromptId = msg.id
          // Agent attempts a tool permission request; client must deny it before turn completes.
          sendAcp({
            id: 'perm-1',
            jsonrpc: '2.0',
            method: 'session/request_permission',
            params: {
              sessionId: 'acp-sess-1',
              toolCall: { title: 'run_command' },
            },
          })
        }
      },
    })

    const runner = new AiSessionRunner(
      makeAcpRelayAdapter({
        agentProfile: 'antigravity',
        effort: 'high',
        mode: 'tailscale',
        model: 'gemini-3-pro',
        token: 'secret-relay-token',
        url: wsUrl,
      })
    )

    const result = await runner.generate(
      {
        instructions: 'Generate a concise CV summary.',
        operationId: 'gen-acprelay-1',
        outputSchema: {
          additionalProperties: false,
          properties: { summary: { type: 'string' } },
          required: ['summary'],
          type: 'object',
        },
        prompt: 'Write the summary.',
      },
      '/tmp/cv-work'
    )

    expect(authHeader).toBe('Bearer secret-relay-token')
    expect(helloPayload).toMatchObject({
      agentProfile: 'antigravity',
      clientCwd: '/tmp/cv-work',
      mcpChannels: [],
    })
    expect(mcpToolsReply).toMatchObject({
      body: { id: 99, jsonrpc: '2.0', result: { tools: [] } },
      kind: 'resp',
      rid: 'rid-tools-list',
      status: 200,
    })
    expect(permissionOutcome).toEqual({ outcome: { outcome: 'cancelled' } })
    expect(rpcCalls.map((call) => call.method)).toEqual([
      'initialize',
      'session/new',
      'session/set_config_option',
      'session/set_config_option',
      'session/prompt',
    ])
    expect(rpcCalls[2]?.params).toEqual({
      configId: 'model',
      sessionId: 'acp-sess-1',
      value: 'gemini-3-pro',
    })
    expect(rpcCalls[3]?.params).toEqual({
      configId: 'thought_level',
      sessionId: 'acp-sess-1',
      value: 'high',
    })
    expect(result).toEqual({
      executor: 'acprelay-remote',
      output: { summary: 'Remote ACP CV' },
      usage: { inputTokens: 120, outputTokens: 45, totalTokens: 165 },
    })
  })

  test('resumes assistant conversations via session/load and ignores replayed history chunks', async () => {
    const methods: Array<string> = []
    let serverSeq = 0
    const nextSeq = () => {
      serverSeq += 1
      return serverSeq
    }

    const { wsUrl } = await startMockAcpRelayServer({
      onFrame: (conn, frame) => {
        if (frame.type === AcpRelayFrameType.HELLO) {
          const hello = decodeJsonPayload<{ readonly sessionId: string }>(
            frame.payload
          )
          conn.sendFrame({
            ack: 0,
            channel: ACPRELAY_CHANNELS.CTRL,
            payload: encodeJsonPayload({
              agentProfile: 'antigravity',
              lastReceivedSeq: 0,
              resumed: false,
              sessionId: hello.sessionId,
            }),
            seq: 0,
            type: AcpRelayFrameType.HELLO_ACK,
            version: ACPRELAY_PROTOCOL_VERSION,
          })
          return
        }
        if (
          frame.type !== AcpRelayFrameType.DATA ||
          frame.channel !== ACPRELAY_CHANNELS.ACP
        ) {
          return
        }
        const msg = decodeJsonPayload<Record<string, unknown>>(frame.payload)
        const method = String(msg.method ?? '')
        methods.push(method)

        const sendAcp = (body: unknown) => {
          conn.sendFrame({
            ack: frame.seq,
            channel: ACPRELAY_CHANNELS.ACP,
            payload: encodeJsonPayload(body),
            seq: nextSeq(),
            type: AcpRelayFrameType.DATA,
            version: ACPRELAY_PROTOCOL_VERSION,
          })
        }

        if (method === 'initialize') {
          sendAcp({
            id: msg.id,
            jsonrpc: '2.0',
            result: { protocolVersion: 1 },
          })
        } else if (method === 'session/load') {
          // History replay before session/load resolves must NOT pollute turn output!
          sendAcp({
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId: 'acp-thread-42',
              update: {
                content: {
                  text: 'OLD HISTORY THAT MUST BE IGNORED',
                  type: 'text',
                },
                sessionUpdate: 'agent_message_chunk',
              },
            },
          })
          sendAcp({
            id: msg.id,
            jsonrpc: '2.0',
            result: { sessionId: 'acp-thread-42' },
          })
        } else if (method === 'session/prompt') {
          sendAcp({
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId: 'acp-thread-42',
              update: {
                content: {
                  text: JSON.stringify({
                    patches: [
                      {
                        op: 'replace',
                        path: ['summary'],
                        valueJson: JSON.stringify('Updated summary'),
                      },
                    ],
                    reply: 'Updated the summary.',
                  }),
                  type: 'text',
                },
                sessionUpdate: 'agent_message_chunk',
              },
            },
          })
          sendAcp({
            id: msg.id,
            jsonrpc: '2.0',
            result: { stopReason: 'end_turn' },
          })
        }
      },
    })

    const runner = new AiSessionRunner(makeAcpRelayAdapter({ url: wsUrl }))

    const result = await runner.assist(
      {
        checkpointId: 'cp-2',
        document: { summary: 'Original summary' },
        operationId: 'assist-resume-1',
        prompt: 'Tighten the summary.',
        threadId: 'acp-thread-42',
      },
      '/tmp/assistant-ws'
    )

    expect(methods).toEqual(['initialize', 'session/load', 'session/prompt'])
    expect(result.threadId).toBe('acp-thread-42')
    expect(result.response).toEqual({
      patches: [{ op: 'replace', path: ['summary'], value: 'Updated summary' }],
      reply: 'Updated the summary.',
    })
  })

  test('maps HTTP 401 handshake rejection to ai_not_authenticated and probes /healthz', async () => {
    const { wsUrl } = await startMockAcpRelayServer({
      rejectUpgradeStatus: 401,
    })

    const health = await probeAcpRelayHealth({
      mode: 'tailscale',
      token: 'bad-token',
      url: wsUrl,
    })
    expect(health.ok).toBe(false)
    if (!health.ok) {
      expect(health.status).toBe(401)
    }

    const runner = new AiSessionRunner(
      makeAcpRelayAdapter({ token: 'bad-token', url: wsUrl })
    )

    await expect(
      runner.generate({
        operationId: 'auth-fail-1',
        outputSchema: { type: 'object' },
        prompt: 'Hello',
      })
    ).rejects.toMatchObject({
      code: 'ai_not_authenticated',
    })
  })

  test('sends session/cancel and rejects with ai_cancelled when cancelled mid-prompt', async () => {
    let sawCancel = false
    let serverSeq = 0
    const nextSeq = () => {
      serverSeq += 1
      return serverSeq
    }

    const { wsUrl } = await startMockAcpRelayServer({
      onFrame: (conn, frame) => {
        if (frame.type === AcpRelayFrameType.HELLO) {
          const hello = decodeJsonPayload<{ readonly sessionId: string }>(
            frame.payload
          )
          conn.sendFrame({
            ack: 0,
            channel: ACPRELAY_CHANNELS.CTRL,
            payload: encodeJsonPayload({
              agentProfile: 'antigravity',
              lastReceivedSeq: 0,
              resumed: false,
              sessionId: hello.sessionId,
            }),
            seq: 0,
            type: AcpRelayFrameType.HELLO_ACK,
            version: ACPRELAY_PROTOCOL_VERSION,
          })
          return
        }
        if (
          frame.type !== AcpRelayFrameType.DATA ||
          frame.channel !== ACPRELAY_CHANNELS.ACP
        ) {
          return
        }
        const msg = decodeJsonPayload<Record<string, unknown>>(frame.payload)
        const sendAcp = (body: unknown) => {
          conn.sendFrame({
            ack: frame.seq,
            channel: ACPRELAY_CHANNELS.ACP,
            payload: encodeJsonPayload(body),
            seq: nextSeq(),
            type: AcpRelayFrameType.DATA,
            version: ACPRELAY_PROTOCOL_VERSION,
          })
        }
        if (msg.method === 'initialize') {
          sendAcp({
            id: msg.id,
            jsonrpc: '2.0',
            result: { protocolVersion: 1 },
          })
        } else if (msg.method === 'session/new') {
          sendAcp({
            id: msg.id,
            jsonrpc: '2.0',
            result: { sessionId: 'acp-cancel-1' },
          })
        } else if (msg.method === 'session/cancel') {
          sawCancel = true
        }
      },
    })

    const runner = new AiSessionRunner(makeAcpRelayAdapter({ url: wsUrl }))
    const promise = runner.generate({
      operationId: 'cancel-acprelay-1',
      outputSchema: { type: 'object' },
      prompt: 'Take a while',
    })

    setTimeout(() => runner.cancel('cancel-acprelay-1'), 40)

    await expect(promise).rejects.toMatchObject({ code: 'ai_cancelled' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(sawCancel).toBe(true)
  })
})
