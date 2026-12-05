import { afterEach, expect, test } from 'bun:test'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { UiLanguageSelect, UiLocaleProvider } from '@/locale/ui-locale'
import CandidateEditor from './editor'

afterEach(() => {
  cleanup()
  window.localStorage.removeItem('cv.registry.ui-locale')
})

test('candidate fields, validation and array controls follow the interface language', () => {
  const view = render(
    <UiLocaleProvider>
      <UiLanguageSelect />
      <CandidateEditor active={null} onCancel={() => {}} onPublish={() => {}} />
    </UiLocaleProvider>
  )

  fireEvent.change(view.getByRole('combobox', { name: 'Interface language' }), {
    target: { value: 'ru' },
  })
  expect(view.getByText('Заполни поле.')).toBeTruthy()
  const name = view.getByRole('textbox', {
    name: 'Имя или название',
  })
  fireEvent.change(name, { target: { value: 'Демо-кандидат' } })

  fireEvent.click(view.getByRole('button', { name: 'Контакты' }))
  fireEvent.click(view.getByRole('button', { name: 'Добавить запись' }))
  expect(view.getByRole('button', { name: 'Удалить запись 1' })).toBeTruthy()
  expect(view.getByRole('combobox', { name: 'Видимость' })).toBeTruthy()

  fireEvent.change(view.getByRole('combobox', { name: 'Язык интерфейса' }), {
    target: { value: 'en' },
  })
  expect(view.getByRole('button', { name: 'Remove item 1' })).toBeTruthy()
  fireEvent.click(view.getByRole('button', { name: 'Name and profile' }))
  expect(view.getByRole('textbox', { name: 'name' })).toHaveProperty(
    'value',
    'Демо-кандидат'
  )
})
