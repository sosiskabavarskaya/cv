import * as React from 'react'
import { formatByteSize, formatDateTime } from '@/lib/format'
import { russianMessages } from './ru'

export type UiLocale = 'en' | 'ru'
export type Translate = (message: string) => string

const storageKey = 'cv.registry.ui-locale'
const defaultLocale: UiLocale = 'en'
const LocaleContext = React.createContext({
  locale: defaultLocale as UiLocale,
  setLocale: (_locale: UiLocale) => {},
})

const loadLocale = (): UiLocale => {
  try {
    return window.localStorage.getItem(storageKey) === 'ru' ? 'ru' : 'en'
  } catch {
    return defaultLocale
  }
}

export const translateUi = (locale: UiLocale, message: string): string =>
  locale === 'ru' && Object.hasOwn(russianMessages, message)
    ? (russianMessages[message] ?? message)
    : message

export const UiLocaleProvider = ({ children }: React.PropsWithChildren) => {
  const [locale, setLocale] = React.useState(loadLocale)
  React.useEffect(() => {
    document.documentElement.lang = locale
    try {
      window.localStorage.setItem(storageKey, locale)
    } catch {
      // The language still works for this session if storage is unavailable.
    }
  }, [locale])

  const value = React.useMemo(() => ({ locale, setLocale }), [locale])
  return (
    <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
  )
}

export const useUiLocale = () => React.useContext(LocaleContext)

export const useUiTranslation = () => {
  const { locale } = useUiLocale()
  return React.useCallback(
    (message: string) => translateUi(locale, message),
    [locale]
  )
}

export const UiText = ({ message }: { readonly message: string }) =>
  useUiTranslation()(message)

export const UiLanguageSelect = () => {
  const { locale, setLocale } = useUiLocale()
  return (
    <select
      aria-label={locale === 'ru' ? 'Язык интерфейса' : 'Interface language'}
      className="h-9 shrink-0 rounded-md border border-input bg-background px-2 text-sm text-foreground"
      value={locale}
      onChange={(event) =>
        setLocale(event.currentTarget.value === 'ru' ? 'ru' : 'en')
      }
    >
      <option value="en" lang="en">
        English
      </option>
      <option value="ru" lang="ru">
        Русский
      </option>
    </select>
  )
}

export const UiDateTime = ({
  value,
}: {
  readonly value: string | null | undefined
}) => formatDateTime(value, useUiLocale().locale)

export const UiByteSize = ({ value }: { readonly value: number }) =>
  formatByteSize(value, useUiLocale().locale)
