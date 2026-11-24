import { useParams } from 'react-router'
import { useUiTranslation } from '@/locale/ui-locale'
import { WorkflowNotFound } from '../../workflows/not-found'
import {
  CoverLetterWorkspacePage,
  CvPreparationWorkspacePage,
} from '../artifact-workspace'

const workflowJobHref = (batchId: string, jobId: string): string =>
  `/ai-workflows/${encodeURIComponent(batchId)}/jobs/${encodeURIComponent(jobId)}`

export const WorkflowArtifactPage = () => {
  const translate = useUiTranslation()
  const { batchId = '', jobId = '', kind } = useParams()

  if (kind !== 'cv' && kind !== 'cover-letter') {
    return (
      <WorkflowNotFound
        title={translate('Document workspace unavailable')}
        description={translate(
          'This AI workflow does not recognize the requested artifact kind.'
        )}
      />
    )
  }

  const backTo = workflowJobHref(batchId, jobId)
  const props = { backTo, batchId, jobId }

  return kind === 'cv' ? (
    <CvPreparationWorkspacePage {...props} />
  ) : (
    <CoverLetterWorkspacePage {...props} />
  )
}
