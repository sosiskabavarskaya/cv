import { Schema } from 'effect'
import { toGenerationContract } from '../generation/ai-schema'

import { CoverLetterDocumentSchema } from './contract'

// The gateway binds the generated text to the approved CV revision.
const { $schema, locale, body } = CoverLetterDocumentSchema.fields

export const coverLetterGenerationContract = toGenerationContract(
  Schema.Struct({ $schema, locale, body })
)

/** @deprecated Prefer the paired generation contract inside workflow code. */
export const coverLetterJsonSchema = toGenerationContract(
  CoverLetterDocumentSchema
).outputSchema
