import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import { withCache } from './cache'
import config from './config'
import { UserVisibleError } from './errors'
import logger from './logger'
import { JsonCache } from './queries/helpers/json-cache'

jest.mock('./config', () => ({
  REDIS_CACHE_PREFIX: 'test',
  REDIS_HOST: 'redis',
  REDIS_CACHE_REQUEST_TIMEOUT: 1000,
  JSON_CACHE_READ_TIMEOUT: 1000,
  JSON_CACHE_LARGE_GENE_READ_TIMEOUT: 1000,
}))
jest.mock('./logger', () => ({ info: jest.fn(), warn: jest.fn() }))

type RedisCallback = (error: Error | null, reply?: unknown) => void
const mockRedisValues = new Map<string, string>()
let mockRedisUnavailable = false
jest.mock('ioredis', () => ({
  Redis: jest.fn(() => ({
    get: ([key]: [string], callback: RedisCallback) =>
      mockRedisUnavailable
        ? callback(new Error('Redis unavailable'))
        : callback(null, mockRedisValues.get(key) ?? null),
    set: ([key, value]: [string, string], callback: RedisCallback) => {
      mockRedisValues.set(key, value)
      callback(null, 'OK')
    },
    expire: (_: unknown, callback: RedisCallback) => callback(null, 1),
  })),
}))

const jsonCachePath = mkdtempSync(join(tmpdir(), 'json-cache-'))
config.JSON_CACHE_PATH = jsonCachePath

beforeEach(() => {
  jest.clearAllMocks()
  mockRedisValues.clear()
  mockRedisUnavailable = false
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('withCache with the JSON cache disabled', () => {
  test('ignores existing JSON cache entries', async () => {
    writeFileSync(
      join(jsonCachePath, 'test-gene-ENSG00000141510-GRCh38.json'),
      JSON.stringify({ gene_id: 'from the JSON cache' })
    )
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000141510' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000141510:GRCh38', {
      jsonCacheEnableAll: false,
      jsonCacheLargeGenes: false,
    })

    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000141510' })
    expect(fetchGene).toHaveBeenCalledTimes(1)
  })
})

describe('withCache with Redis', () => {
  test('leaves no timer running after a Redis lookup', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
    try {
      const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000136997' }))
      const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000136997:GRCh38', {
        jsonCacheEnableAll: false,
        jsonCacheLargeGenes: false,
      })

      await fetchGeneWithCache()
      await fetchGeneWithCache()
      await new Promise((resolve) => {
        setImmediate(resolve)
      })

      expect(jest.getTimerCount()).toBe(0)
    } finally {
      jest.useRealTimers()
    }
  })

  test('serves a fetched result from Redis on later calls', async () => {
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000157764' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000157764:GRCh38', {
      jsonCacheEnableAll: false,
      jsonCacheLargeGenes: false,
    })

    await fetchGeneWithCache()
    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000157764' })
    expect(fetchGene).toHaveBeenCalledTimes(1)
  })

  test('does not write a Redis entry for a lookup that finds nothing', async () => {
    const fetchGene = jest.fn(async () => null)
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG99999999999:GRCh38', {
      jsonCacheEnableAll: false,
      jsonCacheLargeGenes: false,
    })

    await expect(fetchGeneWithCache()).resolves.toBeNull()
    expect(mockRedisValues.has('test:gene:ENSG99999999999:GRCh38')).toBe(false)
  })

  test('fetches and replaces a Redis value that cannot be read', async () => {
    mockRedisValues.set('test:gene:ENSG00000164362:GRCh38', '{"gene_id":')
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000164362' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000164362:GRCh38', {
      jsonCacheEnableAll: false,
      jsonCacheLargeGenes: false,
    })

    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000164362' })
    expect(mockRedisValues.get('test:gene:ENSG00000164362:GRCh38')).toBe(
      JSON.stringify({ gene_id: 'ENSG00000164362' })
    )
  })

  test('fetches instead of serving a null already stored in Redis', async () => {
    mockRedisValues.set('test:gene:ENSG00000133703:GRCh38', 'null')
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000133703' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000133703:GRCh38', {
      jsonCacheEnableAll: false,
      jsonCacheLargeGenes: false,
    })

    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000133703' })
    expect(fetchGene).toHaveBeenCalledTimes(1)
  })
})

