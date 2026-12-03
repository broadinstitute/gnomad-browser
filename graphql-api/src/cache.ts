import { promisify } from 'util'

import { Redis } from 'ioredis'

import config from './config'
import { UserVisibleError } from './errors'
import logger from './logger'
import { JsonCache } from './queries/helpers/json-cache'
import largeGenes from './queries/helpers/large-genes'
import { getRequestContext } from './request-context'

type AsyncCacheFunction = (...args: any[]) => Promise<any>

type keyFunction = (...args: any[]) => string

export type DataCacheLookupSource = 'redis' | 'jsonCache' | 'uncachedFetch'

type DataCacheLookupOutcome = DataCacheLookupSource | 'failed'

type WithCacheOptions = {
  expiration?: number
  jsonCacheEnableAll?: boolean
  jsonCacheLargeGenes?: boolean
}

let fetchCacheValue = () => Promise.resolve(null)
let setCacheValue = () => Promise.resolve()
let setCacheExpiration = () => Promise.resolve()

let readCacheDb: Redis | undefined
let writeCacheDb: Redis | undefined

if (config.REDIS_HOST) {
  if (config.REDIS_USE_SENTINEL) {
    readCacheDb = new Redis({
      sentinels: [{ host: config.REDIS_HOST, port: config.REDIS_PORT }],
      name: config.REDIS_GROUP_NAME,
      role: 'slave',
      db: 1,
    })

    writeCacheDb = new Redis({
      sentinels: [{ host: config.REDIS_HOST, port: config.REDIS_PORT }],
      name: config.REDIS_GROUP_NAME,
      db: 1,
    })
  } else {
    readCacheDb = new Redis({
      host: config.REDIS_HOST,
      port: config.REDIS_PORT,
      db: 1,
    })

    writeCacheDb = new Redis({
      host: config.REDIS_HOST,
      port: config.REDIS_PORT,
      db: 1,
    })
  }

  const withTimeout = (fn: any, timeout: any) => {
    return (...args: any[]) =>
      Promise.race([
        Promise.resolve(fn(...args)),
        new Promise((_resolve, reject) => {
          setTimeout(() => {
            reject(new Error('Timed out'))
          }, timeout)
        }),
      ])
  }

  fetchCacheValue = withTimeout(
    promisify(readCacheDb.get).bind(readCacheDb),
    config.REDIS_CACHE_REQUEST_TIMEOUT
  )
  setCacheValue = withTimeout(
    promisify(writeCacheDb.set).bind(writeCacheDb),
    config.REDIS_CACHE_REQUEST_TIMEOUT
  )
  setCacheExpiration = withTimeout(
    promisify(writeCacheDb.expire).bind(writeCacheDb),
    config.REDIS_CACHE_REQUEST_TIMEOUT
  )
} else {
  logger.warn('No redis configured for caching')
}

export const closeCache = async () => {
  if (config.REDIS_HOST) {
    await Promise.all([readCacheDb?.quit(), writeCacheDb?.quit()])
  }
}

// The longest read wait, so the GCS library cancels only downloads no request is still waiting for.
const JSON_CACHE_READ_REQUEST_TIMEOUT_MS = config.JSON_CACHE_LARGE_GENE_READ_TIMEOUT

const JSON_CACHE_WRITE_REQUEST_TIMEOUT_MS = 60_000

// Each pending write holds its whole serialised result in memory.
const MAX_PENDING_JSON_CACHE_WRITES = 8

let pendingJsonCacheWrites = 0

let jsonCache: JsonCache<unknown> | undefined

const getJsonCache = (): JsonCache<unknown> => {
  if (!jsonCache) {
    jsonCache = new JsonCache(config.JSON_CACHE_PATH, config.JSON_CACHE_COMPRESSION, {
      readRequestTimeoutMs: JSON_CACHE_READ_REQUEST_TIMEOUT_MS,
      writeRequestTimeoutMs: JSON_CACHE_WRITE_REQUEST_TIMEOUT_MS,
    })
  }
  return jsonCache
}

const writeJsonCacheInBackground = (
  sharedJsonCache: JsonCache<unknown>,
  cacheKey: string,
  result: unknown
) => {
  if (pendingJsonCacheWrites >= MAX_PENDING_JSON_CACHE_WRITES) {
    logger.warn(
      `Skipped writing JSON cache entry ${cacheKey}: ${pendingJsonCacheWrites} writes in progress`
    )
    return
  }
  pendingJsonCacheWrites += 1
  sharedJsonCache
    .set(cacheKey, result)
    .catch((error) => {
      logger.warn(`Failed to write JSON cache entry ${cacheKey} (${error})`)
    })
    .finally(() => {
      pendingJsonCacheWrites -= 1
    })
}

const isCacheableResult = (result: unknown) => result !== null && result !== undefined

