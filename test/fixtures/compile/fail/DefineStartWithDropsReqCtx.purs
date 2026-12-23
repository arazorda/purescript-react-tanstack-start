module DefineStartWithDropsReqCtx where

import Prelude

import TanStack.Start (RequestMiddleware, continue, createRequestMiddleware, defaultStartOptions, defineStartWith, noFunctionMiddleware, singleRequestMiddleware)
reqMw :: RequestMiddleware () ( reqId :: String )
reqMw = createRequestMiddleware { server: \{ next } -> continue (next { reqId: "r-1" }) }
bad = defineStartWith (defaultStartOptions { requestMiddleware = singleRequestMiddleware reqMw }) (\_ -> noFunctionMiddleware)