describe('withCache with the JSON cache behind Redis', () => {
  const writeJsonCacheEntry = (cacheKey: string, value: unknown) =>
    writeFileSync(
      join(jsonCachePath, `test-${cacheKey.replace(/:/g, '-')}.json`),
      JSON.stringify(value)
    )

  const withJsonCacheBehindRedis = (fetch: () => Promise<unknown>, cacheKey: string) =>
    withCache(fetch, () => cacheKey, {
      expiration: 604800,
      jsonCacheGenes: true,
      jsonCacheBehindRedis: true,
    })

  test('serves a Redis hit without reading the JSON cache', async () => {
    const cacheKey = 'variants:gnomad_r4:gene:ENSG00000141510'
    mockRedisValues.set(`test:${cacheKey}`, JSON.stringify({ servedFrom: 'redis' }))
    writeJsonCacheEntry(cacheKey, { servedFrom: 'json cache' })
    const jsonCacheGet = jest.spyOn(JsonCache.prototype, 'get')
    const fetchVariants = jest.fn(async () => ({ servedFrom: 'fetch' }))

    await expect(withJsonCacheBehindRedis(fetchVariants, cacheKey)()).resolves.toEqual({
      servedFrom: 'redis',
    })
    expect(jsonCacheGet).not.toHaveBeenCalled()
    expect(fetchVariants).not.toHaveBeenCalled()
  })

  test('serves a JSON cache entry on a Redis miss, and copies it into Redis', async () => {
    const cacheKey = 'variants:gnomad_r4:gene:ENSG00000012048'
    writeJsonCacheEntry(cacheKey, { servedFrom: 'json cache' })
    const fetchVariants = jest.fn(async () => ({ servedFrom: 'fetch' }))

    await expect(withJsonCacheBehindRedis(fetchVariants, cacheKey)()).resolves.toEqual({
      servedFrom: 'json cache',
    })
    expect(fetchVariants).not.toHaveBeenCalled()
    expect(mockRedisValues.get(`test:${cacheKey}`)).toBe(
      JSON.stringify({ servedFrom: 'json cache' })
    )
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'dataCacheLookup', servedFrom: 'jsonCache' })
    )
  })

  test('fetches when neither cache has the result, and writes it to both', async () => {
    const cacheKey = 'coverage:gnomad_r4:gene:ENSG00000139618'
    const jsonCacheSet = jest.spyOn(JsonCache.prototype, 'set')
    const fetchCoverage = jest.fn(async () => ({ exome: [], genome: [] }))
    const fetchCoverageWithCache = withJsonCacheBehindRedis(fetchCoverage, cacheKey)

    await fetchCoverageWithCache()
    await jsonCacheSet.mock.results[0].value
    expect(mockRedisValues.get(`test:${cacheKey}`)).toBe(JSON.stringify({ exome: [], genome: [] }))

    mockRedisValues.clear()
    await expect(fetchCoverageWithCache()).resolves.toEqual({ exome: [], genome: [] })
    expect(fetchCoverage).toHaveBeenCalledTimes(1)
  })

  test('fetches when the JSON cache entry cannot be read', async () => {
    const cacheKey = 'variants:gnomad_r4:gene:ENSG00000146648'
    writeFileSync(join(jsonCachePath, `test-${cacheKey.replace(/:/g, '-')}.json`), '{"servedFrom":')
    const fetchVariants = jest.fn(async () => ({ servedFrom: 'fetch' }))

    await expect(withJsonCacheBehindRedis(fetchVariants, cacheKey)()).resolves.toEqual({
      servedFrom: 'fetch',
    })
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(`Failed to read JSON cache entry test:${cacheKey}`)
    )
  })

  test('reads the JSON cache when Redis is unavailable', async () => {
    const cacheKey = 'variants:gnomad_r4:gene:ENSG00000157764'
    mockRedisUnavailable = true
    writeJsonCacheEntry(cacheKey, { servedFrom: 'json cache' })
    const fetchVariants = jest.fn(async () => ({ servedFrom: 'fetch' }))

    await expect(withJsonCacheBehindRedis(fetchVariants, cacheKey)()).resolves.toEqual({
      servedFrom: 'json cache',
    })
    expect(fetchVariants).not.toHaveBeenCalled()
  })

  test('keeps large genes on the JSON cache alone, out of Redis', async () => {
    const cacheKey = 'variants:gnomad_r4:gene:ENSG00000183091'
    const jsonCacheSet = jest.spyOn(JsonCache.prototype, 'set')
    const fetchVariants = jest.fn(async () => ({ servedFrom: 'fetch' }))
    const fetchVariantsWithCache = withCache(fetchVariants, () => cacheKey, {
      jsonCacheLargeGenes: true,
      jsonCacheGenes: true,
      jsonCacheBehindRedis: true,
    })

    await fetchVariantsWithCache()
    await jsonCacheSet.mock.results[0].value
    expect(mockRedisValues.has(`test:${cacheKey}`)).toBe(false)
  })

  test('ignores the JSON cache when JSON_CACHE_GENES is off', async () => {
    const cacheKey = 'variants:gnomad_r4:gene:ENSG00000171862'
    writeJsonCacheEntry(cacheKey, { servedFrom: 'json cache' })
    const fetchVariants = jest.fn(async () => ({ servedFrom: 'fetch' }))
    const fetchVariantsWithCache = withCache(fetchVariants, () => cacheKey, {
      jsonCacheGenes: false,
      jsonCacheBehindRedis: true,
    })

    await expect(fetchVariantsWithCache()).resolves.toEqual({ servedFrom: 'fetch' })
  })

  test('ignores the JSON cache for a query that has not opted in', async () => {
    const cacheKey = 'clinvar_variants:GRCh38:gene:ENSG00000171862'
    writeJsonCacheEntry(cacheKey, { servedFrom: 'json cache' })
    const fetchClinvarVariants = jest.fn(async () => ({ servedFrom: 'fetch' }))
    const fetchClinvarVariantsWithCache = withCache(fetchClinvarVariants, () => cacheKey, {
      jsonCacheGenes: true,
    })

    await expect(fetchClinvarVariantsWithCache()).resolves.toEqual({ servedFrom: 'fetch' })
  })
})

