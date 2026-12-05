import type { DesktopTokenUsage } from '@cv/application-registry-desktop-contract'
import {
  Codex,
  type CodexOptions,
  type ModelReasoningEffort,
  type ThreadOptions,
  type TurnOptions,
  type Usage,
} from '@openai/codex-sdk'

import { resolveCodexExecutable } from './config'
import {
  type AiProviderAdapter,
  type AiTurnInput,
  type AiTurnOutput,
  jsonOutput,
  providerEnvironment,
} from './shared'

type CodexTurn = {
  readonly finalResponse: string
  readonly usage: Usage | null
}

type CodexThread = {
  readonly id: string | null
  readonly run: (input: string, options?: TurnOptions) => Promise<CodexTurn>
}

type CodexClient = {
  readonly resumeThread: (id: string, options?: ThreadOptions) => CodexThread
  readonly startThread: (options?: ThreadOptions) => CodexThread
}

export type CodexFactory = (options?: CodexOptions) => CodexClient

export type CodexAdapterOptions = {
  readonly codexFactory?: CodexFactory
  readonly effort?: ModelReasoningEffort | null
  readonly environment?: NodeJS.ProcessEnv
  readonly executable?: string
  readonly model?: string | null
}

export const codexEnvironment = (
  environment: NodeJS.ProcessEnv
): Record<string, string> => providerEnvironment(environment)

const tokenUsage = (usage: Usage | null): DesktopTokenUsage => ({
  inputTokens: usage?.input_tokens ?? null,
  outputTokens: usage?.output_tokens ?? null,
  totalTokens: usage === null ? null : usage.input_tokens + usage.output_tokens,
})

const restrictedThreadOptions = ({
  effort,
  model,
  workingDirectory,
}: {
  readonly effort: ModelReasoningEffort | null
  readonly model: string | null
  readonly workingDirectory: string | undefined
}): ThreadOptions => ({
  approvalPolicy: 'never',
  ...(model === null ? {} : { model }),
  ...(effort === null ? {} : { modelReasoningEffort: effort }),
  networkAccessEnabled: false,
  sandboxMode: 'read-only',
  skipGitRepoCheck: true,
  webSearchMode: 'disabled',
  workingDirectory,
})

const defaultCodexFactory: CodexFactory = (options) => {
  const codex = new Codex(options)
  return {
    resumeThread: (id, threadOptions) => codex.resumeThread(id, threadOptions),
    startThread: (threadOptions) => codex.startThread(threadOptions),
  }
}

export const makeCodexAdapter = (
  options: CodexAdapterOptions = {}
): AiProviderAdapter => {
  const environment = options.environment ?? process.env
  const factory = options.codexFactory ?? defaultCodexFactory
  const executable =
    options.executable ?? resolveCodexExecutable({ environment })
  const model = options.model ?? null
  const effort = options.effort ?? null
  const codex = factory({
    codexPathOverride: executable,
    env: codexEnvironment(environment),
  })

  return {
    effort,
    executable: executable ?? null,
    executor: 'codex-local',
    model,
    provider: 'codex',
    runTurn: async ({
      outputSchema,
      prompt,
      signal,
      threadId,
      workingDirectory,
    }: AiTurnInput): Promise<AiTurnOutput> => {
      const threadOptions = restrictedThreadOptions({
        effort,
        model,
        workingDirectory,
      })
      const thread =
        threadId === undefined
          ? codex.startThread(threadOptions)
          : codex.resumeThread(threadId, threadOptions)
      const turn = await thread.run(prompt, {
        outputSchema,
        signal,
      })
      return {
        output: jsonOutput(turn.finalResponse, 'codex'),
        threadId: thread.id,
        usage: tokenUsage(turn.usage),
      }
    },
  }
}
