import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import { withCache } from './cache'
import config from './config'
import logger from './logger'
import { JsonCache } from './queries/helpers/json-cache'

jest.mock('./config', () => ({ REDIS_CACHE_PREFIX: 'test' }))
jest.mock('./logger', () => ({ info: jest.fn(), warn: jest.fn() }))

const jsonCachePath = mkdtempSync(join(tmpdir(), 'json-cache-'))
config.JSON_CACHE_PATH = jsonCachePath

beforeEach(() => {
  jest.clearAllMocks()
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
})

describe('withCache with the JSON cache enabled for all genes', () => {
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
})
