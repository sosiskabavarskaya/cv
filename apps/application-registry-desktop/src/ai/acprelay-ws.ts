import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import type { Duplex } from 'node:stream'
import tls from 'node:tls'

export const ACPRELAY_PROTOCOL_VERSION = 1
export const ACPRELAY_HEADER_SIZE = 20
export const ACPRELAY_MAX_CHANNEL_LEN = 255
export const ACPRELAY_MAX_PAYLOAD_SIZE = 32 * 1024 * 1024

export const ACPRELAY_CHANNELS = {
  ACP: 'acp',
  CTRL: 'ctrl',
  MCP_WORKSPACE: 'mcp_workspace',
} as const

export const AcpRelayFrameType = {
  ACK: 2,
  CLOSE: 4,
  DATA: 1,
  ERROR: 9,
  HELLO: 5,
  HELLO_ACK: 6,
  OPEN: 3,
  PING: 7,
  PONG: 8,
} as const

export type AcpRelayFrameTypeValue =
  (typeof AcpRelayFrameType)[keyof typeof AcpRelayFrameType]

export type AcpRelayTunnelFrame = {
  readonly ack: number
  readonly channel: string
  readonly payload: Uint8Array
  readonly seq: number
  readonly type: AcpRelayFrameTypeValue
  readonly version?: number
}

export type AcpRelayNetworkMode = 'tailscale' | 'direct'

export type AcpRelayTlsConfig = {
  readonly caFile?: string
  readonly certFile: string
  readonly keyFile: string
  readonly servername?: string
}

export type AcpRelaySocket = {
  readonly close: (reason?: string) => void
  readonly onClose: (listener: (error?: Error) => void) => void
  readonly onFrame: (listener: (frame: AcpRelayTunnelFrame) => void) => void
  readonly sendFrame: (frame: AcpRelayTunnelFrame) => Promise<void>
}

export type AcpRelayConnectOptions = {
  readonly handshakeTimeoutMs?: number
  readonly mode: AcpRelayNetworkMode
  readonly signal?: AbortSignal
  readonly tls?: AcpRelayTlsConfig
  readonly token?: string
  readonly url: string
}

export type AcpRelayHealthResult =
  | { readonly ok: true }
  | { readonly message: string; readonly ok: false; readonly status?: number }

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()
const wsGuid = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const maxHandshakeHeaderBytes = 64 * 1024

export const encodeTunnelFrame = (frame: AcpRelayTunnelFrame): Uint8Array => {
  const version = frame.version ?? ACPRELAY_PROTOCOL_VERSION
  const chBytes = textEncoder.encode(frame.channel)
  if (chBytes.byteLength > ACPRELAY_MAX_CHANNEL_LEN) {
    throw new Error(`Channel name too long: ${chBytes.byteLength}`)
  }
  if (frame.payload.byteLength > ACPRELAY_MAX_PAYLOAD_SIZE) {
    throw new Error(`Payload too large: ${frame.payload.byteLength}`)
  }

  const out = new Uint8Array(
    ACPRELAY_HEADER_SIZE + chBytes.byteLength + frame.payload.byteLength
  )
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength)
  out[0] = version & 0xff
  out[1] = frame.type & 0xff
  view.setUint16(2, chBytes.byteLength, false)
  view.setBigUint64(4, BigInt(frame.seq), false)
  view.setBigUint64(12, BigInt(frame.ack), false)
  out.set(chBytes, ACPRELAY_HEADER_SIZE)
  out.set(frame.payload, ACPRELAY_HEADER_SIZE + chBytes.byteLength)
  return out
}

