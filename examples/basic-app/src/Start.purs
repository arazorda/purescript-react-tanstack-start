module Start (startOptions, globalHeaderMiddleware) where

import Prelude

import Data.Maybe (Maybe(..))
import TanStack.Router (SSRMode(..))
import TanStack.Start (CompiledStartOptions, RequestMiddleware, continue, createRequestMiddleware, defaultStartOptions, defineStartOptions, setResponseHeader, singleRequestMiddleware)

globalHeaderMiddleware :: RequestMiddleware () ( globalMw :: Boolean )
globalHeaderMiddleware =
  createRequestMiddleware
    { server: \{ next } -> do
        setResponseHeader "x-global-start-mw" "active"
        continue (next { globalMw: true })
    }

startOptions :: CompiledStartOptions
startOptions = defineStartOptions
  ( defaultStartOptions
      { defaultSsr = ModeSSRFull
      , requestMiddleware = Just (singleRequestMiddleware globalHeaderMiddleware)
      }
  )
