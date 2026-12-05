import { FactsReader, type LoadedFactsCatalogue } from '@cv/facts-reader'
import type { LoadedActiveFactsRelease } from '@cv/facts-reader/reader'
import { publishFactsBundle } from '@cv/facts-toolchain/publish'
import { Button, Input } from '@cv/internal-ui'
import { SchemaEditor } from '@cv/schema-editor/react'
import { useAtomValue } from '@effect/atom-react'
import * as BrowserCrypto from '@effect/platform-browser/BrowserCrypto'
import { Effect, Redacted } from 'effect'
import * as AsyncResult from 'effect/unstable/reactivity/AsyncResult'
import * as Atom from 'effect/unstable/reactivity/Atom'
import * as React from 'react'
import { webRegistryConnection } from '@/host/web-registry-connection'
import { asyncResultErrorMessage } from '@/lib/async-result'
import { UiText, useUiLocale, useUiTranslation } from '@/locale/ui-locale'
import { factsDataRuntime } from '../data/runtime'
import {
  type CandidateDraft,
  candidateSections,
  compileCandidateDraft,
  makeCandidateDraft,
} from './model'
import { translateCandidateEditor } from './translation'

type EditorActions = {
  readonly onCancel: () => void
  readonly onPublish: () => void
}

const catalogueForEdit = Atom.family((active: LoadedActiveFactsRelease) =>
  factsDataRuntime.atom(
    FactsReader.use((reader) =>
      reader.readForActiveRelease(active, active.locales[0] ?? '')
    )
  )
)

const saveCandidate = (
  draft: CandidateDraft,
  locale: string,
  current: LoadedFactsCatalogue | null,
  token: string
) =>
  Effect.gen(function* () {
    const origin = webRegistryConnection().current()?.origin
    if (!origin) {
      return yield* Effect.fail(new Error('Connect to the local Registry.'))
    }
    const registryUrl = new URL(origin)
    if (!['localhost', '127.0.0.1', '[::1]'].includes(registryUrl.hostname)) {
      return yield* Effect.fail(
        new Error('The editor publishes only to the local Registry.')
      )
    }
    const { bundle, bytes } = yield* compileCandidateDraft(
      draft,
      locale,
      current
    )
    yield* publishFactsBundle({
      bundle,
      bytes,
      expectedCurrentReleaseId: current?.releaseId ?? null,
      registryUrl,
      token: Redacted.make(token),
    })
  }).pipe(Effect.provide(BrowserCrypto.layer))

const CandidateForm = ({
  current,
  onCancel,
  onPublish,
}: EditorActions & {
  readonly current: LoadedFactsCatalogue | null
}) => {
  const translate = useUiTranslation()
  const { locale: uiLocale } = useUiLocale()
  const localeId = React.useId()
  const tokenId = React.useId()
  const [draft, setDraft] = React.useState(() =>
    makeCandidateDraft(current?.catalogue)
  )
  const [section, setSection] =
    React.useState<(typeof candidateSections)[number]['kind']>('identity')
  const [locale, setLocale] = React.useState(current?.catalogue.locale ?? 'ru')
  const [token, setToken] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const selected =
    candidateSections.find(({ kind }) => kind === section) ??
    candidateSections[0]

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    const failure = await Effect.runPromise(
      saveCandidate(draft, locale, current, token.trim()).pipe(
        Effect.match({
          onFailure: (cause) => cause.message,
          onSuccess: () => null,
        })
      )
    ).catch(() => 'Could not publish the candidate profile.')
    setSaving(false)
    if (failure === null) onPublish()
    else setError(failure)
  }

  return (
    <form
      className="grid gap-4 rounded-lg border bg-card p-4"
      onSubmit={(event) => void submit(event)}
    >
      <h2 className="text-lg font-semibold">
        <UiText message="Candidate editor" />
      </h2>
      {current === null ? (
        <label className="grid max-w-xs gap-1 text-sm" htmlFor={localeId}>
          <UiText message="Resume language (for example, ru or en)" />
          <Input
            id={localeId}
            value={locale}
            onChange={(event) => setLocale(event.currentTarget.value)}
            required
            disabled={saving}
          />
        </label>
      ) : null}
      <fieldset
        className="flex flex-wrap gap-2"
        aria-label={translate('Profile section')}
      >
        {candidateSections.map(({ kind, label }) => (
          <Button
            type="button"
            key={kind}
            size="sm"
            variant={section === kind ? 'default' : 'outline'}
            aria-pressed={section === kind}
            onClick={() => setSection(kind)}
          >
            <UiText message={label} />
          </Button>
        ))}
      </fieldset>
      <SchemaEditor
        key={selected.kind}
        schema={selected.schema}
        translate={(message) => translateCandidateEditor(uiLocale, message)}
        value={draft[selected.kind]}
        onChange={(value) =>
          setDraft((previous) => ({ ...previous, [selected.kind]: value }))
        }
        disabled={saving}
      />
      <label className="grid max-w-md gap-1 text-sm" htmlFor={tokenId}>
        <UiText message="Publication token from .env (FACTS_PUBLISH_TOKEN)" />
        <Input
          id={tokenId}
          type="password"
          value={token}
          onChange={(event) => setToken(event.currentTarget.value)}
          autoComplete="off"
          required
          disabled={saving}
        />
      </label>
      {error === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          {translate(error)}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving || token.trim().length === 0}>
          {translate(saving ? 'Publishing…' : 'Save and activate')}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={saving}
        >
          <UiText message="Close" />
        </Button>
      </div>
    </form>
  )
}

const ExistingCandidateEditor = ({
  active,
  ...actions
}: EditorActions & {
  readonly active: LoadedActiveFactsRelease
}) => {
  const translate = useUiTranslation()
  const result = useAtomValue(catalogueForEdit(active))
  if (AsyncResult.isSuccess(result)) {
    return <CandidateForm current={result.value} {...actions} />
  }
  return (
    <div className="grid gap-2 rounded-lg border p-4">
      <p role="status">
        {translate(
          asyncResultErrorMessage(
            result,
            'Could not load the candidate profile.'
          ) ?? 'Loading candidate profile…'
        )}
      </p>
      <Button
        className="w-fit"
        type="button"
        variant="outline"
        onClick={actions.onCancel}
      >
        <UiText message="Close" />
      </Button>
    </div>
  )
}

export default function CandidateEditor({
  active,
  ...actions
}: EditorActions & {
  readonly active: LoadedActiveFactsRelease | null
}) {
  return active === null ? (
    <CandidateForm current={null} {...actions} />
  ) : (
    <ExistingCandidateEditor active={active} {...actions} />
  )
}