export const decodeTunnelFrame = (raw: Uint8Array): AcpRelayTunnelFrame => {
  if (raw.byteLength < ACPRELAY_HEADER_SIZE) {
    throw new Error('Frame shorter than 20-byte header.')
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  const version = raw[0]
  if (version !== ACPRELAY_PROTOCOL_VERSION) {
    throw new Error(`Unsupported acprelay frame version: ${version}`)
  }
  const type = raw[1]
  if (
    type === undefined ||
    type < AcpRelayFrameType.DATA ||
    type > AcpRelayFrameType.ERROR
  ) {
    throw new Error(`Invalid acprelay frame type: ${type}`)
  }
  const chLen = view.getUint16(2, false)
  if (chLen > ACPRELAY_MAX_CHANNEL_LEN) {
    throw new Error(`Channel length ${chLen} exceeds limit.`)
  }
  if (raw.byteLength < ACPRELAY_HEADER_SIZE + chLen) {
    throw new Error('Frame truncated inside channel name.')
  }
  const payloadLen = raw.byteLength - (ACPRELAY_HEADER_SIZE + chLen)
  if (payloadLen > ACPRELAY_MAX_PAYLOAD_SIZE) {
    throw new Error(`Payload length ${payloadLen} exceeds limit.`)
  }
  const seqBig = view.getBigUint64(4, false)
  const ackBig = view.getBigUint64(12, false)
  if (
    seqBig > BigInt(Number.MAX_SAFE_INTEGER) ||
    ackBig > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw new Error('Sequence number exceeds safe integer range.')
  }
  const channel = textDecoder.decode(
    raw.subarray(ACPRELAY_HEADER_SIZE, ACPRELAY_HEADER_SIZE + chLen)
  )
  const payload = raw.slice(ACPRELAY_HEADER_SIZE + chLen)
  return {
    ack: Number(ackBig),
    channel,
    payload,
    seq: Number(seqBig),
    type: type as AcpRelayFrameTypeValue,
    version,
  }
}

export const encodeJsonPayload = (value: unknown): Uint8Array =>
  textEncoder.encode(JSON.stringify(value))

export const decodeJsonPayload = <Value = unknown>(
  payload: Uint8Array
): Value => JSON.parse(textDecoder.decode(payload)) as Value

const encodeClientWsFrame = (opcode: number, payload: Uint8Array): Buffer => {
  const len = payload.byteLength
  let headerLen = 2
  if (len >= 126 && len <= 0xffff) {
    headerLen += 2
  } else if (len > 0xffff) {
    headerLen += 8
  }

  const mask = randomBytes(4)
  const out = Buffer.allocUnsafe(headerLen + 4 + len)
  out[0] = 0x80 | (opcode & 0x0f)

  if (len < 126) {
    out[1] = 0x80 | len
  } else if (len <= 0xffff) {
    out[1] = 0x80 | 126
    out.writeUInt16BE(len, 2)
  } else {
    out[1] = 0x80 | 127
    out.writeBigUInt64BE(BigInt(len), 2)
  }

  mask.copy(out, headerLen)
  const dataOffset = headerLen + 4
  for (let index = 0; index < len; index += 1) {
    out[dataOffset + index] = (payload[index] ?? 0) ^ (mask[index & 3] ?? 0)
  }
  return out
}

const createDirectTlsAgent = (tlsConfig: AcpRelayTlsConfig): https.Agent =>
  new https.Agent({
    ca:
      tlsConfig.caFile === undefined
        ? undefined
        : readFileSync(tlsConfig.caFile),
    cert: readFileSync(tlsConfig.certFile),
    key: readFileSync(tlsConfig.keyFile),
    minVersion: 'TLSv1.3',
    rejectUnauthorized: true,
    servername: tlsConfig.servername,
  })

class RawWsTunnelSocket implements AcpRelaySocket {
  readonly #socket: Duplex
  readonly #frameListeners = new Set<(frame: AcpRelayTunnelFrame) => void>()
  readonly #closeListeners = new Set<(error?: Error) => void>()
  #buffer: Buffer = Buffer.alloc(0)
  #fragmentOpcode: number | null = null
  #fragments: Array<Buffer> = []
  #closed = false

  constructor(socket: Duplex, initialData: Buffer) {
    this.#socket = socket

    socket.on('data', (chunk: Buffer) => {
      this.#onData(chunk)
    })
    socket.on('error', (error: Error) => {
      this.#emitClose(error)
    })
    socket.on('close', () => {
      this.#emitClose()
    })
    socket.on('end', () => {
      this.#emitClose()
    })

    if (initialData.length > 0) {
      this.#onData(initialData)
    }
  }

  onFrame(listener: (frame: AcpRelayTunnelFrame) => void): void {
    this.#frameListeners.add(listener)
  }

  onClose(listener: (error?: Error) => void): void {
    this.#closeListeners.add(listener)
  }

  sendFrame(frame: AcpRelayTunnelFrame): Promise<void> {
    if (this.#closed || this.#socket.destroyed) {
      return Promise.reject(new Error('WebSocket tunnel is closed.'))
    }
    const raw = encodeTunnelFrame(frame)
    const wsFrame = encodeClientWsFrame(0x02, raw)
    return new Promise((resolve, reject) => {
      this.#socket.write(wsFrame, (error) => {
        if (error !== null && error !== undefined) {
          reject(error)
        } else {
          resolve()
        }
      })
    })
  }

  close(reason = 'closing'): void {
    if (this.#closed) return
    const reasonBytes = textEncoder.encode(reason.slice(0, 120))
    const payload = new Uint8Array(2 + reasonBytes.byteLength)
    payload[0] = (1000 >> 8) & 0xff
    payload[1] = 1000 & 0xff
    payload.set(reasonBytes, 2)
    try {
      if (!this.#socket.destroyed) {
        this.#socket.write(encodeClientWsFrame(0x08, payload))
        this.#socket.end()
      }
    } catch {
      // Ignore write errors during shutdown.
    }
    this.#emitClose()
  }

  #emitClose(error?: Error): void {
    if (this.#closed) return
    this.#closed = true
    for (const listener of this.#closeListeners) {
      listener(error)
    }
  }

  #onData(chunk: Buffer): void {
    if (this.#closed) return
    this.#buffer =
      this.#buffer.length === 0 ? chunk : Buffer.concat([this.#buffer, chunk])

    while (this.#buffer.length >= 2) {
      const first = this.#buffer[0] ?? 0
      const second = this.#buffer[1] ?? 0
      const fin = (first & 0x80) !== 0
      const opcode = first & 0x0f
      const masked = (second & 0x80) !== 0
      let payloadLen = second & 0x7f
      let offset = 2

      if (payloadLen === 126) {
        if (this.#buffer.length < offset + 2) return
        payloadLen = this.#buffer.readUInt16BE(offset)
        offset += 2
      } else if (payloadLen === 127) {
        if (this.#buffer.length < offset + 8) return
        const bigLen = this.#buffer.readBigUInt64BE(offset)
        if (bigLen > BigInt(ACPRELAY_MAX_PAYLOAD_SIZE + 1024)) {
          this.#fail(new Error('WebSocket frame exceeds maximum allowed size.'))
          return
        }
        payloadLen = Number(bigLen)
        offset += 8
      }

      const maskLen = masked ? 4 : 0
      if (this.#buffer.length < offset + maskLen + payloadLen) return

      let payload = this.#buffer.subarray(
        offset + maskLen,
        offset + maskLen + payloadLen
      )
      if (masked) {
        const mask = this.#buffer.subarray(offset, offset + 4)
        const unmasked = Buffer.allocUnsafe(payloadLen)
        for (let index = 0; index < payloadLen; index += 1) {
          unmasked[index] = (payload[index] ?? 0) ^ (mask[index & 3] ?? 0)
        }
        payload = unmasked
      } else {
        payload = Buffer.from(payload)
      }

      this.#buffer = this.#buffer.subarray(offset + maskLen + payloadLen)

      if (!this.#handleWsFrame(fin, opcode, payload)) {
        return
      }
    }
  }

  #handleWsFrame(fin: boolean, opcode: number, payload: Buffer): boolean {
    if (opcode === 0x08) {
      this.#emitClose()
      try {
        this.#socket.end()
      } catch {
        // Already closed.
      }
      return false
    }
    if (opcode === 0x09) {
      if (!this.#socket.destroyed) {
        this.#socket.write(encodeClientWsFrame(0x0a, payload))
      }
      return true
    }
    if (opcode === 0x0a) {
      return true
    }

    if (opcode === 0x00) {
      if (this.#fragmentOpcode === null) {
        this.#fail(new Error('Unexpected WebSocket continuation frame.'))
        return false
      }
      this.#fragments.push(payload)
      if (!fin) return true
      const fullPayload = Buffer.concat(this.#fragments)
      const fullOpcode = this.#fragmentOpcode
      this.#fragmentOpcode = null
      this.#fragments = []
      return this.#dispatchDataFrame(fullOpcode, fullPayload)
    }

    if (!fin) {
      this.#fragmentOpcode = opcode
      this.#fragments = [payload]
      return true
    }

    return this.#dispatchDataFrame(opcode, payload)
  }

  #dispatchDataFrame(opcode: number, payload: Buffer): boolean {
    if (opcode !== 0x02) {
      return true
    }
    try {
      const frame = decodeTunnelFrame(payload)
      for (const listener of this.#frameListeners) {
        listener(frame)
      }
      return true
    } catch (error) {
      this.#fail(error instanceof Error ? error : new Error(String(error)))
      return false
    }
  }

  #fail(error: Error): void {
    this.#emitClose(error)
    try {
      this.#socket.destroy(error)
    } catch {
      // Ignore destroy errors.
    }
  }
}

