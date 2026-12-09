import { randomUUID } from 'crypto'
import { promises as fs } from 'fs'
import { join, dirname } from 'path'
import { gzip, gunzip } from 'zlib'
import { promisify } from 'util'

import { Storage, Bucket, File } from '@google-cloud/storage'

import logger from '../../logger'

const GCS_NOT_FOUND_STATUS = 404

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

async function createDirectoryIfNotExists(path: string): Promise<void> {
  try {
    await fs.mkdir(path, { recursive: true })
  } catch (error) {
    const err = error as NodeJS.ErrnoException
    if (err.code !== 'EEXIST') {
      throw error
    }
  }
}

export async function writeJsonToFile(
  obj: any,
  path: string,
  useCompression = false
): Promise<void> {
  // Readers must never see a partly written file, so write beside it and rename into place.
  const temporaryPath = `${path}.${randomUUID()}.tmp`
  try {
    await createDirectoryIfNotExists(dirname(path))
    const jsonString = JSON.stringify(obj)

    if (useCompression) {
      const compressedData = await gzipAsync(jsonString)
      await fs.writeFile(temporaryPath, compressedData)
    } else {
      await fs.writeFile(temporaryPath, jsonString, 'utf8')
    }
    await fs.rename(temporaryPath, path)
  } catch (err) {
    await fs.rm(temporaryPath, { force: true })
    logger.warn(`Error writing JSON to file: ${err}`)
    throw err
  }
}

export async function readJsonFromFile<T>(
  path: string,
  useCompression = false
): Promise<T | undefined> {
  try {
    if (useCompression) {
      const data = await fs.readFile(path)
      const decompressedContents = await gunzipAsync(data)
      return JSON.parse(decompressedContents.toString('utf8')) as T
    }
    const data = await fs.readFile(path, 'utf8')
    return JSON.parse(data) as T
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined
    }
    logger.warn(`Error reading JSON to file: ${err}`)
    throw err
  }
}

export async function writeJsonToFileGcs(
  obj: any,
  bucket: Bucket,
  path: string,
  useCompression = false,
  timeoutMs: number | undefined = undefined
): Promise<void> {
  const file = bucket.file(path)
  const data = JSON.stringify(obj)
  // The default resumable upload sets no request timeout; a single-request upload honours one.
  const saveOptions =
    timeoutMs === undefined ? { resumable: false } : { resumable: false, timeout: timeoutMs }

  if (useCompression) {
    const compressedData = await gzipAsync(data)
    await file.save(compressedData, saveOptions)
  } else {
    await file.save(data, saveOptions)
  }
}

const downloadIfExists = async (file: File): Promise<Buffer | undefined> => {
  try {
    const [contents] = await file.download()
    return contents
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === GCS_NOT_FOUND_STATUS) {
      return undefined
    }
    throw error
  }
}

export async function readJsonFromFileGcs<T>(
  path: string,
  bucket: Bucket,
  useCompression = false
): Promise<T | undefined> {
  const maybeCompressedContents = await downloadIfExists(bucket.file(path))
  if (maybeCompressedContents === undefined) {
    return undefined
  }
  if (useCompression) {
    const contents = await gunzipAsync(maybeCompressedContents)
    return JSON.parse(contents.toString('utf-8'))
  }
  return JSON.parse(maybeCompressedContents.toString('utf-8'))
}

function extractBucketName(gcsPath: string): string | null {
  const regex = /^gs:\/\/([^/]+)\/?.*$/
  const match = gcsPath.match(regex)

  if (match && match[1]) {
    return match[1]
  }
  return null
}

function extractGcsPath(gcsUrl: string): string | null {
  const regex = /^gs:\/\/[^/]+\/(.+)$/
  const match = gcsUrl.match(regex)

  if (match && match[1]) {
    return match[1]
  }
  return null
}

export type JsonCacheGcsRequestBudget = {
  readRequestTimeoutMs: number
  writeRequestTimeoutMs: number
}

export class JsonCache<T> {
  // If gs:// in the path, will use GCS. If not, use local directory.
  private json_cache_path: string

  private bucketName: string | null

  private readBucket?: Bucket

  private writeBucket?: Bucket

  private writeRequestTimeoutMs?: number

  private useCompression = false

  filePathFromCacheKey(key: string): string {
    const gzipExt = this.useCompression ? '.gz' : ''
    const fileName = `${encodeURIComponent(key.replace(/:/g, '-'))}.json${gzipExt}`
    return join(this.json_cache_path, fileName)
  }

  constructor(
    json_cache_path: string,
    compression = false,
    gcsRequestBudget: JsonCacheGcsRequestBudget | undefined = undefined
  ) {
    this.json_cache_path = json_cache_path

    this.bucketName = extractBucketName(json_cache_path)

    this.useCompression = compression

    if (this.bucketName) {
      const gcsPath = extractGcsPath(json_cache_path)

      if (!gcsPath) {
        throw new Error('Could not determine gcs path even though using bucket')
      } else {
        this.json_cache_path = gcsPath
      }

      // The GCS library applies a timeout and retries to every request of a client, so reads and
      // writes each get their own client.
      const readStorage = gcsRequestBudget
        ? new Storage({
            timeout: gcsRequestBudget.readRequestTimeoutMs,
            retryOptions: {
              maxRetries: 1,
              totalTimeout: Math.ceil(gcsRequestBudget.readRequestTimeoutMs / 1000),
            },
          })
        : new Storage()
      const writeStorage = gcsRequestBudget
        ? new Storage({
            timeout: gcsRequestBudget.writeRequestTimeoutMs,
            retryOptions: { maxRetries: 1 },
          })
        : new Storage()
      this.readBucket = readStorage.bucket(this.bucketName)
      this.writeBucket = writeStorage.bucket(this.bucketName)
      this.writeRequestTimeoutMs = gcsRequestBudget?.writeRequestTimeoutMs
    }
  }

  async set(key: string, value: T): Promise<void> {
    logger.info(`Cache insert ${key}`)
    const filePath = this.filePathFromCacheKey(key)

    if (this.writeBucket) {
      await writeJsonToFileGcs(
        value,
        this.writeBucket,
        filePath,
        this.useCompression,
        this.writeRequestTimeoutMs
      )
    } else {
      await writeJsonToFile(value, filePath, this.useCompression)
    }
  }

  async get(key: string): Promise<T | undefined> {
    const filePath = this.filePathFromCacheKey(key)
    return this.readBucket
      ? readJsonFromFileGcs<T>(filePath, this.readBucket, this.useCompression)
      : readJsonFromFile<T>(filePath, this.useCompression)
  }
}
