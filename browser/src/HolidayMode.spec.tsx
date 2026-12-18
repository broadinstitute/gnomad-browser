import React from 'react'
import { beforeEach, describe, expect, jest, test } from '@jest/globals'
import { render, screen, fireEvent } from '@testing-library/react'

import HolidayModeLoadOnRequest, { isHolidayModeActive } from './HolidayMode'

describe('isHolidayModeActive', () => {
  test('turns on at 9pm Eastern on December 23, 2026', () => {
    expect(isHolidayModeActive(new Date('2026-12-24T01:59:59Z'), '')).toBe(false)
    expect(isHolidayModeActive(new Date('2026-12-24T02:00:00Z'), '')).toBe(true)
  })

  test('turns off at 8am Eastern on January 4, 2027', () => {
    expect(isHolidayModeActive(new Date('2027-01-04T12:59:59Z'), '')).toBe(true)
    expect(isHolidayModeActive(new Date('2027-01-04T13:00:00Z'), '')).toBe(false)
  })

  test('is forced on by the holidayMode=on URL parameter', () => {
    const outsideWindow = new Date('2026-12-17T12:00:00Z')
    expect(isHolidayModeActive(outsideWindow, '?holidayMode=on')).toBe(true)
    expect(isHolidayModeActive(outsideWindow, '?holidayMode=off')).toBe(false)
  })
})

const renderVariantsSection = (currentPageKey: string) => (
  <HolidayModeLoadOnRequest section="variants" currentPageKey={currentPageKey}>
    <div>Variants section</div>
  </HolidayModeLoadOnRequest>
)

describe('HolidayModeLoadOnRequest', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  test('renders the section without controls outside holiday mode', () => {
    render(renderVariantsSection('ENSG00000169174'))
    expect(screen.getByText('Variants section')).not.toBeNull()
    expect(screen.queryByText('Load variants once')).toBeNull()
  })

  test('asks again after loading once when the current page key changes', () => {
    jest.setSystemTime(new Date('2026-12-25T12:00:00Z'))
    const { rerender } = render(renderVariantsSection('ENSG00000169174'))
    expect(screen.queryByText('Variants section')).toBeNull()

    fireEvent.click(screen.getByText('Load variants once'))
    expect(screen.getByText('Variants section')).not.toBeNull()

    rerender(renderVariantsSection('ENSG00000139618'))
    expect(screen.queryByText('Variants section')).toBeNull()
  })

  test('keeps the section loaded when holiday mode starts after the section mounted', () => {
    const { rerender } = render(renderVariantsSection('ENSG00000169174'))
    expect(screen.getByText('Variants section')).not.toBeNull()

    jest.setSystemTime(new Date('2026-12-25T12:00:00Z'))
    rerender(renderVariantsSection('ENSG00000169174'))

    expect(screen.getByText('Variants section')).not.toBeNull()
    expect(screen.queryByText('Load variants once')).toBeNull()
  })
})