export const connectAcpRelaySocket = (
  options: AcpRelayConnectOptions
): Promise<AcpRelaySocket> =>
  new Promise((resolve, reject) => {
    let parsed: URL
    try {
      parsed = new URL(options.url)
    } catch {
      reject(new Error(`Invalid acprelay tunnel URL: "${options.url}".`))
      return
    }

    if (options.mode === 'direct') {
      if (parsed.protocol !== 'wss:') {
        reject(
          new Error(
            'acprelay direct mode requires wss:// (plaintext ws:// is forbidden).'
          )
        )
        return
      }
      if (options.tls === undefined) {
        reject(
          new Error('acprelay direct mode requires TLS client cert and key.')
        )
        return
      }
    } else if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
      reject(
        new Error(`Unsupported acprelay URL scheme: "${parsed.protocol}".`)
      )
      return
    }

    if (options.signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }

    const isTls = parsed.protocol === 'wss:'
    const port = Number(parsed.port || (isTls ? 443 : 80))
    const hostname = parsed.hostname.replace(/^\[|\]$/gu, '')

    let socket: net.Socket | tls.TLSSocket
    try {
      if (isTls) {
        const tlsOptions: tls.ConnectionOptions = {
          host: hostname,
          port,
          rejectUnauthorized: true,
          servername: options.tls?.servername ?? hostname,
        }
        if (options.mode === 'direct' && options.tls !== undefined) {
          tlsOptions.minVersion = 'TLSv1.3'
          tlsOptions.cert = readFileSync(options.tls.certFile)
          tlsOptions.key = readFileSync(options.tls.keyFile)
          if (options.tls.caFile !== undefined) {
            tlsOptions.ca = readFileSync(options.tls.caFile)
          }
        }
        socket = tls.connect(tlsOptions)
      } else {
        socket = net.connect({ host: hostname, port })
      }
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)))
      return
    }

    const key = randomBytes(16).toString('base64')
    const expectedAccept = createHash('sha1')
      .update(`${key}${wsGuid}`)
      .digest('base64')

    const hostHeader = parsed.port
      ? `${parsed.hostname}:${parsed.port}`
      : parsed.hostname
    const requestPath = `${parsed.pathname || '/'}${parsed.search}`
    const headerLines = [
      `GET ${requestPath} HTTP/1.1`,
      `Host: ${hostHeader}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${key}`,
      'Sec-WebSocket-Version: 13',
    ]
    if (options.token !== undefined && options.token.length > 0) {
      headerLines.push(`Authorization: Bearer ${options.token}`)
    }
    const handshakePayload = `${headerLines.join('\r\n')}\r\n\r\n`

    let settled = false
    let headerBuffer: Buffer = Buffer.alloc(0)
    const handshakeTimeoutMs = options.handshakeTimeoutMs ?? 15_000

    const cleanupHandshakeListeners = () => {
      clearTimeout(timeout)
      options.signal?.removeEventListener('abort', onAbort)
      socket.removeListener('connect', onConnect)
      socket.removeListener('secureConnect', onConnect)
      socket.removeListener('data', onHandshakeData)
      socket.removeListener('error', onHandshakeError)
      socket.removeListener('close', onHandshakeClose)
    }

    const fail = (error: Error) => {
      if (settled) return
      settled = true
      cleanupHandshakeListeners()
      socket.destroy()
      reject(error)
    }

    const timeout = setTimeout(() => {
      fail(
        new Error(
          `acprelay WebSocket handshake timed out after ${handshakeTimeoutMs}ms.`
        )
      )
    }, handshakeTimeoutMs)

    const onAbort = () => {
      if (settled) return
      settled = true
      cleanupHandshakeListeners()
      socket.destroy()
      reject(new DOMException('Aborted', 'AbortError'))
    }

    const onConnect = () => {
      if (settled) return
      socket.write(handshakePayload)
    }

    const onHandshakeError = (error: Error) => {
      fail(error)
    }

    const onHandshakeClose = () => {
      fail(new Error('acprelay connection closed during WebSocket handshake.'))
    }

    const onHandshakeData = (chunk: Buffer) => {
      if (settled) return
      headerBuffer =
        headerBuffer.length === 0 ? chunk : Buffer.concat([headerBuffer, chunk])

      const headerEnd = headerBuffer.indexOf('\r\n\r\n')
      if (headerEnd === -1) {
        if (headerBuffer.length > maxHandshakeHeaderBytes) {
          fail(new Error('acprelay handshake response headers too large.'))
        }
        return
      }

      const headerText = headerBuffer.subarray(0, headerEnd).toString('utf8')
      const remainder = headerBuffer.subarray(headerEnd + 4)
      const lines = headerText.split('\r\n')
      const statusLine = lines[0] ?? ''
      const statusMatch = /^HTTP\/1\.\d\s+(\d{3})(?:\s+(.*))?$/u.exec(
        statusLine
      )
      const statusCode = statusMatch ? Number(statusMatch[1]) : 0
      const statusReason = statusMatch?.[2]?.trim() ?? ''

      if (statusCode !== 101) {
        const bodySnippet = remainder.toString('utf8').trim().slice(0, 512)
        const suffix = bodySnippet.length > 0 ? `: ${bodySnippet}` : ''
        fail(
          new Error(
            `acprelay handshake rejected with HTTP ${statusCode} ${statusReason}${suffix}`.trim()
          )
        )
        return
      }

      const headers = new Map<string, string>()
      for (let index = 1; index < lines.length; index += 1) {
        const line = lines[index] ?? ''
        const sep = line.indexOf(':')
        if (sep <= 0) continue
        headers.set(
          line.slice(0, sep).trim().toLowerCase(),
          line.slice(sep + 1).trim()
        )
      }

      if (headers.get('sec-websocket-accept') !== expectedAccept) {
        fail(new Error('Invalid Sec-WebSocket-Accept header from acprelay.'))
        return
      }

      settled = true
      cleanupHandshakeListeners()
      resolve(new RawWsTunnelSocket(socket, remainder))
    }

    options.signal?.addEventListener('abort', onAbort, { once: true })
    socket.on(isTls ? 'secureConnect' : 'connect', onConnect)
    socket.on('data', onHandshakeData)
    socket.on('error', onHandshakeError)
    socket.on('close', onHandshakeClose)
  })

