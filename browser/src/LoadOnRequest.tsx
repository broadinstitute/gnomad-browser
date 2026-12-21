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
  children: ReactNode
}

const LoadOnRequest = ({ config, children }: LoadOnRequestProps) => {
  const [loadOnce, setLoadOnce] = useState<boolean>(false)
  const [alwaysLoad, setAlwaysLoad] = useState<boolean>(() =>
    readAlwaysLoad(config.alwaysLoadStorageKey)
  )

  return (
    <>
      <LoadOnRequestControls>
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
        </div>
      </LoadOnRequestControls>
      {!loadOnce && !alwaysLoad && <NotLoadedSpacer />}
      {(loadOnce || alwaysLoad) && children}
    </>
  )
}

export default LoadOnRequest
