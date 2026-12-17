import React, { ReactNode, useEffect, useState } from 'react'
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
  const [alwaysLoad, setAlwaysLoad] = useState<boolean>(
    () => localStorage.getItem(config.alwaysLoadStorageKey) === 'true'
  )

  useEffect(() => {
    localStorage.setItem(config.alwaysLoadStorageKey, alwaysLoad.toString())
  }, [config.alwaysLoadStorageKey, alwaysLoad])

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
