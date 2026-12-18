import React, { ReactNode, useState } from 'react'
import styled from 'styled-components'

import { Button } from '@gnomad/ui'

import { CheckboxInput } from './ChartStyles'
import { logButtonClick } from './analytics'
import InfoButton from './help/InfoButton'

const LoadOnRequestControls = styled.div`
  margin-bottom: 3rem;
`

const NotLoadedSpacer = styled.div`
  margin-bottom: 10rem;
`

const InPlaceOfSectionControls = styled.div`
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-height: 13rem;
  text-align: center;
`

const readAlwaysLoad = (storageKey: string): boolean => {
  try {
    return localStorage.getItem(storageKey) === 'true'
  } catch (error) {
    return false
  }
}

const saveAlwaysLoad = (storageKey: string, alwaysLoad: boolean) => {
  try {
    localStorage.setItem(storageKey, alwaysLoad.toString())
  } catch (error) {
    // Storage is unavailable, so the choice lasts only until the page unmounts.
  }
}

export type LoadOnRequestPlacement = 'aboveSection' | 'inPlaceOfSection'

export type LoadOnRequestConfig = {
  helpTopic: string
  loadOnceButtonId: string
  loadOnceLabel: string
  loadOnceAnalyticsLabel: string
  alwaysLoadCheckboxId: string
  alwaysLoadLabel: string
  alwaysLoadAnalyticsLabel: string
  alwaysLoadStorageKey: string
}

type LoadOnRequestProps = {
  config: LoadOnRequestConfig
  placement?: LoadOnRequestPlacement
  children: ReactNode
}

const LoadOnRequest = ({ config, placement = 'aboveSection', children }: LoadOnRequestProps) => {
  const [loadOnce, setLoadOnce] = useState<boolean>(false)
  const [alwaysLoad, setAlwaysLoad] = useState<boolean>(() =>
    readAlwaysLoad(config.alwaysLoadStorageKey)
  )

  const isLoaded = loadOnce || alwaysLoad

  const controls = (
    <>
      <InfoButton topic={config.helpTopic} />{' '}
      <Button
        id={config.loadOnceButtonId}
        disabled={loadOnce}
        onClick={() => {
          logButtonClick(config.loadOnceAnalyticsLabel)
          setLoadOnce(!loadOnce)
        }}
      >
        {config.loadOnceLabel}
      </Button>
      <div>
        <br />
        <label htmlFor={config.alwaysLoadCheckboxId}>
          <CheckboxInput
            id={config.alwaysLoadCheckboxId}
            checked={alwaysLoad}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
              if (e.target.checked) {
                logButtonClick(config.alwaysLoadAnalyticsLabel)
              }
              setAlwaysLoad(e.target.checked)
              saveAlwaysLoad(config.alwaysLoadStorageKey, e.target.checked)
              setLoadOnce(true)
            }}
          />
          {config.alwaysLoadLabel}
        </label>
      </div>
    </>
  )

  if (placement === 'inPlaceOfSection') {
    const inPlaceOfSectionControls = (
      <InPlaceOfSectionControls>
        <div>{controls}</div>
      </InPlaceOfSectionControls>
    )
    return <>{isLoaded ? children : inPlaceOfSectionControls}</>
  }

  return (
    <>
      <LoadOnRequestControls>{controls}</LoadOnRequestControls>
      {!isLoaded && <NotLoadedSpacer />}
      {isLoaded && children}
    </>
  )
}

export default LoadOnRequest
