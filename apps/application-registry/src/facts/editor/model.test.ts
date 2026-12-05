import { expect, test } from 'bun:test'
import { verifyFactsReleaseBundle } from '@cv/facts-release'
import * as BrowserCrypto from '@effect/platform-browser/BrowserCrypto'
import { Effect } from 'effect'
import { compileCandidateDraft, makeCandidateDraft } from './model'

test('a candidate draft becomes a verified facts release and can be reopened for editing', async () => {
  const identity = {
    kind: 'identity',
    name: 'Тестовый кандидат',
    facts: [{ text: 'Разработал интерфейс для обработки заявок.' }],
    languages: [],
  }
  const release = await Effect.gen(function* () {
    const draft = { ...makeCandidateDraft(), identity }
    const { bytes } = yield* compileCandidateDraft(draft, 'ru', null)
    return yield* verifyFactsReleaseBundle(bytes)
  }).pipe(Effect.provide(BrowserCrypto.layer), Effect.runPromise)

  expect(release.catalogues[0]?.locale).toBe('ru')
  expect(makeCandidateDraft(release.catalogues[0]).identity).toEqual(identity)
})
