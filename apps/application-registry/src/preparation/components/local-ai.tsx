import type { DesktopAiStatus } from '@cv/application-registry-desktop-contract'
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@cv/internal-ui'
import { CircleAlert, Laptop, LoaderCircle, Sparkles } from 'lucide-react'
import * as React from 'react'
import { desktopBridge } from '@/host/desktop'
import { UiText, useUiTranslation } from '@/locale/ui-locale'

export type LocalAiProps = {
  readonly variant?: 'card' | 'compact'
}

type AiState =
  | { readonly kind: 'checking' }
  | { readonly kind: 'ready'; readonly status: DesktopAiStatus }
  | {
      readonly error: string
      readonly kind: 'unavailable'
      readonly status?: DesktopAiStatus
    }

const providerLabel = (status?: DesktopAiStatus): string => {
  if (status === undefined) return 'Local AI'
  const name =
    status.provider === 'acprelay'
      ? 'Antigravity (acprelay)'
      : status.provider === 'antigravity'
        ? 'Antigravity'
        : 'Codex'
  const details = [
    status.model,
    status.effort === null ? null : `effort: ${status.effort}`,
  ].filter((part): part is string => part !== null)
  return details.length === 0 ? name : `${name} · ${details.join(' · ')}`
}

export const LocalAi = ({ variant = 'card' }: LocalAiProps) => {
  const translate = useUiTranslation()
  const bridge = desktopBridge()
  const [attempt, setAttempt] = React.useState(0)
  const [state, setState] = React.useState<AiState>({ kind: 'checking' })

  // biome-ignore lint/correctness/useExhaustiveDependencies: the attempt counter intentionally retries the host request.
  React.useEffect(() => {
    if (bridge === null) return
    let active = true
    void bridge.ai
      .status()
      .then((result) => {
        if (!active) return
        if (!result.ok) {
          setState({ error: result.error.message, kind: 'unavailable' })
        } else if (!result.value.available) {
          setState({
            error: result.value.message,
            kind: 'unavailable',
            status: result.value,
          })
        } else {
          setState({ kind: 'ready', status: result.value })
        }
      })
      .catch((error: unknown) => {
        if (!active) return
        setState({
          error:
            error instanceof Error
              ? error.message
              : 'The desktop host did not answer.',
          kind: 'unavailable',
        })
      })
    return () => {
      active = false
    }
  }, [attempt, bridge])

  if (bridge === null) {
    return (
      <Alert>
        <Sparkles />
        <AlertTitle>
          <UiText message={'Desktop workflow'} />
        </AlertTitle>
        <AlertDescription>
          {variant === 'compact'
            ? 'Open the local desktop app to run AI preparation.'
            : 'AI preparation runs in the local desktop app. Open this registry there to generate or revise content; manual editing and publication remain available in the hosted app.'}
        </AlertDescription>
      </Alert>
    )
  }

  const retry = () => {
    setState({ kind: 'checking' })
    setAttempt((value) => value + 1)
  }
  const content =
    state.kind === 'checking' ? (
      <span className="flex items-center gap-2">
        <LoaderCircle className="size-4 animate-spin" />
        <UiText message={'Checking the local AI runtime…'} />
      </span>
    ) : state.kind === 'unavailable' ? (
      <span className="grid gap-3">
        <span>{state.error}</span>
        <Button className="w-fit" onClick={retry} size="sm" type="button">
          <UiText message={'Retry AI check'} />
        </Button>
      </span>
    ) : (
      state.status.message
    )

  if (variant === 'compact') {
    return (
      <Alert variant={state.kind === 'unavailable' ? 'destructive' : 'default'}>
        {state.kind === 'unavailable' ? <CircleAlert /> : <Laptop />}
        <AlertTitle>
          {state.kind === 'ready'
            ? `${translate('Local AI ready')} (${providerLabel(state.status)})`
            : state.kind === 'checking'
              ? translate('Checking local AI')
              : `${translate('Local AI unavailable')}${
                  state.status === undefined
                    ? ''
                    : ` (${providerLabel(state.status)})`
                }`}
        </AlertTitle>
        <AlertDescription>{content}</AlertDescription>
      </Alert>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Laptop className="size-4" />
          <UiText message={'Local AI'} />
        </CardTitle>
        <CardDescription>
          <UiText
            message={
              'Uses the local AI runtime configured for this desktop app (Codex or Antigravity) and its native account sign-in.'
            }
          />
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        {content}
      </CardContent>
    </Card>
  )
}
