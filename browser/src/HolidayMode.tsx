import React, { ReactNode, useState } from 'react'

import LoadOnRequest, { LoadOnRequestConfig } from './LoadOnRequest'

type HolidayModeWindow = {
  start: string
  end: string
}

const HOLIDAY_MODE_WINDOWS: HolidayModeWindow[] = [
  {
    start: '2026-12-23T21:00:00-05:00', // 9pm Eastern, Wednesday, Dec 23, 2026
    end: '2027-01-04T08:00:00-05:00', // 8am Eastern, Monday, Jan 4, 2027
  },
]

export const isHolidayModeActive = (now: Date, search: string): boolean => {
  if (new URLSearchParams(search).get('holidayMode') === 'on') {
    return true
  }
  const nowMs = now.getTime()
  return HOLIDAY_MODE_WINDOWS.some(
    ({ start, end }) => Date.parse(start) <= nowMs && nowMs < Date.parse(end)
  )
}

const isHolidayModeActiveNow = () => isHolidayModeActive(new Date(), window.location.search)

// Read once per mount so a window boundary passing mid-visit does not unmount loaded sections.
export const useIsHolidayModeActiveOnMount = () => useState(isHolidayModeActiveNow)[0]

export type HolidayModeSection = 'coverage' | 'variants'

const loadOnRequestConfigs: Record<HolidayModeSection, LoadOnRequestConfig> = {
  coverage: {
    helpTopic: 'holiday-mode',
    loadOnceButtonId: 'load-coverage-once',
    loadOnceLabel: 'Load coverage once',
    loadOnceAnalyticsLabel: 'User loaded coverage once during holiday mode',
    alwaysLoadCheckboxId: 'always-load-coverage',
    alwaysLoadLabel: 'Always load coverage',
    alwaysLoadAnalyticsLabel: 'User toggled option to always load coverage on during holiday mode',
    alwaysLoadStorageKey: 'alwaysLoadCoverageDuringHolidayMode',
  },
  variants: {
    helpTopic: 'holiday-mode',
    loadOnceButtonId: 'load-variants-once',
    loadOnceLabel: 'Load variants once',
    loadOnceAnalyticsLabel: 'User loaded variants once during holiday mode',
    alwaysLoadCheckboxId: 'always-load-variants',
    alwaysLoadLabel: 'Always load variants',
    alwaysLoadAnalyticsLabel: 'User toggled option to always load variants on during holiday mode',
    alwaysLoadStorageKey: 'alwaysLoadVariantsDuringHolidayMode',
  },
}

type HolidayModeLoadOnRequestProps = {
  section: HolidayModeSection
  currentPageKey: string
  children: ReactNode
}

const HolidayModeLoadOnRequest = ({
  section,
  currentPageKey,
  children,
}: HolidayModeLoadOnRequestProps) => {
  const isHolidayModeActiveOnMount = useIsHolidayModeActiveOnMount()
  if (!isHolidayModeActiveOnMount) {
    return <>{children}</>
  }
  return (
    <LoadOnRequest
      key={currentPageKey}
      config={loadOnRequestConfigs[section]}
      placement="inPlaceOfSection"
    >
      {children}
    </LoadOnRequest>
  )
}

export default HolidayModeLoadOnRequest
