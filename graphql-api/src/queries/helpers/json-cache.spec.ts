import { mkdtempSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { gzipSync } from 'zlib'

import { beforeEach, describe, expect, jest, test } from '@jest/globals'

import logger from '../../logger'
import { JsonCache } from './json-cache'

jest.mock('../../logger', () => ({ info: jest.fn(), warn: jest.fn() }))
const mockGcsDownload = jest.fn<() => Promise<[Buffer]>>()
jest.mock('@google-cloud/storage', () => ({
  Storage: jest.fn(() => ({ bucket: () => ({ file: () => ({ download: mockGcsDownload }) }) })),
}))

const createTemporaryDirectory = () => mkdtempSync(join(tmpdir(), 'json-cache-'))

const createStorageError = (code: number, message: string) =>
  Object.assign(new Error(message), { code })

beforeEach(() => {
  jest.clearAllMocks()
})

describe('JsonCache on the local filesystem', () => {
  test('creates missing cache directories on the first write', async () => {
    const jsonCache = new JsonCache(join(createTemporaryDirectory(), 'not-yet-created', 'cache'))

    await jsonCache.set('gene:ENSG00000155657', { gene_id: 'ENSG00000155657' })

    await expect(jsonCache.get('gene:ENSG00000155657')).resolves.toEqual({
      gene_id: 'ENSG00000155657',
    })
  })

  test('reads back a gzip-compressed entry', async () => {
    const jsonCache = new JsonCache(createTemporaryDirectory(), true)

    await jsonCache.set('gene:ENSG00000012048', { gene_id: 'ENSG00000012048' })

    await expect(jsonCache.get('gene:ENSG00000012048')).resolves.toEqual({
      gene_id: 'ENSG00000012048',
    })
  })

  test('returns undefined without a warning for a key that was never written', async () => {
    const jsonCache = new JsonCache(createTemporaryDirectory())

    await expect(jsonCache.get('gene:ENSG00000154358')).resolves.toBeUndefined()
    expect(logger.warn).not.toHaveBeenCalled()
  })
})

describe('JsonCache file names', () => {
  test('stores ordinary keys under their existing file names', async () => {
    const directory = createTemporaryDirectory()
    const jsonCache = new JsonCache(directory, true)

    await jsonCache.set('production:gene:ENSG00000012048:GRCh38', { gene_id: 'ENSG00000012048' })

    expect(readdirSync(directory)).toEqual(['production-gene-ENSG00000012048-GRCh38.json.gz'])
  })

  test('keeps a key containing path segments inside the cache directory', async () => {
    const parentDirectory = createTemporaryDirectory()
    const jsonCache = new JsonCache(join(parentDirectory, 'cache'))

    await jsonCache.set('../outside', { gene_id: 'crafted' })

    expect(readdirSync(parentDirectory)).toEqual(['cache'])
  })
})

describe('JsonCache on GCS', () => {
  test('reads a gzip-compressed object', async () => {
    mockGcsDownload.mockResolvedValueOnce([
      gzipSync(JSON.stringify({ gene_id: 'ENSG00000012048' })),
    ])
    const jsonCache = new JsonCache('gs://json-cache-bucket/cache', true)

    await expect(jsonCache.get('gene:ENSG00000012048')).resolves.toEqual({
      gene_id: 'ENSG00000012048',
    })
  })

  test('returns undefined for an object that does not exist', async () => {
    mockGcsDownload.mockRejectedValueOnce(createStorageError(404, 'No such object'))
    const jsonCache = new JsonCache('gs://json-cache-bucket/cache')

    await expect(jsonCache.get('gene:ENSG00000154358')).resolves.toBeUndefined()
  })

  test('rejects on any other storage error', async () => {
    const permissionDenied = createStorageError(403, 'Permission denied')
    mockGcsDownload.mockRejectedValueOnce(permissionDenied)
    const jsonCache = new JsonCache('gs://json-cache-bucket/cache')

    await expect(jsonCache.get('gene:ENSG00000154358')).rejects.toBe(permissionDenied)
  })
})
