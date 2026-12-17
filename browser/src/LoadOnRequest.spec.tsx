import React from 'react'
import { beforeEach, describe, expect, test } from '@jest/globals'
import { render, screen, fireEvent } from '@testing-library/react'

import LoadOnRequest, { LoadOnRequestConfig } from './LoadOnRequest'

const config: LoadOnRequestConfig = {
  helpTopic: 'example-topic',
  loadOnceButtonId: 'load-example-once',
  loadOnceLabel: 'Load example',
  loadOnceAnalyticsLabel: 'User loaded example once',
  alwaysLoadCheckboxId: 'always-load-example',
  alwaysLoadLabel: 'Always load example',
  alwaysLoadAnalyticsLabel: 'User toggled option to always load example on',
  alwaysLoadStorageKey: 'alwaysLoadExample',
}

const renderExample = () =>
  render(
    <LoadOnRequest config={config}>
      <div>Expensive section</div>
    </LoadOnRequest>
  )

describe('LoadOnRequest', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  test('renders children only after the "load once" button is clicked', () => {
    renderExample()
    expect(screen.queryByText('Expensive section')).toBeNull()

    fireEvent.click(screen.getByText('Load example'))

    expect(screen.getByText('Expensive section')).not.toBeNull()
    expect(localStorage.getItem('alwaysLoadExample')).toBe('false')
  })

  test('renders children immediately when "always load" is already stored as true', () => {
    localStorage.setItem('alwaysLoadExample', 'true')
    renderExample()
    expect(screen.getByText('Expensive section')).not.toBeNull()
  })

  test('renders children and stores "always load" as true when the "always load" checkbox is toggled on', () => {
    renderExample()

    fireEvent.click(screen.getByRole('checkbox'))

    expect(screen.getByText('Expensive section')).not.toBeNull()
    expect(localStorage.getItem('alwaysLoadExample')).toBe('true')
  })
})
