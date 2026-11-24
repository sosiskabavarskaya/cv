import { translateUi, type UiLocale } from '@/locale/ui-locale'

const editorMessages: Readonly<Record<string, string>> = {
  kind: 'Тип',
  identity: 'О кандидате',
  contact: 'Контакты',
  experience: 'Опыт работы',
  projects: 'Проекты',
  skills: 'Навыки',
  education: 'Образование',
  guidance: 'Правила использования',
  inclusion: 'Когда включать',
  wording: 'Как формулировать',
  instructions: 'Инструкции',
  name: 'Имя или название',
  handle: 'Имя пользователя',
  location: 'Местоположение',
  timezone: 'Часовой пояс',
  headline: 'Заголовок резюме',
  overview: 'Краткое описание',
  text: 'Текст',
  evidenceIds: 'Идентификаторы источников',
  assetIds: 'Идентификаторы вложений',
  facts: 'Факты',
  languages: 'Языки',
  proficiency: 'Уровень владения',
  items: 'Контакты',
  label: 'Подпись',
  value: 'Значение',
  url: 'Ссылка',
  visibility: 'Видимость',
  entries: 'Записи',
  company: 'Компания',
  period: 'Период',
  roles: 'Должности',
  highlights: 'Достижения',
  workstreams: 'Направления работы',
  title: 'Название',
  contributions: 'Вклад',
  technologies: 'Технологии',
  summary: 'Описание',
  links: 'Ссылки',
  area: 'Область работы',
  groups: 'Группы',
  details: 'Подробности',
  institution: 'Учебное заведение',
  degree: 'Степень или квалификация',
  thesis: 'Дипломная работа',
  '"always"': 'Всегда',
  '"when-relevant"': 'Если подходит вакансии',
  '"optional"': 'По необходимости',
  '"verbatim"': 'Дословно',
  '"paraphrase"': 'Переформулировать',
  '"summarize"': 'Кратко пересказать',
  '"email"': 'Электронная почта',
  '"phone"': 'Телефон',
  '"telegram"': 'Telegram',
  '"website"': 'Сайт',
  '"social"': 'Соцсеть',
  '"public"': 'Публично',
  '"private"': 'Приватно',
  '"backend"': 'Бэкенд',
  '"frontend"': 'Фронтенд',
  '"infrastructure"': 'Инфраструктура',
  '"tooling"': 'Инструменты',
  '"research"': 'Исследования',
  '"product"': 'Продукт',
  '"general"': 'Общее',
  'Tailoring guidance': 'Правила использования',
  'Human-authored limits on selection and wording for a section or fact.':
    'Укажи, когда можно использовать эти сведения и как их формулировать.',
  'Reviewed fact': 'Проверенный факт',
  'A non-empty string of at most 240 characters.':
    'Заполни поле. Не более 240 символов.',
  'A stable lowercase identifier composed of alphanumeric segments.':
    'Идентификатор из строчных латинских букв и цифр.',
  'An absolute URI with an explicit scheme.':
    'Введи полный адрес со схемой, например https:// или mailto:.',
  'Set to null': 'Установить пустое значение',
  '{field} value': 'Значение поля «{field}»',
  Value: 'Значение',
  'Item {number}': 'Запись {number}',
  'Remove item {number}': 'Удалить запись {number}',
  'Add item': 'Добавить запись',
  'Add {field}': 'Добавить поле «{field}»',
  'Remove {field}': 'Удалить поле «{field}»',
  'Not JSON-editable {field}': 'Поле «{field}» нельзя править в JSON',
  'Unexpected field {field}': 'Неизвестное поле «{field}»',
  'Remove unexpected field {field}': 'Удалить неизвестное поле «{field}»',
  '{field} variant': 'Вариант поля «{field}»',
  'Select a variant': 'Выбери вариант',
  'Select a value': 'Выбери значение',
  'Raw JSON': 'Исходный JSON',
  'Unavailable value': 'Значение недоступно',
  'Missing key': 'Обязательное поле не заполнено.',
  'The value cannot be represented as JSON.':
    'Значение нельзя представить в JSON.',
  'The current value cannot be represented as JSON.':
    'Текущее значение нельзя представить в JSON.',
  'The current value could not be formatted as JSON.':
    'Не удалось отформатировать значение в JSON.',
  'The parsed value is not JSON-compatible.': 'Значение несовместимо с JSON.',
}

export const translateCandidateEditor = (
  locale: UiLocale,
  message: string
): string => {
  if (locale === 'en') return message
  if (Object.hasOwn(editorMessages, message)) {
    return editorMessages[message] ?? message
  }
  const pointer = /^(\/[^:]*): (.+)$/u.exec(message)
  if (pointer?.[1] && pointer[2]) {
    return `${pointer[1]}: ${translateCandidateEditor(locale, pointer[2])}`
  }
  const length =
    /^Expected a value with a length of at (least|most) (\d+)\b/u.exec(message)
  if (length) {
    if (length[1] === 'least' && length[2] === '1') return 'Заполни поле.'
    return length[1] === 'least'
      ? `Минимальная длина: ${length[2]}.`
      : `Максимальная длина: ${length[2]}.`
  }
  if (
    message.startsWith(
      'Expected a string with no leading or trailing whitespace'
    )
  ) {
    return 'Убери пробелы в начале и конце.'
  }
  return translateUi(locale, message)
}
