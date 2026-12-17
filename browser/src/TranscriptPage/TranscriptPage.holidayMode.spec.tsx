import React from 'react'
import { describe, expect, jest, test } from '@jest/globals'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

import { mockQueries } from '../../../tests/__helpers__/queries'
import Query, { BaseQuery } from '../Query'

import transcriptFactory from '../__factories__/Transcript'

import TranscriptPage from './TranscriptPage'

jest.mock('../Query', () => {
  const originalModule = jest.requireActual('../Query')

  return {
    __esModule: true,
    ...(originalModule as object),
    default: jest.fn(),
    BaseQuery: jest.fn(),
  }
})

const {
  resetMockApiCalls,
  resetMockApiResponses,
  simulateApiResponse,
  setMockApiResponses,
  mockApiCalls,
} = mockQueries()

beforeEach(() => {
  Query.mockImplementation(
    jest.fn(({ children, operationName, variables, query }) =>
      simulateApiResponse('Query', query, children, operationName, variables)
    )
  )
  ;(BaseQuery as any).mockImplementation(
    jest.fn(({ children, operationName, variables, query }) =>
      simulateApiResponse('BaseQuery', query, children, operationName, variables)
    )
  )
})

afterEach(() => {
  resetMockApiCalls()
  resetMockApiResponses()
})

describe('transcript page during holiday mode', () => {
  test('queries coverage and variants only after their "load once" buttons are clicked', async () => {
    jest.setSystemTime(new Date('2026-12-25T12:00:00Z'))
    const transcript = transcriptFactory.build()
    setMockApiResponses({
      TranscriptCoverage: () => ({ transcript: { coverage: {} } }),
      VariantsInTranscript: () => ({
        meta: { clinvar_release_date: '2022-10-31' },
        transcript: { variants: [], clinvar_variants: [] },
      }),
    })
    const queriedOperationNames = () => mockApiCalls().map(({ operationName }) => operationName)

    render(
      <MemoryRouter>
        <TranscriptPage datasetId="gnomad_r4" transcript={transcript} />
      </MemoryRouter>
    )
    expect(queriedOperationNames()).not.toContain('TranscriptCoverage')
    expect(queriedOperationNames()).not.toContain('VariantsInTranscript')

    await userEvent.click(screen.getByText('Load coverage once'))
    expect(queriedOperationNames()).toContain('TranscriptCoverage')
    expect(queriedOperationNames()).not.toContain('VariantsInTranscript')

    await userEvent.click(screen.getByText('Load variants once'))
    expect(queriedOperationNames()).toContain('VariantsInTranscript')
  })
})
