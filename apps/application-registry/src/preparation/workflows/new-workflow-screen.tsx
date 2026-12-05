import { maximumPreparationBatchSize } from '@cv/application-preparation-workflow/domain'
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
  Field,
  FieldDescription,
  FieldLabel,
  Select,
  Spinner,
  Stepper,
  StepperContent,
  StepperDescription,
  StepperIndicator,
  StepperItem,
  StepperList,
  StepperSeparator,
  StepperTitle,
  StepperTrigger,
  Textarea,
} from '@cv/internal-ui'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  CircleAlert,
  FileText,
  ListChecks,
  ScrollText,
  Settings2,
  Sparkles,
} from 'lucide-react'
import type React from 'react'
import { UiText, useUiTranslation } from '@/locale/ui-locale'

import type {
  BatchPreparationForm,
  BatchPreparationPostingUrlRow,
} from '@/preparation/batch/atoms'
import { WorkflowPage, WorkflowPageHeader } from './components'

const localeDisplayNames = new Intl.DisplayNames(undefined, {
  type: 'language',
})

const localeLabel = (locale: string): string => {
  try {
    return `${localeDisplayNames.of(new Intl.Locale(locale).language) ?? locale} (${locale})`
  } catch {
    return locale
  }
}

const DocumentChoice = ({
  checked,
  description,
  disabled = false,
  icon: Icon,
  label,
  onCheckedChange,
  value,
}: {
  readonly checked: boolean
  readonly description: string
  readonly disabled?: boolean
  readonly icon: typeof FileText
  readonly label: string
  readonly onCheckedChange?: (checked: boolean) => void
  readonly value: 'cv' | 'cover-letter'
}) => (
  <label
    htmlFor={`workflow-document-${value}`}
    className={cn(
      'flex cursor-pointer gap-4 rounded-lg border border-border bg-card p-4 transition-colors hover:bg-muted/50',
      disabled && 'cursor-default',
      checked && 'border-primary bg-primary/5 ring-2 ring-primary/10'
    )}
  >
    <Checkbox
      id={`workflow-document-${value}`}
      checked={checked}
      disabled={disabled}
      onCheckedChange={onCheckedChange}
    />
    <span className="grid min-w-0 gap-1">
      <span className="flex items-center gap-2 font-medium">
        <Icon className="size-4 text-muted-foreground" />
        <UiText message={label} />
      </span>
      <span className="text-sm/6 text-muted-foreground">{description}</span>
    </span>
  </label>
)

const UrlFeedback = ({
  rows,
}: {
  readonly rows: ReadonlyArray<BatchPreparationPostingUrlRow>
}) => {
  const feedbackRows = rows.filter((row) => row.message !== null)
  if (feedbackRows.length === 0) return null

  return (
    <div className="grid gap-2" aria-live="polite">
      {feedbackRows.map((row) => (
        <div
          key={`${row.line}:${row.value}`}
          className={cn(
            'flex items-start gap-2 rounded-md border px-3 py-2 text-xs',
            row.canonicalUrl === null
              ? 'border-destructive/30 bg-destructive/5 text-destructive'
              : 'border-border bg-muted/40 text-muted-foreground'
          )}
        >
          {row.canonicalUrl === null ? (
            <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
          ) : (
            <Check className="mt-0.5 size-3.5 shrink-0" />
          )}
          <span>
            <strong>
              <UiText message={'Line'} /> {row.line}:
            </strong>{' '}
            {row.message}
          </span>
        </div>
      ))}
    </div>
  )
}

const PreflightRow = ({
  description,
  label,
  ready,
}: {
  readonly description: string
  readonly label: string
  readonly ready: boolean
}) => (
  <div className="flex items-start gap-3 rounded-md border border-border p-3">
    <span
      className={cn(
        'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full',
        ready
          ? 'bg-emerald-500/10 text-emerald-700'
          : 'bg-destructive/10 text-destructive'
      )}
    >
      {ready ? (
        <Check className="size-3.5" />
      ) : (
        <CircleAlert className="size-3.5" />
      )}
    </span>
    <div className="grid gap-0.5">
      <p className="text-sm font-medium">
        <UiText message={label} />
      </p>
      <p className="text-xs/5 text-muted-foreground">{description}</p>
    </div>
  </div>
)

