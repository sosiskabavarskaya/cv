import type { UiLocale } from '@/locale/ui-locale'

const dateTimeFormatters = {
  en: new Intl.DateTimeFormat('en', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }),
  ru: new Intl.DateTimeFormat('ru', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }),
}

export const formatDateTime = (
  value: string | null | undefined,
  locale: UiLocale = 'en'
): string => {
  if (value === null || value === undefined) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : dateTimeFormatters[locale].format(date)
}

export const formatLabel = (value: string): string =>
  value
    .replaceAll('_', ' ')
    .replace(/^./u, (character) => character.toLocaleUpperCase('en-US'))

const byteUnits = ['B', 'KB', 'MB', 'GB', 'TB'] as const
const byteSizeFormatters = {
  en: new Intl.NumberFormat('en', { maximumFractionDigits: 1 }),
  ru: new Intl.NumberFormat('ru', { maximumFractionDigits: 1 }),
}

export const formatByteSize = (
  value: number,
  locale: UiLocale = 'en'
): string => {
  if (!Number.isFinite(value) || value < 0) return '—'
  if (value === 0) return '0 B'
  const unitIndex = Math.min(
    Math.floor(Math.log(value) / Math.log(1024)),
    byteUnits.length - 1
  )
  return `${byteSizeFormatters[locale].format(value / 1024 ** unitIndex)} ${
    byteUnits[unitIndex]
  }`
}
