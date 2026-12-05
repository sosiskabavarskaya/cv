import {
  FormField,
  FormInput,
  FormItem,
  FormLabel,
  FormMessage,
  FormSelect,
  FormTextarea,
} from '@cv/internal-forms'
import { UiText, useUiTranslation } from '@/locale/ui-locale'

import { useApplicationRowEditor } from '../row-editor'
import {
  priorityOptions,
  statusOptions,
  targetOptions,
  useRowForm,
} from './form'

export const CompanyEditor = () => {
  const translate = useUiTranslation()
  const { control } = useRowForm()
  const { formId, pending } = useApplicationRowEditor()

  return (
    <div className="grid min-w-56 gap-2">
      <FormField
        control={control}
        name="company"
        render={({ field }) => (
          <FormItem>
            <FormLabel required className="sr-only">
              <UiText message={'Company'} />
            </FormLabel>
            <FormInput
              {...field}
              autoFocus
              disabled={pending}
              form={formId}
              placeholder={translate('Company')}
            />
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={control}
        name="location"
        render={({ field }) => (
          <FormItem>
            <FormLabel className="sr-only">
              <UiText message={'Location'} />
            </FormLabel>
            <FormInput
              {...field}
              disabled={pending}
              form={formId}
              placeholder={translate('Location')}
            />
            <FormMessage />
          </FormItem>
        )}
      />
    </div>
  )
}

export const RoleEditor = () => {
  const { control } = useRowForm()
  const { formId, pending } = useApplicationRowEditor()

  return (
    <FormField
      control={control}
      name="role"
      render={({ field }) => (
        <FormItem className="min-w-64">
          <FormLabel required className="sr-only">
            <UiText message={'Role'} />
          </FormLabel>
          <FormTextarea
            {...field}
            disabled={pending}
            form={formId}
            className="min-h-20"
          />
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

const EnumEditor = ({
  name,
}: {
  readonly name: 'applicationStatus' | 'targetStage'
}) => {
  const translate = useUiTranslation()
  const { control } = useRowForm()
  const { formId, pending } = useApplicationRowEditor()
  const isStatus = name === 'applicationStatus'

  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel className="sr-only">
            {isStatus ? (
              <UiText message={'Application status'} />
            ) : (
              <UiText message={'Target stage'} />
            )}
          </FormLabel>
          <FormSelect
            value={field.value}
            options={(isStatus ? statusOptions : targetOptions).map(
              (option) => ({ ...option, label: translate(option.label) })
            )}
            disabled={pending}
            form={formId}
            ariaLabel={translate(
              isStatus ? 'Application status' : 'Target stage'
            )}
            name={field.name}
            onBlur={field.onBlur}
            triggerRef={field.ref}
            onValueChange={(value) => {
              if (value !== null) field.onChange(value)
            }}
          />
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

export const StatusEditor = () => <EnumEditor name="applicationStatus" />
export const TargetEditor = () => <EnumEditor name="targetStage" />

export const PriorityEditor = () => {
  const translate = useUiTranslation()
  const { control } = useRowForm()
  const { formId, pending } = useApplicationRowEditor()

  return (
    <FormField
      control={control}
      name="personalPriority"
      render={({ field }) => (
        <FormItem>
          <FormLabel className="sr-only">
            <UiText message={'Personal priority'} />
          </FormLabel>
          <FormSelect
            value={field.value ?? ''}
            options={priorityOptions.map((option) => ({
              ...option,
              label: translate(option.label),
            }))}
            disabled={pending}
            form={formId}
            ariaLabel={translate('Personal priority')}
            name={field.name}
            onBlur={field.onBlur}
            triggerRef={field.ref}
            onValueChange={(value) =>
              field.onChange(value === '' ? null : value)
            }
          />
          <FormMessage />
        </FormItem>
      )}
    />
  )
}
