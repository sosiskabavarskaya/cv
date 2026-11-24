import {
  applicationStatusValues,
  personalPriorityValues,
  targetStageValues,
} from '@cv/application-registry-entity'
import {
  FormCombobox,
  FormDateTimeInput,
  FormField,
  FormInput,
  FormItem,
  FormLabel,
  FormMessage,
  FormTextarea,
} from '@cv/internal-forms'
import { useFormContext } from 'react-hook-form'
import { UiText, useUiTranslation } from '@/locale/ui-locale'

import { formatLabel } from '../../../lib/format'
import type {
  ApplicationDetailEditFormInput,
  ApplicationDetailEditFormOutput,
} from './schema'

const optionsFrom = (
  values: readonly string[],
  translate: (message: string) => string
) => values.map((value) => ({ value, label: translate(formatLabel(value)) }))

export const ApplicationEditFields = ({
  pending,
}: {
  readonly pending: boolean
}) => {
  const translate = useUiTranslation()
  const form = useFormContext<
    ApplicationDetailEditFormInput,
    undefined,
    ApplicationDetailEditFormOutput
  >()
  return (
    <div className="grid max-h-[65vh] gap-4 overflow-y-auto px-0.5 py-1 sm:grid-cols-2">
      <FormField
        control={form.control}
        name="company"
        render={({ field }) => (
          <FormItem>
            <FormLabel required>
              <UiText message={'Company'} />
            </FormLabel>
            <FormInput {...field} disabled={pending} />
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="role"
        render={({ field }) => (
          <FormItem>
            <FormLabel required>
              <UiText message={'Role'} />
            </FormLabel>
            <FormTextarea {...field} disabled={pending} className="min-h-20" />
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="postingUrl"
        render={({ field }) => (
          <FormItem className="sm:col-span-2">
            <FormLabel required>
              <UiText message={'Canonical URL'} />
            </FormLabel>
            <FormInput {...field} type="url" disabled={pending} />
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="location"
        render={({ field }) => (
          <FormItem>
            <FormLabel>
              <UiText message={'Location'} />
            </FormLabel>
            <FormInput {...field} disabled={pending} />
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="applicationStatus"
        render={({ field }) => (
          <FormItem>
            <FormLabel>
              <UiText message={'Status'} />
            </FormLabel>
            <FormCombobox
              value={field.value}
              onValueChange={(value) => {
                if (value !== null) field.onChange(value)
              }}
              options={optionsFrom(applicationStatusValues, translate)}
              ariaLabel={translate('Application status')}
              disabled={pending}
              name={field.name}
              onBlur={field.onBlur}
              triggerRef={field.ref}
            />
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="targetStage"
        render={({ field }) => (
          <FormItem>
            <FormLabel>
              <UiText message={'Target stage'} />
            </FormLabel>
            <FormCombobox
              value={field.value}
              onValueChange={(value) => {
                if (value !== null) field.onChange(value)
              }}
              options={optionsFrom(targetStageValues, translate)}
              ariaLabel={translate('Target stage')}
              disabled={pending}
              name={field.name}
              onBlur={field.onBlur}
              triggerRef={field.ref}
            />
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="personalPriority"
        render={({ field }) => (
          <FormItem>
            <FormLabel>
              <UiText message={'Personal priority'} />
            </FormLabel>
            <FormCombobox
              value={field.value}
              onValueChange={field.onChange}
              options={optionsFrom(personalPriorityValues, translate)}
              ariaLabel={translate('Personal priority')}
              placeholder={translate('No priority')}
              clearable
              disabled={pending}
              name={field.name}
              onBlur={field.onBlur}
              triggerRef={field.ref}
            />
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="followUpAt"
        render={({ field }) => (
          <FormItem>
            <FormLabel>
              <UiText message={'Follow up'} />
            </FormLabel>
            <FormDateTimeInput
              value={field.value ?? undefined}
              onChange={(value) => field.onChange(value ?? null)}
              inputAriaLabel="Follow-up date and time"
              disabled={pending}
              name={field.name}
              onBlur={field.onBlur}
              ref={field.ref}
            />
            <FormMessage />
          </FormItem>
        )}
      />
    </div>
  )
}