describe('withCache with the JSON cache enabled for large genes only', () => {
  test('ignores existing JSON cache entries for other genes', async () => {
    writeFileSync(
      join(jsonCachePath, 'test-gene-ENSG00000001626-GRCh38.json'),
      JSON.stringify({ gene_id: 'from the JSON cache' })
    )
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000001626' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000001626:GRCh38', {
      jsonCacheEnableAll: false,
      jsonCacheLargeGenes: true,
    })

    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000001626' })
    expect(fetchGene).toHaveBeenCalledTimes(1)
  })

  test('fetches a large gene once when it has no JSON cache entry, then serves it from the cache', async () => {
    const jsonCacheSet = jest.spyOn(JsonCache.prototype, 'set')
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000155657' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000155657:GRCh38', {
      jsonCacheLargeGenes: true,
    })

    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000155657' })
    await jsonCacheSet.mock.results[0].value
    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000155657' })
    expect(fetchGene).toHaveBeenCalledTimes(1)
  })

  test('rejects without fetching when the JSON cache entry for a large gene cannot be read', async () => {
    writeFileSync(join(jsonCachePath, 'test-gene-ENSG00000183091-GRCh38.json'), '{"gene_id":')
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000183091' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000183091:GRCh38', {
      jsonCacheLargeGenes: true,
    })

    await expect(fetchGeneWithCache()).rejects.toBeInstanceOf(UserVisibleError)
    expect(fetchGene).not.toHaveBeenCalled()
  })
})