export type NewWorkflowScreenProps = {
  readonly canStart: boolean
  readonly existingApplication: {
    readonly applicationId: string
    readonly approvedCv: boolean
    readonly company: string
    readonly contextMessage: string
    readonly contextStatus: 'waiting-for-locale' | 'loading' | 'ready' | 'error'
    readonly postingUrl: string
    readonly role: string
  } | null
  readonly executionEnvironment: React.ReactNode
  readonly form: BatchPreparationForm
  readonly guidancePanel: React.ReactNode
  readonly guidanceReady: boolean
  readonly localeError: string | null
  readonly locales: ReadonlyArray<string>
  readonly onFormChange: (form: BatchPreparationForm) => void
  readonly onStart: () => void
  readonly onStepChange: (step: 1 | 2 | 3) => void
  readonly promptCharactersRemaining: number
  readonly rows: ReadonlyArray<BatchPreparationPostingUrlRow>
  readonly startError: string | null
  readonly starting: boolean
  readonly step: 1 | 2 | 3
  readonly targetContextReady: boolean
  readonly targetUrls: ReadonlyArray<string>
  readonly targetsValid: boolean
  readonly tooLarge: boolean
}

export const NewWorkflowScreen = ({
  canStart,
  existingApplication,
  executionEnvironment,
  form,
  guidancePanel,
  guidanceReady,
  localeError,
  locales,
  onFormChange,
  onStart,
  onStepChange,
  promptCharactersRemaining,
  rows,
  startError,
  starting,
  step,
  targetContextReady,
  targetUrls,
  targetsValid,
  tooLarge,
}: NewWorkflowScreenProps) => {
  const translate = useUiTranslation()
  const includeCv = existingApplication === null || form.includeCv
  const canChooseCv = existingApplication?.approvedCv === true || !includeCv
  const settingsValid =
    (includeCv || form.includeCoverLetter) &&
    form.locale.length > 0 &&
    localeError === null &&
    (!form.includeCoverLetter || form.prompt.trim().length > 0) &&
    promptCharactersRemaining >= 0
  const reviewReady =
    targetsValid && targetContextReady && settingsValid && guidanceReady
  const artifactsPerTarget = Number(includeCv) + Number(form.includeCoverLetter)
  const targetCount = targetUrls.length
  const goTo = (nextStep: number) => {
    if (starting) return
    if (nextStep === 1) onStepChange(1)
    if (nextStep === 2 && targetsValid) onStepChange(2)
    if (nextStep === 3 && reviewReady) onStepChange(3)
  }

  return (
    <WorkflowPage className="max-w-5xl">
      <WorkflowPageHeader
        backTo="/ai-workflows"
        backLabel="All AI workflows"
        eyebrow="New AI workflow"
        title={
          existingApplication === null
            ? 'Prepare documents for job postings'
            : `Prepare documents for ${existingApplication.company}`
        }
        description={
          existingApplication === null
            ? 'Set up one batch in three deliberate steps. Every posting becomes an independent job after the final confirmation.'
            : 'The same workflow uses the application’s reviewed job snapshot and active facts release as pinned source context.'
        }
      />

      <Stepper
        id="new-workflow"
        value={step}
        onValueChange={goTo}
        className="rounded-xl border border-border bg-card p-4 sm:p-6"
      >
        <StepperList aria-label={translate('New workflow steps')}>
          <StepperItem
            step={1}
            status={step > 1 ? 'complete' : undefined}
            disabled={starting}
          >
            <StepperTrigger>
              <StepperIndicator />
              <StepperTitle>
                <UiText message={'Targets'} />
              </StepperTitle>
              <StepperDescription className="hidden sm:inline">
                <UiText message={'Choose the work'} />
              </StepperDescription>
            </StepperTrigger>
            <StepperSeparator />
          </StepperItem>
          <StepperItem step={2} disabled={starting || !targetsValid}>
            <StepperTrigger>
              <StepperIndicator />
              <StepperTitle>
                <UiText message={'Document'} />
              </StepperTitle>
              <StepperDescription className="hidden sm:inline">
                <UiText message={'Configure output'} />
              </StepperDescription>
            </StepperTrigger>
            <StepperSeparator />
          </StepperItem>
          <StepperItem step={3} disabled={starting || !reviewReady}>
            <StepperTrigger>
              <StepperIndicator />
              <StepperTitle>
                <UiText message={'Confirm'} />
              </StepperTitle>
              <StepperDescription className="hidden sm:inline">
                <UiText message={'Run preflight'} />
              </StepperDescription>
            </StepperTrigger>
          </StepperItem>
        </StepperList>

        <StepperContent step={1}>
          <Card className="border-0 shadow-none">
            <CardHeader className="px-0">
              <CardTitle>
                {existingApplication === null
                  ? 'Which job postings should we prepare?'
                  : 'Use this existing application'}
              </CardTitle>
              <CardDescription>
                {existingApplication === null
                  ? `Enter one absolute HTTP(S) URL per line. Duplicates are shown and only launched once; a batch can contain up to ${maximumPreparationBatchSize} jobs.`
                  : 'The workflow will reuse this application and pin its current reviewed context before launch.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 px-0">
              {existingApplication === null ? (
                <>
                  <Field>
                    <div className="flex items-center justify-between gap-3">
                      <FieldLabel htmlFor="workflow-posting-urls">
                        <UiText message={'Job posting URLs'} />
                      </FieldLabel>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {targetCount} unique target
                        {targetCount === 1 ? '' : 's'}
                      </span>
                    </div>
                    <Textarea
                      id="workflow-posting-urls"
                      autoFocus
                      aria-invalid={rows.some(
                        (row) => row.canonicalUrl === null
                      )}
                      className="min-h-64 resize-y font-mono text-sm leading-6"
                      placeholder={
                        'https://company.example/jobs/123\nhttps://another.example/careers/staff-engineer'
                      }
                      value={form.postingUrls}
                      onChange={(event) =>
                        onFormChange({
                          ...form,
                          postingUrls: event.currentTarget.value,
                        })
                      }
                    />
                    <FieldDescription>
                      Fragments are removed during canonicalization. URLs with
                      credentials or non-HTTP protocols are not allowed.
                    </FieldDescription>
                  </Field>
                  <UrlFeedback rows={rows} />
                </>
              ) : (
                <div className="rounded-lg border border-primary/30 bg-primary/5 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-xs font-medium uppercase tracking-wide text-primary">
                        <UiText message={'Existing application'} />
                      </p>
                      <h2 className="mt-1 text-lg font-semibold">
                        {existingApplication.company}
                      </h2>
                      <p className="text-sm text-muted-foreground">
                        {existingApplication.role}
                      </p>
                    </div>
                    <a
                      href={existingApplication.postingUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="max-w-full break-all text-xs text-primary underline-offset-4 hover:underline"
                    >
                      <UiText message={'Open posting'} />
                    </a>
                  </div>
                  <p
                    className={cn(
                      'mt-4 flex items-center gap-2 border-t border-primary/15 pt-3 text-xs',
                      existingApplication.contextStatus === 'error'
                        ? 'text-destructive'
                        : 'text-muted-foreground'
                    )}
                  >
                    {existingApplication.contextStatus === 'loading' ? (
                      <Spinner aria-hidden />
                    ) : existingApplication.contextStatus === 'error' ? (
                      <CircleAlert className="size-3.5 shrink-0" />
                    ) : (
                      <Check className="size-3.5 shrink-0" />
                    )}
                    {existingApplication.contextMessage}
                  </p>
                </div>
              )}
              {!tooLarge ? null : (
                <Alert variant="destructive">
                  <CircleAlert />
                  <AlertTitle>
                    <UiText message={'Batch limit exceeded'} />
                  </AlertTitle>
                  <AlertDescription>
                    <UiText message={'Remove'} />{' '}
                    {targetCount - maximumPreparationBatchSize} URL
                    {targetCount - maximumPreparationBatchSize === 1 ? '' : 's'}{' '}
                    to continue.
                  </AlertDescription>
                </Alert>
              )}
            </CardContent>
            <CardFooter className="justify-end px-0 pt-6">
              <Button disabled={!targetsValid} onClick={() => onStepChange(2)}>
                <UiText message={'Continue'} />
                <ArrowRight />
              </Button>
            </CardFooter>
          </Card>
        </StepperContent>

        <StepperContent step={2}>
          <div className="grid gap-6">
            <Card className="border-0 shadow-none">
              <CardHeader className="px-0">
                <CardTitle>
                  <UiText message={'What should each job produce?'} />
                </CardTitle>
                <CardDescription>
                  These settings apply to {targetCount}{' '}
                  {targetCount === 1 ? 'job' : 'jobs'}. They do not change the
                  document schemas.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-6 px-0">
                <fieldset className="grid gap-3 md:grid-cols-2">
                  <legend className="sr-only">
                    <UiText message={'Documents to generate'} />
                  </legend>
                  <DocumentChoice
                    checked={includeCv}
                    description={translate(
                      'Generate an evidence-backed, schema-valid CV candidate for each role.'
                    )}
                    disabled={!canChooseCv}
                    icon={FileText}
                    label={translate(
                      canChooseCv ? 'Tailored CV' : 'Tailored CV · required'
                    )}
                    value="cv"
                    onCheckedChange={(includeCv) =>
                      onFormChange({
                        ...form,
                        includeCv,
                        includeCoverLetter:
                          !includeCv || form.includeCoverLetter,
                      })
                    }
                  />
                  <DocumentChoice
                    checked={form.includeCoverLetter}
                    description={translate(
                      includeCv
                        ? 'Also generate a concise letter after the CV, grounded in that exact tailored document.'
                        : 'Write a letter based on the approved CV.'
                    )}
                    disabled={!includeCv}
                    icon={ScrollText}
                    label={translate('Cover letter')}
                    value="cover-letter"
                    onCheckedChange={(includeCoverLetter) =>
                      onFormChange({ ...form, includeCoverLetter })
                    }
                  />
                </fieldset>

                <Field>
                  <FieldLabel id="workflow-locale-label">
                    <UiText message={'Facts locale'} />
                  </FieldLabel>
                  <FieldDescription id="workflow-locale-description">
                    <UiText
                      message={
                        'Available values come from the active verified facts release. The schema still validates the selected locale at launch.'
                      }
                    />
                  </FieldDescription>
                  <Select
                    className="max-w-sm"
                    value={form.locale || null}
                    options={locales.map((locale) => ({
                      label: localeLabel(locale),
                      value: locale,
                    }))}
                    placeholder={translate('Select a published locale')}
                    ariaLabelledBy="workflow-locale-label"
                    ariaDescribedBy="workflow-locale-description"
                    disabled={locales.length === 0}
                    onValueChange={(locale) =>
                      onFormChange({ ...form, locale: locale ?? '' })
                    }
                  />
                  {localeError === null ? null : (
                    <p className="text-xs text-destructive">{localeError}</p>
                  )}
                </Field>

                {existingApplication === null ||
                existingApplication.contextStatus === 'ready' ||
                existingApplication.contextStatus ===
                  'waiting-for-locale' ? null : (
                  <Alert
                    variant={
                      existingApplication.contextStatus === 'error'
                        ? 'destructive'
                        : 'default'
                    }
                  >
                    {existingApplication.contextStatus === 'loading' ? (
                      <Spinner aria-hidden />
                    ) : (
                      <CircleAlert />
                    )}
                    <AlertTitle>
                      {existingApplication.contextStatus === 'loading'
                        ? 'Loading pinned application context'
                        : 'Application context unavailable'}
                    </AlertTitle>
                    <AlertDescription>
                      {existingApplication.contextMessage}
                    </AlertDescription>
                  </Alert>
                )}

                {!form.includeCoverLetter ? null : (
                  <Field>
                    <div className="flex items-center justify-between gap-3">
                      <FieldLabel htmlFor="workflow-prompt">
                        <UiText message={'Writing instructions'} />
                      </FieldLabel>
                      <span
                        className={cn(
                          'text-xs tabular-nums text-muted-foreground',
                          promptCharactersRemaining < 0 && 'text-destructive'
                        )}
                      >
                        {promptCharactersRemaining.toLocaleString()} characters
                        remaining
                      </span>
                    </div>
                    <FieldDescription>
                      <UiText
                        message={
                          'Describe tone, emphasis, and length for every letter in this batch.'
                        }
                      />
                    </FieldDescription>
                    <Textarea
                      id="workflow-prompt"
                      className="min-h-36"
                      value={form.prompt}
                      onChange={(event) =>
                        onFormChange({
                          ...form,
                          prompt: event.currentTarget.value,
                        })
                      }
                    />
                  </Field>
                )}

                {includeCv ? (
                  <Collapsible className="rounded-lg border border-border">
                    <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 rounded-lg px-4 py-3 text-left hover:bg-muted/50">
                      <span className="flex items-center gap-3">
                        <Settings2 className="size-4 text-muted-foreground" />
                        <span>
                          <span className="block text-sm font-medium">
                            <UiText message={'Advanced CV guidance'} />
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            <UiText
                              message={
                                'Using reviewed guidance from the active facts release'
                              }
                            />
                          </span>
                        </span>
                      </span>
                      <ChevronDown className="size-4 text-muted-foreground" />
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <div className="border-t border-border p-4">
                        {guidancePanel}
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                ) : existingApplication?.approvedCv !== true ? (
                  <p className="text-sm text-destructive">
                    <UiText
                      message={'An approved CV is required for this locale.'}
                    />
                  </p>
                ) : null}

                {executionEnvironment}
              </CardContent>
              <CardFooter className="justify-between px-0 pt-6">
                <Button variant="outline" onClick={() => onStepChange(1)}>
                  <ArrowLeft />
                  <UiText message={'Back'} />
                </Button>
                <Button disabled={!reviewReady} onClick={() => onStepChange(3)}>
                  <UiText message={'Review batch'} />
                  <ArrowRight />
                </Button>
              </CardFooter>
            </Card>
          </div>
        </StepperContent>

        <StepperContent step={3}>
          <div className="grid gap-5">
            <div>
              <h2 className="text-xl font-semibold">
                <UiText message={'Confirm and launch'} />
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Nothing has started yet. Review the shared settings and
                preflight checks before creating {targetCount} parallel job
                {targetCount === 1 ? '' : 's'}.
              </p>
            </div>

            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    <UiText message={'Batch summary'} />
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid gap-4">
                  <dl className="grid gap-3 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        <UiText message={'Jobs'} />
                      </dt>
                      <dd className="mt-1 font-medium">
                        {targetCount} workflow target
                        {targetCount === 1 ? '' : 's'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        <UiText message={'Documents'} />
                      </dt>
                      <dd className="mt-1 font-medium">
                        <UiText
                          message={
                            !includeCv
                              ? 'Cover letter'
                              : form.includeCoverLetter
                                ? 'Tailored CV + cover letter'
                                : 'Tailored CV'
                          }
                        />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        <UiText message={'Locale'} />
                      </dt>
                      <dd className="mt-1 font-medium">
                        {form.locale || 'Not selected'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        <UiText message={'Execution'} />
                      </dt>
                      <dd className="mt-1 font-medium">
                        {targetCount * artifactsPerTarget} artifact
                        {targetCount * artifactsPerTarget === 1 ? '' : 's'} · up
                        to 2 Codex calls concurrently
                      </dd>
                    </div>
                  </dl>
                  <div className="max-h-56 overflow-y-auto rounded-md border border-border">
                    <ol className="divide-y divide-border">
                      {targetUrls.map((url, index) => (
                        <li
                          key={url}
                          className="flex items-start gap-3 px-3 py-2.5 text-xs"
                        >
                          <span className="font-mono text-muted-foreground">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <span className="min-w-0 break-all">{url}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ListChecks className="size-4" />
                    <UiText message={'Preflight'} />
                  </CardTitle>
                  <CardDescription>
                    <UiText message={'All checks must pass before launch.'} />
                  </CardDescription>
                </CardHeader>
                <CardContent className="grid gap-2">
                  <PreflightRow
                    ready={targetsValid && targetContextReady}
                    label={translate('Workflow targets')}
                    description={
                      existingApplication === null
                        ? `${targetCount} unique, schema-valid posting URL${targetCount === 1 ? '' : 's'}`
                        : existingApplication.contextMessage
                    }
                  />
                  <PreflightRow
                    ready={form.locale.length > 0}
                    label={translate('Facts release')}
                    description={
                      form.locale.length > 0
                        ? `Published locale ${form.locale} selected`
                        : 'Choose a published locale'
                    }
                  />
                  <PreflightRow
                    ready={guidanceReady}
                    label={translate('Generation settings')}
                    description={
                      !includeCv
                        ? translate('Write a letter based on the approved CV.')
                        : form.includeCoverLetter
                          ? 'CV guidance and cover-letter instructions are ready'
                          : 'CV guidance loaded and schema-valid'
                    }
                  />
                  <PreflightRow
                    ready
                    label={translate('Native runtime')}
                    description={translate(
                      'Codex will run locally with bounded concurrency'
                    )}
                  />
                </CardContent>
              </Card>
            </div>

            {startError === null ? null : (
              <Alert variant="destructive">
                <CircleAlert />
                <AlertTitle>
                  <UiText message={'Batch could not start'} />
                </AlertTitle>
                <AlertDescription>{startError}</AlertDescription>
              </Alert>
            )}

            <div className="flex flex-col-reverse justify-between gap-3 border-t border-border pt-5 sm:flex-row">
              <Button
                variant="outline"
                disabled={starting}
                onClick={() => onStepChange(2)}
              >
                <ArrowLeft />
                <UiText message={'Back to settings'} />
              </Button>
              <Button disabled={!canStart || starting} onClick={onStart}>
                {starting ? <Spinner aria-hidden /> : <Sparkles />}
                {starting
                  ? 'Starting batch…'
                  : `Start ${targetCount} AI workflow job${targetCount === 1 ? '' : 's'}`}
              </Button>
            </div>
          </div>
        </StepperContent>
      </Stepper>
    </WorkflowPage>
  )
}
