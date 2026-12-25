import { describe, expect, test } from 'bun:test'

import {
  antigravityExecutableCandidates,
  formatAiRuntimeSummary,
  resolveAiConfig,
  resolveAntigravityExecutableOverride,
  resolveCodexExecutable,
} from './config'

describe('AI runtime environment configuration', () => {
  test('defaults to Codex when CV_AI_PROVIDER is unset', () => {
    const result = resolveAiConfig({ environment: {} })

    expect(result).toEqual({
      config: {
        effort: null,
        executable: undefined,
        model: null,
        provider: 'codex',
      },
      ok: true,
    })
  })

  test('resolves Codex model, effort, and executable overrides', () => {
    const result = resolveAiConfig({
      environment: {
        CV_AI_EFFORT: 'HIGH',
        CV_AI_MODEL: 'gpt-5.4',
        CV_AI_PROVIDER: 'codex',
        CV_CODEX_EXECUTABLE: '/opt/codex/bin/codex',
      },
      packagedCodexExecutable: '/packaged/codex',
    })

    expect(result).toEqual({
      config: {
        effort: 'high',
        executable: '/opt/codex/bin/codex',
        model: 'gpt-5.4',
        provider: 'codex',
      },
      ok: true,
    })
  })

  test('resolves Antigravity provider, model, effort, timeout, and executable', () => {
    const result = resolveAiConfig({
      environment: {
        CV_AGY_EXECUTABLE: '/home/user/.gemini/bin/agy',
        CV_AI_EFFORT: 'max',
        CV_AI_MODEL: 'gemini-3-pro',
        CV_AI_PROVIDER: 'Antigravity',
        CV_AI_TIMEOUT: '10m',
      },
    })

    expect(result).toEqual({
      config: {
        effort: 'max',
        executable: '/home/user/.gemini/bin/agy',
        model: 'gemini-3-pro',
        provider: 'antigravity',
        timeout: '10m',
      },
      ok: true,
    })
  })

  test('prefers CV_AI_EXECUTABLE over provider-specific executable variables', () => {
    expect(
      resolveCodexExecutable({
        environment: {
          CV_AI_EXECUTABLE: '/override/ai',
          CV_CODEX_EXECUTABLE: '/override/codex',
        },
      })
    ).toBe('/override/ai')

    expect(
      resolveAntigravityExecutableOverride({
        environment: {
          CV_AGY_EXECUTABLE: '/override/agy',
          CV_AI_EXECUTABLE: '/override/ai',
        },
      })
    ).toBe('/override/ai')
  })

  test('rejects unknown providers, invalid efforts, and invalid timeouts', () => {
    expect(
      resolveAiConfig({ environment: { CV_AI_PROVIDER: 'claude' } })
    ).toMatchObject({
      ok: false,
      provider: 'codex',
    })

    expect(
      resolveAiConfig({
        environment: { CV_AI_EFFORT: 'max', CV_AI_PROVIDER: 'codex' },
      })
    ).toMatchObject({
      ok: false,
      provider: 'codex',
    })

    expect(
      resolveAiConfig({
        environment: { CV_AI_EFFORT: 'minimal', CV_AI_PROVIDER: 'antigravity' },
      })
    ).toMatchObject({
      ok: false,
      provider: 'antigravity',
    })

    expect(
      resolveAiConfig({
        environment: {
          CV_AI_PROVIDER: 'antigravity',
          CV_AI_TIMEOUT: 'forever',
        },
      })
    ).toMatchObject({
      ok: false,
      provider: 'antigravity',
    })
  })

  test('includes ~/.gemini/bin/agy in default Antigravity executable candidates', () => {
    const candidates = antigravityExecutableCandidates({
      environment: {
        HOME: '/home/tester',
        PATH: '/usr/bin:/bin',
      },
      platform: 'linux',
    })

    expect(candidates).toContain('/home/tester/.gemini/bin/agy')
    expect(candidates).toContain('/usr/bin/agy')
  })

  test('resolves acprelay provider from env and normalizes https URL to wss /v1/tunnel', () => {
    const result = resolveAiConfig({
      environment: {
        CV_ACPRELAY_AGENT_PROFILE: 'antigravity',
        CV_ACPRELAY_TOKEN: 'tok-123',
        CV_ACPRELAY_URL: 'https://relay.tailnet.ts.net',
        CV_AI_EFFORT: 'high',
        CV_AI_MODEL: 'gemini-3-pro',
        CV_AI_PROVIDER: 'acprelay',
        CV_AI_TIMEOUT: '5m',
      },
      readAcpRelaySettingsFile: () => null,
    })

    expect(result).toEqual({
      config: {
        agentProfile: 'antigravity',
        effort: 'high',
        mode: 'tailscale',
        model: 'gemini-3-pro',
        provider: 'acprelay',
        timeout: '5m',
        tls: undefined,
        token: 'tok-123',
        url: 'wss://relay.tailnet.ts.net/v1/tunnel',
      },
      ok: true,
    })
  })

  test('falls back to ~/.paseo/plugin-settings/acprelay/acprelay.json when env vars are omitted', () => {
    const result = resolveAiConfig({
      environment: {
        CV_AI_PROVIDER: 'acprelay',
        HOME: '/home/tester',
      },
      readAcpRelaySettingsFile: (path) =>
        path.endsWith('acprelay.json')
          ? JSON.stringify({
              agentProfile: 'antigravity',
              mode: 'tailscale',
              token: 'paired-token',
              url: 'wss://paired.ts.net/v1/tunnel',
            })
          : null,
    })

    expect(result).toEqual({
      config: {
        agentProfile: 'antigravity',
        effort: null,
        mode: 'tailscale',
        model: null,
        provider: 'acprelay',
        timeout: null,
        tls: undefined,
        token: 'paired-token',
        url: 'wss://paired.ts.net/v1/tunnel',
      },
      ok: true,
    })
  })

  test('validates acprelay missing URL and direct mTLS requirements', () => {
    expect(
      resolveAiConfig({
        environment: { CV_AI_PROVIDER: 'acprelay' },
        readAcpRelaySettingsFile: () => null,
      })
    ).toMatchObject({ ok: false, provider: 'acprelay' })

    expect(
      resolveAiConfig({
        environment: {
          CV_ACPRELAY_MODE: 'direct',
          CV_ACPRELAY_URL: 'http://relay.example.com',
          CV_AI_PROVIDER: 'acprelay',
        },
        readAcpRelaySettingsFile: () => null,
      })
    ).toMatchObject({ ok: false, provider: 'acprelay' })

    expect(
      resolveAiConfig({
        environment: {
          CV_ACPRELAY_MODE: 'direct',
          CV_ACPRELAY_URL: 'https://relay.example.com',
          CV_AI_PROVIDER: 'acprelay',
        },
        readAcpRelaySettingsFile: () => null,
      })
    ).toMatchObject({ ok: false, provider: 'acprelay' })
  })

  test('formats concise runtime summaries with optional model and effort', () => {
    expect(
      formatAiRuntimeSummary({ effort: null, model: null, provider: 'codex' })
    ).toBe('Codex')
    expect(
      formatAiRuntimeSummary({
        effort: 'high',
        model: 'gemini-3-pro',
        provider: 'antigravity',
      })
    ).toBe('Antigravity (model gemini-3-pro, effort high)')
  })
})
