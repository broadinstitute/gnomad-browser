import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

import { beforeEach, describe, expect, jest, test } from '@jest/globals'

import { JsonCache } from './json-cache'

jest.mock('../../logger', () => ({ info: jest.fn(), warn: jest.fn() }))

const createTemporaryDirectory = () => mkdtempSync(join(tmpdir(), 'json-cache-'))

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
})