describe('withCache with the JSON cache enabled for all genes', () => {
  test('serves a fetched result from the JSON cache on later calls', async () => {
    const jsonCacheSet = jest.spyOn(JsonCache.prototype, 'set')
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000169174' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000169174:GRCh38', {
      jsonCacheEnableAll: true,
    })

    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000169174' })
    await jsonCacheSet.mock.results[0].value
    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000169174' })
    expect(fetchGene).toHaveBeenCalledTimes(1)
  })

  test('returns the fetched result and logs when the JSON cache write fails', async () => {
    const jsonCacheSet = jest
      .spyOn(JsonCache.prototype, 'set')
      .mockRejectedValue(new Error('GCS unavailable'))
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000012048' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000012048:GRCh38', {
      jsonCacheEnableAll: true,
    })

    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000012048' })
    await expect(jsonCacheSet.mock.results[0].value).rejects.toThrow('GCS unavailable')
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to write JSON cache entry test:gene:ENSG00000012048:GRCh38')
    )
  })

  test('fetches and replaces a JSON cache entry that cannot be read', async () => {
    writeFileSync(join(jsonCachePath, 'test-gene-ENSG00000139618-GRCh38.json'), '{"gene_id":')
    const jsonCacheSet = jest.spyOn(JsonCache.prototype, 'set')
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000139618' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000139618:GRCh38', {
      jsonCacheEnableAll: true,
    })

    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000139618' })
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to read JSON cache entry test:gene:ENSG00000139618:GRCh38')
    )
    await jsonCacheSet.mock.results[0].value
    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000139618' })
    expect(fetchGene).toHaveBeenCalledTimes(1)
  })

  test('does not write a JSON cache entry for a lookup that finds nothing', async () => {
    const jsonCacheSet = jest.spyOn(JsonCache.prototype, 'set')
    const fetchGene = jest.fn(async () => null)
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG99999999999:GRCh38', {
      jsonCacheEnableAll: true,
    })

    await expect(fetchGeneWithCache()).resolves.toBeNull()
    expect(jsonCacheSet).not.toHaveBeenCalled()
  })

  test('fetches and replaces a JSON cache entry that holds null', async () => {
    writeFileSync(join(jsonCachePath, 'test-gene-ENSG00000146648-GRCh38.json'), 'null')
    const jsonCacheSet = jest.spyOn(JsonCache.prototype, 'set')
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000146648' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000146648:GRCh38', {
      jsonCacheEnableAll: true,
    })

    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000146648' })
    await jsonCacheSet.mock.results[0].value
    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000146648' })
    expect(fetchGene).toHaveBeenCalledTimes(1)
  })
})

describe('withCache when a JSON cache read does not finish', () => {
  const neverFinishes = () => new Promise<never>(() => {})

  beforeEach(() => {
    config.JSON_CACHE_READ_TIMEOUT = 20
    config.JSON_CACHE_LARGE_GENE_READ_TIMEOUT = 40
  })

  afterEach(() => {
    config.JSON_CACHE_READ_TIMEOUT = 1000
    config.JSON_CACHE_LARGE_GENE_READ_TIMEOUT = 1000
  })

  test('fetches the result after JSON_CACHE_READ_TIMEOUT', async () => {
    jest.spyOn(JsonCache.prototype, 'get').mockImplementation(neverFinishes)
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000141510' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000141510:GRCh38', {
      jsonCacheEnableAll: true,
    })

    await expect(fetchGeneWithCache()).resolves.toEqual({ gene_id: 'ENSG00000141510' })
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Timed out after 20 ms'))
  })

  test('rejects a large gene without fetching after JSON_CACHE_LARGE_GENE_READ_TIMEOUT', async () => {
    jest.spyOn(JsonCache.prototype, 'get').mockImplementation(neverFinishes)
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000155657' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000155657:GRCh38', {
      jsonCacheLargeGenes: true,
    })

    await expect(fetchGeneWithCache()).rejects.toBeInstanceOf(UserVisibleError)
    expect(fetchGene).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Timed out after 40 ms'))
  })
})

