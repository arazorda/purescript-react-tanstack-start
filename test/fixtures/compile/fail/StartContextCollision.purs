module StartContextCollision where

import Prelude

import TanStack.Start (FunctionMiddleware, RequestMiddleware, continue, createFunctionMiddleware, createRequestMiddleware, defaultStartOptions, defineStart, singleMiddleware, singleRequestMiddleware)
reqMw :: RequestMiddleware () ( tag :: String )
reqMw = createRequestMiddleware { server: \{ next } -> continue (next { tag: "a" }) }
fnMw :: FunctionMiddleware () ( tag :: Int )
fnMw = createFunctionMiddleware { server: \{ next } -> continue (next { tag: 1 }) }
bad = defineStart (defaultStartOptions { requestMiddleware = singleRequestMiddleware reqMw, functionMiddleware = singleMiddleware fnMw })
