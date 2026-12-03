import { afterEach, describe, expect, jest, test } from '@jest/globals'

const originalEnv = process.env

afterEach(() => {
  process.env = originalEnv
})

const loadConfigWithEnv = (env: Record<string, string>) => {
  process.env = { ELASTICSEARCH_URL: 'http://elasticsearch:9200', ...env }
  return jest.isolateModulesAsync(async () => {
    await import('./config')
  })
}

describe('config', () => {
  test.each(['JSON_CACHE_LARGE_GENES', 'JSON_CACHE_ENABLE_ALL', 'JSON_CACHE_GENES'])(
    'rejects %s without JSON_CACHE_PATH',
    async (jsonCacheFlag) => {
      await expect(loadConfigWithEnv({ [jsonCacheFlag]: 'true' })).rejects.toThrow(
        'JSON_CACHE_PATH is required'
      )
    }
  )

  test('accepts a JSON cache flag with JSON_CACHE_PATH', async () => {
    await expect(
      loadConfigWithEnv({ JSON_CACHE_LARGE_GENES: 'true', JSON_CACHE_PATH: 'gs://bucket/cache' })
    ).resolves.toBeUndefined()
  })
})
