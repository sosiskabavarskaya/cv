import * as React from 'react'

export type SchemaEditorTranslation = (message: string) => string

const originalMessage: SchemaEditorTranslation = (message) => message
export const EditorTranslationContext =
  React.createContext<SchemaEditorTranslation>(originalMessage)

export const useEditorText = () => {
  const translate = React.useContext(EditorTranslationContext)
  return (
    message: string,
    values?: Readonly<Record<string, string | number>>
  ): string => {
    const text = translate(message)
    return values === undefined
      ? text
      : text.replace(/\{(\w+)\}/gu, (placeholder, key: string) =>
          Object.hasOwn(values, key) ? String(values[key]) : placeholder
        )
  }
}
