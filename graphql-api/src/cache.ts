import { promisify } from 'util'

import { Redis } from 'ioredis'

import config from './config'
import { UserVisibleError } from './errors'
import logger from './logger'
import { JsonCache } from './queries/helpers/json-cache'
import largeGenes from './queries/helpers/large-genes'

type AsyncCacheFunction = (...args: any[]) => Promise<any>

type keyFunction = (...args: any[]) => string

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
    config.CACHE_REQUEST_TIMEOUT
  )
  setCacheValue = withTimeout(
    promisify(writeCacheDb.set).bind(writeCacheDb),
    config.CACHE_REQUEST_TIMEOUT
  )
  setCacheExpiration = withTimeout(
    promisify(writeCacheDb.expire).bind(writeCacheDb),
    config.CACHE_REQUEST_TIMEOUT
  )
} else {
  logger.warn('No redis configured for caching')
}

export const closeCache = async () => {
  if (config.REDIS_HOST) {
    await Promise.all([readCacheDb?.quit(), writeCacheDb?.quit()])
  }
}

let jsonCache: JsonCache<unknown> | undefined

const getJsonCache = (): JsonCache<unknown> => {
  if (!jsonCache) {
    jsonCache = new JsonCache(config.JSON_CACHE_PATH, config.JSON_CACHE_COMPRESSION)
  }
  return jsonCache
}

const isCacheableResult = (result: unknown) => result !== null && result !== undefined

const fetchWithJsonCache = async (
  cacheKey: string,
  fetchUncached: () => Promise<unknown>,
  { isTooLargeToFetchUncached }: { isTooLargeToFetchUncached: boolean }
) => {
  const sharedJsonCache = getJsonCache()
  try {
    const cachedResult = await sharedJsonCache.get(cacheKey)
    if (isCacheableResult(cachedResult)) {
      return cachedResult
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
    sharedJsonCache.set(cacheKey, result).catch((error) => {
      logger.warn(`Failed to write JSON cache entry ${cacheKey} (${error})`)
    })
  }

  return result
}

const fetchWithRedisCache = async (
  cacheKey: string,
  fetchUncached: () => Promise<unknown>,
  expiration: number
) => {
  let cachedResult = null
  try {
    // @ts-expect-error TS(2554) FIXME: Expected 0 arguments, but got 1.
    cachedResult = await fetchCacheValue([cacheKey])
  } catch (error) {
    logger.warn(`Failed to fetch cached value (${error})`)
  }
  if (cachedResult) {
    // @ts-expect-error TS(2554) FIXME: Expected 0 arguments, but got 1.
    setCacheExpiration([cacheKey, expiration]).catch(() => {})
    return JSON.parse(cachedResult)
  }

  const result = await fetchUncached()

  if (expiration) {
    // @ts-expect-error TS(2554) FIXME: Expected 0 arguments, but got 1.
    setCacheValue([cacheKey, JSON.stringify(result), 'EX', expiration]).catch((error) => {
      logger.warn(`Failed to cache value (${error})`)
    })
  }

  return result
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

  return async (...args: any[]) => {
    const unscopedCacheKey = keyFn(...args)
    const cacheKey = `${redisCachePrefix}:${unscopedCacheKey}`

    const isLargeGene = largeGenes.some((g) => cacheKey.includes(g))
    if (jsonCacheEnableAll || (jsonCacheLargeGenes && isLargeGene)) {
      return fetchWithJsonCache(cacheKey, () => fn(...args), {
        isTooLargeToFetchUncached: isLargeGene,
      })
    }

    return fetchWithRedisCache(cacheKey, () => fn(...args), expiration)
  }
}