const rejectAfterTimeout = <T>(promise: Promise<T>, timeoutMs: number): Promise<T> => {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${timeoutMs} ms`)), timeoutMs)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

const logDataCacheLookup = ({
  cacheKey,
  servedFrom,
  isLargeGene,
  durationMs,
  cacheReadMs,
  uncachedFetchMs,
}: {
  cacheKey: string
  servedFrom: DataCacheLookupOutcome
  isLargeGene: boolean
  durationMs: number
  cacheReadMs: number
  uncachedFetchMs: number | undefined
}) => {
  logger.info({
    requestId: getRequestContext()?.requestId,
    event: 'dataCacheLookup',
    cacheKey,
    servedFrom,
    isLargeGene,
    durationMs,
    cacheReadMs,
    uncachedFetchMs,
  })
}

const fetchWithJsonCache = async (
  cacheKey: string,
  fetchUncached: () => Promise<unknown>,
  { isTooLargeToFetchUncached }: { isTooLargeToFetchUncached: boolean }
): Promise<{ result: unknown; servedFrom: DataCacheLookupSource }> => {
  const sharedJsonCache = getJsonCache()
  try {
    // The GCS client's budget covers only the download; this also bounds decompression and parsing.
    const cachedResult = await rejectAfterTimeout(
      sharedJsonCache.get(cacheKey),
      isTooLargeToFetchUncached
        ? config.JSON_CACHE_LARGE_GENE_READ_TIMEOUT
        : config.JSON_CACHE_READ_TIMEOUT
    )
    if (isCacheableResult(cachedResult)) {
      return { result: cachedResult, servedFrom: 'jsonCache' }
    }
  } catch (error) {
    logger.warn(`Failed to read JSON cache entry ${cacheKey} (${error})`)
    if (isTooLargeToFetchUncached) {
      throw new UserVisibleError(
        'Data for this gene is too large to load without the cache, which is unavailable. Try again later.'
      )
    }
  }

  const result = await fetchUncached()

  if (isCacheableResult(result)) {
    writeJsonCacheInBackground(sharedJsonCache, cacheKey, result)
  }

  return { result, servedFrom: 'uncachedFetch' }
}

const fetchWithRedisCache = async (
  cacheKey: string,
  fetchUncached: () => Promise<unknown>,
  expiration: number
): Promise<{ result: unknown; servedFrom: DataCacheLookupSource }> => {
  let cachedResult = null
  try {
    // @ts-expect-error TS(2554) FIXME: Expected 0 arguments, but got 1.
    cachedResult = await fetchCacheValue([cacheKey])
  } catch (error) {
    logger.warn(`Failed to fetch cached value (${error})`)
  }
  const parsedCachedResult = cachedResult ? JSON.parse(cachedResult) : null
  if (isCacheableResult(parsedCachedResult)) {
    // @ts-expect-error TS(2554) FIXME: Expected 0 arguments, but got 1.
    setCacheExpiration([cacheKey, expiration]).catch(() => {})
    return { result: parsedCachedResult, servedFrom: 'redis' }
  }

  const result = await fetchUncached()

  if (expiration && isCacheableResult(result)) {
    // @ts-expect-error TS(2554) FIXME: Expected 0 arguments, but got 1.
    setCacheValue([cacheKey, JSON.stringify(result), 'EX', expiration]).catch((error) => {
      logger.warn(`Failed to cache value (${error})`)
    })
  }

  return { result, servedFrom: 'uncachedFetch' }
}

export const withCache = (
  fn: AsyncCacheFunction,
  keyFn: keyFunction,
  options: WithCacheOptions = {}
) => {
  const {
    expiration = 3600,
    jsonCacheLargeGenes = config.JSON_CACHE_LARGE_GENES,
    jsonCacheEnableAll = config.JSON_CACHE_ENABLE_ALL,
  } = options

  const redisCachePrefix = config.REDIS_CACHE_PREFIX

  return async (...args: any[]): ReturnType<AsyncCacheFunction> => {
    const unscopedCacheKey = keyFn(...args)
    const cacheKey = `${redisCachePrefix}:${unscopedCacheKey}`
    const startedAt = performance.now()
    const isLargeGene = largeGenes.some((g) => cacheKey.includes(g))
    let uncachedFetchStartedAt: number | undefined
    let uncachedFetchMs: number | undefined
    const fetchUncached = async () => {
      uncachedFetchStartedAt = performance.now()
      try {
        return await fn(...args)
      } finally {
        uncachedFetchMs = performance.now() - uncachedFetchStartedAt
      }
    }

    let outcome: DataCacheLookupOutcome = 'failed'
    try {
      const { result, servedFrom } =
        jsonCacheEnableAll || (jsonCacheLargeGenes && isLargeGene)
          ? await fetchWithJsonCache(cacheKey, fetchUncached, {
              isTooLargeToFetchUncached: isLargeGene,
            })
          : await fetchWithRedisCache(cacheKey, fetchUncached, expiration)
      outcome = servedFrom
      return result
    } finally {
      const finishedAt = performance.now()
      logDataCacheLookup({
        cacheKey,
        servedFrom: outcome,
        isLargeGene,
        durationMs: finishedAt - startedAt,
        cacheReadMs: (uncachedFetchStartedAt ?? finishedAt) - startedAt,
        uncachedFetchMs,
      })
    }
  }
}