describe('withCache JSON cache writes', () => {
  const flushPromises = () =>
    new Promise((resolve) => {
      setImmediate(resolve)
    })

  test('skips a write while too many are pending, and writes again once one finishes', async () => {
    const finishWrites: Array<() => void> = []
    const jsonCacheSet = jest.spyOn(JsonCache.prototype, 'set').mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishWrites.push(resolve)
        })
    )
    const fetchGene = jest.fn(async (geneId: string) => ({ gene_id: geneId }))
    const fetchGeneWithCache = withCache(fetchGene, (geneId: string) => `gene:${geneId}:GRCh38`, {
      jsonCacheEnableAll: true,
    })

    for (let i = 1; i <= 9; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await fetchGeneWithCache(`ENSG0000090000${i}`)
    }
    expect(jsonCacheSet).toHaveBeenCalledTimes(8)
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Skipped writing JSON cache entry test:gene:ENSG00000900009:GRCh38')
    )

    finishWrites[0]()
    await flushPromises()
    await fetchGeneWithCache('ENSG00000900010')
    expect(jsonCacheSet).toHaveBeenCalledTimes(9)

    finishWrites.forEach((finishWrite) => finishWrite())
    await flushPromises()
  })
})

describe('withCache data cache lookup log', () => {
  const loggedDataCacheLookups = () =>
    jest
      .mocked(logger.info)
      .mock.calls.map(([entry]) => entry)
      .filter((entry) => entry?.event === 'dataCacheLookup')

  test('records a large gene fetched uncached, then served from the JSON cache', async () => {
    const jsonCacheSet = jest.spyOn(JsonCache.prototype, 'set')
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000154358' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000154358:GRCh38', {
      jsonCacheLargeGenes: true,
    })

    await fetchGeneWithCache()
    await jsonCacheSet.mock.results[0].value
    await fetchGeneWithCache()

    expect(loggedDataCacheLookups()).toEqual([
      expect.objectContaining({
        cacheKey: 'test:gene:ENSG00000154358:GRCh38',
        servedFrom: 'uncachedFetch',
        isLargeGene: true,
        durationMs: expect.any(Number),
      }),
      expect.objectContaining({
        cacheKey: 'test:gene:ENSG00000154358:GRCh38',
        servedFrom: 'jsonCache',
        isLargeGene: true,
        durationMs: expect.any(Number),
      }),
    ])
  })

  test('times the cache read and the uncached fetch separately', async () => {
    const fetchGene = jest.fn(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 60)
      })
      return { gene_id: 'ENSG00000141736' }
    })
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000141736:GRCh38', {
      jsonCacheEnableAll: true,
    })

    await fetchGeneWithCache()

    const [{ durationMs, cacheReadMs, uncachedFetchMs }] = loggedDataCacheLookups()
    expect(uncachedFetchMs).toBeGreaterThanOrEqual(50)
    expect(cacheReadMs).toBeLessThan(50)
    expect(cacheReadMs + uncachedFetchMs).toBeLessThanOrEqual(durationMs)
  })

  test('records a lookup that fails, and still rejects with its error', async () => {
    const fetchGene = jest.fn(async () => {
      throw new Error('Elasticsearch unavailable')
    })
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000105976:GRCh38', {
      jsonCacheEnableAll: false,
      jsonCacheLargeGenes: false,
    })

    await expect(fetchGeneWithCache()).rejects.toThrow('Elasticsearch unavailable')

    expect(loggedDataCacheLookups()).toEqual([
      expect.objectContaining({
        cacheKey: 'test:gene:ENSG00000105976:GRCh38',
        servedFrom: 'failed',
      }),
    ])
  })

  test('records an uncached fetch when the JSON cache is disabled', async () => {
    const fetchGene = jest.fn(async () => ({ gene_id: 'ENSG00000171862' }))
    const fetchGeneWithCache = withCache(fetchGene, () => 'gene:ENSG00000171862:GRCh38', {
      jsonCacheEnableAll: false,
      jsonCacheLargeGenes: false,
    })

    await fetchGeneWithCache()

    expect(loggedDataCacheLookups()).toEqual([
      expect.objectContaining({
        cacheKey: 'test:gene:ENSG00000171862:GRCh38',
        servedFrom: 'uncachedFetch',
        isLargeGene: false,
      }),
    ])
  })
})
