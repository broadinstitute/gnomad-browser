import { mkdtempSync, promises as fsPromises, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { gzipSync } from 'zlib'

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import { Storage } from '@google-cloud/storage'

import logger from '../../logger'
import { JsonCache } from './json-cache'

jest.mock('../../logger', () => ({ info: jest.fn(), warn: jest.fn() }))
const mockGcsDownload = jest.fn<() => Promise<[Buffer]>>()
const mockGcsSave = jest.fn<(data: Buffer | string, options: object) => Promise<void>>()
jest.mock('@google-cloud/storage', () => ({
  Storage: jest.fn(() => ({
    bucket: () => ({ file: () => ({ download: mockGcsDownload, save: mockGcsSave }) }),
  })),
}))

const createTemporaryDirectory = () => mkdtempSync(join(tmpdir(), 'json-cache-'))

const createStorageError = (code: number, message: string) =>
  Object.assign(new Error(message), { code })

beforeEach(() => {
  jest.clearAllMocks()
})

afterEach(() => {
  jest.restoreAllMocks()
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

  test('keeps the previous entry, and leaves no partial file, when a write fails partway', async () => {
    const directory = createTemporaryDirectory()
    const jsonCache = new JsonCache(directory)
    await jsonCache.set('gene:ENSG00000183091', { gene_id: 'ENSG00000183091', version: 1 })
    const writeFile = fsPromises.writeFile.bind(fsPromises)
    jest.spyOn(fsPromises, 'writeFile').mockImplementationOnce(async (path, data) => {
      await writeFile(path, String(data).slice(0, 10))
      throw new Error('No space left on device')
    })

    await expect(
      jsonCache.set('gene:ENSG00000183091', { gene_id: 'ENSG00000183091', version: 2 })
    ).rejects.toThrow('No space left on device')

    await expect(jsonCache.get('gene:ENSG00000183091')).resolves.toEqual({
      gene_id: 'ENSG00000183091',
      version: 1,
    })
    expect(readdirSync(directory)).toEqual(['gene-ENSG00000183091.json'])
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

  test('gives reads and writes their own GCS clients, each limited to its budget', () => {
    // eslint-disable-next-line no-new
    new JsonCache('gs://json-cache-bucket/cache', true, {
      readRequestTimeoutMs: 30000,
      writeRequestTimeoutMs: 60000,
    })

    expect(Storage).toHaveBeenCalledWith({
      timeout: 30000,
      retryOptions: { maxRetries: 1, totalTimeout: 30 },
    })
    expect(Storage).toHaveBeenCalledWith({ timeout: 60000, retryOptions: { maxRetries: 1 } })
  })

  test('writes an object in a single request with the write timeout', async () => {
    mockGcsSave.mockResolvedValueOnce()
    const jsonCache = new JsonCache('gs://json-cache-bucket/cache', true, {
      readRequestTimeoutMs: 30000,
      writeRequestTimeoutMs: 60000,
    })

    await jsonCache.set('gene:ENSG00000012048', { gene_id: 'ENSG00000012048' })

    expect(mockGcsSave).toHaveBeenCalledWith(expect.any(Buffer), {
      resumable: false,
      timeout: 60000,
    })
  })

  test('rejects on any other storage error', async () => {
    const permissionDenied = createStorageError(403, 'Permission denied')
    mockGcsDownload.mockRejectedValueOnce(permissionDenied)
    const jsonCache = new JsonCache('gs://json-cache-bucket/cache')

    await expect(jsonCache.get('gene:ENSG00000154358')).rejects.toBe(permissionDenied)
  })
})
