module Start (startOptions, startContext, globalHeaderMiddleware) where

import Prelude

import TanStack.Router (SSRMode(..))
import TanStack.Start (CompiledStartOptions, RequestMiddleware, StartContext, continue, createRequestMiddleware, defaultStartOptions, defineStart, setResponseHeader, singleRequestMiddleware)

globalHeaderMiddleware :: RequestMiddleware () ( globalMw :: Boolean )
globalHeaderMiddleware =
  createRequestMiddleware
    { server: \{ next } -> do
        setResponseHeader "x-global-start-mw" "active"
        continue (next { globalMw: true })
    }

start :: { options :: CompiledStartOptions, context :: StartContext ( globalMw :: Boolean ) ( globalMw :: Boolean ) }
start = defineStart
  ( defaultStartOptions
      { defaultSsr = ModeSSRFull
      , requestMiddleware = singleRequestMiddleware globalHeaderMiddleware
      }
  )

startOptions :: CompiledStartOptions
startOptions = start.options

startContext :: StartContext ( globalMw :: Boolean ) ( globalMw :: Boolean )
startContext = start.context
