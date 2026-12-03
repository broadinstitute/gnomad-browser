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

  test.each(['gs://json-cache-bucket', 'gs://json-cache-bucket/'])(
    'rejects JSON_CACHE_PATH %s, which has no folder',
    async (jsonCachePath) => {
      await expect(
        loadConfigWithEnv({ JSON_CACHE_LARGE_GENES: 'true', JSON_CACHE_PATH: jsonCachePath })
      ).rejects.toThrow('JSON_CACHE_PATH must name a folder in its bucket')
    }
  )

  test('rejects JSON_CACHE_ENABLE_ALL together with JSON_CACHE_GENES', async () => {
    await expect(
      loadConfigWithEnv({
        JSON_CACHE_ENABLE_ALL: 'true',
        JSON_CACHE_GENES: 'true',
        JSON_CACHE_PATH: 'gs://bucket/cache',
      })
    ).rejects.toThrow('JSON_CACHE_ENABLE_ALL and JSON_CACHE_GENES cannot both be set')
  })

  test('rejects JSON_CACHE_GENES without JSON_CACHE_LARGE_GENES', async () => {
    await expect(
      loadConfigWithEnv({ JSON_CACHE_GENES: 'true', JSON_CACHE_PATH: 'gs://bucket/cache' })
    ).rejects.toThrow('JSON_CACHE_GENES requires JSON_CACHE_LARGE_GENES')
  })

  test('accepts JSON_CACHE_LARGE_GENES together with JSON_CACHE_GENES', async () => {
    await expect(
      loadConfigWithEnv({
        JSON_CACHE_LARGE_GENES: 'true',
        JSON_CACHE_GENES: 'true',
        JSON_CACHE_PATH: 'gs://bucket/cache',
      })
    ).resolves.toBeUndefined()
  })

  test('accepts a JSON cache flag with JSON_CACHE_PATH', async () => {
    await expect(
      loadConfigWithEnv({ JSON_CACHE_LARGE_GENES: 'true', JSON_CACHE_PATH: 'gs://bucket/cache' })
    ).resolves.toBeUndefined()
  })
})