export const acpRelayHealthUrl = (tunnelUrl: string): string => {
  const parsed = new URL(tunnelUrl)
  parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:'
  parsed.pathname = '/healthz'
  parsed.search = ''
  parsed.hash = ''
  return parsed.toString()
}

export const probeAcpRelayHealth = (options: {
  readonly mode: AcpRelayNetworkMode
  readonly timeoutMs?: number
  readonly tls?: AcpRelayTlsConfig
  readonly token?: string
  readonly url: string
}): Promise<AcpRelayHealthResult> =>
  new Promise((resolve) => {
    let healthUrl: URL
    try {
      healthUrl = new URL(acpRelayHealthUrl(options.url))
    } catch {
      resolve({
        message: `Invalid acprelay URL "${options.url}".`,
        ok: false,
      })
      return
    }

    const isTls = healthUrl.protocol === 'https:'
    let directAgent: https.Agent | undefined
    try {
      if (options.mode === 'direct' && options.tls !== undefined) {
        directAgent = createDirectTlsAgent(options.tls)
      }
    } catch (error) {
      resolve({
        message: error instanceof Error ? error.message : String(error),
        ok: false,
      })
      return
    }

    const destroyAgent = () => {
      if (directAgent !== undefined) {
        directAgent.destroy()
        directAgent = undefined
      }
    }

    const headers: Record<string, string> = {}
    if (options.token !== undefined && options.token.length > 0) {
      headers.Authorization = `Bearer ${options.token}`
    }

    const req = (isTls ? https : http).request(
      {
        agent: directAgent,
        headers,
        hostname: healthUrl.hostname,
        method: 'GET',
        path: healthUrl.pathname,
        port: healthUrl.port || (isTls ? 443 : 80),
        timeout: options.timeoutMs ?? 5_000,
      },
      (res) => {
        const chunks: Array<Buffer> = []
        res.on('data', (chunk: Buffer) => {
          if (chunks.length < 16) chunks.push(chunk)
        })
        res.on('end', () => {
          destroyAgent()
          const status = res.statusCode ?? 0
          if (status >= 200 && status < 300) {
            resolve({ ok: true })
            return
          }
          const body = Buffer.concat(chunks)
            .toString('utf8')
            .trim()
            .slice(0, 256)
          resolve({
            message:
              body.length > 0
                ? `acprelay health check returned HTTP ${status}: ${body}`
                : `acprelay health check returned HTTP ${status}.`,
            ok: false,
            status,
          })
        })
      }
    )

    req.on('timeout', () => {
      req.destroy(new Error('acprelay health check timed out.'))
    })
    req.on('error', (error) => {
      destroyAgent()
      resolve({
        message: `Could not reach acprelay at ${healthUrl.origin}: ${error.message}`,
        ok: false,
      })
    })
    req.end()
  })
