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
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Progress,
  ScrollArea,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@cv/internal-ui'
import {
  CheckCircle2,
  CircleAlert,
  CircleDotDashed,
  Clock3,
  GitBranch,
  Plus,
} from 'lucide-react'
import { Link } from 'react-router'
import { UiText, useUiTranslation } from '@/locale/ui-locale'

import {
  WorkflowDocumentBadges,
  WorkflowMetricCard,
  WorkflowPage,
  WorkflowPageHeader,
  WorkflowStatusBadge,
} from './components'
import {
  batchCompletionPercent,
  dashboardMetrics,
  formatWorkflowTime,
  shortWorkflowId,
  type WorkflowBatchListItem,
} from './presentation'

export const WorkflowDashboardScreen = ({
  batches,
  error = null,
  loading = false,
}: {
  readonly batches: ReadonlyArray<WorkflowBatchListItem>
  readonly error?: string | null
  readonly loading?: boolean
}) => {
  const translate = useUiTranslation()
  const metrics = dashboardMetrics(batches)

  return (
    <WorkflowPage>
      <WorkflowPageHeader
        title={translate('AI workflows')}
        description={translate(
          'Launch preparation for job postings or saved applications, then follow shared context and document work through review.'
        )}
        actions={
          <Button render={<Link to="/ai-workflows/new" />}>
            <Plus />
            <UiText message={'New workflow'} />
          </Button>
        }
      />

      <Alert>
        <GitBranch />
        <AlertTitle>
          <UiText
            message={'Workflow history is scoped to this desktop session'}
          />
        </AlertTitle>
        <AlertDescription>
          <UiText
            message={
              'Saved applications and document revisions remain in the registry, but live run logs and batch grouping are cleared when the app restarts.'
            }
          />
        </AlertDescription>
      </Alert>

      <section
        aria-label={translate('Workflow summary')}
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
      >
        <WorkflowMetricCard
          label={translate('Active jobs')}
          value={metrics.active}
          description={translate('Queued or executing')}
          icon={CircleDotDashed}
        />
        <WorkflowMetricCard
          label={translate('Needs review')}
          value={metrics.needsReview}
          description={translate('Waiting on approval')}
          icon={Clock3}
          tone="warning"
        />
        <WorkflowMetricCard
          label={translate('Failed')}
          value={metrics.failed}
          description={translate('Needs investigation')}
          icon={CircleAlert}
          tone="danger"
        />
        <WorkflowMetricCard
          label={translate('Completed')}
          value={metrics.completed}
          description={translate('Approvals completed')}
          icon={CheckCircle2}
          tone="success"
        />
      </section>

      {error === null ? null : (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>
            <UiText message={'Workflow runtime unavailable'} />
          </AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            <UiText message={'Recent batches'} />
          </CardTitle>
          <CardDescription>
            <UiText
              message={
                'A batch groups jobs launched with the same document settings. Each URL still progresses and fails independently.'
              }
            />
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
              <Spinner aria-hidden />
              <UiText message={'Loading workflow runtime…'} />
            </div>
          ) : batches.length === 0 ? (
            <div className="p-4 pt-0">
              <Empty className="border-0 bg-transparent py-12">
                <EmptyHeader>
                  <EmptyMedia>
                    <GitBranch />
                  </EmptyMedia>
                  <EmptyTitle>
                    <UiText message={'No workflow batches yet'} />
                  </EmptyTitle>
                  <EmptyDescription>
                    <UiText
                      message={
                        'Start with one or more job URLs. You will confirm document settings before anything runs.'
                      }
                    />
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button render={<Link to="/ai-workflows/new" />}>
                    <Plus />
                    <UiText message={'Create first workflow'} />
                  </Button>
                </EmptyContent>
              </Empty>
            </div>
          ) : (
            <ScrollArea className="w-full" orientation="horizontal">
              <Table className="min-w-[58rem]">
                <TableHeader>
                  <TableRow>
                    <TableHead>
                      <UiText message={'Batch'} />
                    </TableHead>
                    <TableHead>
                      <UiText message={'Status'} />
                    </TableHead>
                    <TableHead>
                      <UiText message={'Document'} />
                    </TableHead>
                    <TableHead>
                      <UiText message={'Progress'} />
                    </TableHead>
                    <TableHead>
                      <UiText message={'Started'} />
                    </TableHead>
                    <TableHead className="text-right">
                      <UiText message={'Action'} />
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {batches.map((batch) => {
                    const percent = batchCompletionPercent(batch)
                    return (
                      <TableRow key={batch.batchId}>
                        <TableCell>
                          <div className="grid gap-1">
                            <span className="font-mono text-xs font-medium">
                              {shortWorkflowId(batch.batchId)}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {batch.targetCount} target
                              {batch.targetCount === 1 ? '' : 's'} ·{' '}
                              {batch.total} job
                              {batch.total === 1 ? '' : 's'} · {batch.locale}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <WorkflowStatusBadge status={batch.status} />
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            <WorkflowDocumentBadges kinds={batch.kinds} />
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="grid min-w-52 gap-2">
                            <div className="flex justify-between text-xs text-muted-foreground">
                              <span>{percent}% finished</span>
                              <span>
                                {batch.needsReview > 0
                                  ? `${batch.needsReview} to review`
                                  : `${batch.active} active`}
                              </span>
                            </div>
                            <Progress
                              aria-label={`${percent}% of batch jobs finished`}
                              value={percent}
                            />
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {formatWorkflowTime(batch.createdAt)}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            render={
                              <Link
                                to={`/ai-workflows/${encodeURIComponent(batch.batchId)}`}
                              />
                            }
                          >
                            <UiText message={'Open batch'} />
                          </Button>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </ScrollArea>
          )}
        </CardContent>
      </Card>
    </WorkflowPage>
  )
}
