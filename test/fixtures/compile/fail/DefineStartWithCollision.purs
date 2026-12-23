module DefineStartWithCollision where

import Prelude

import TanStack.Start (FunctionMiddleware, RequestMiddleware, continue, createFunctionMiddleware, createRequestMiddleware, defaultStartOptions, defineStartWith, singleMiddleware, singleRequestMiddleware)
reqMw :: RequestMiddleware () ( reqId :: String )
reqMw = createRequestMiddleware { server: \{ next } -> continue (next { reqId: "r-1" }) }
fnMw :: FunctionMiddleware () ( reqId :: Int )
fnMw = createFunctionMiddleware { server: \{ next } -> continue (next { reqId: 42 }) }
bad = defineStartWith (defaultStartOptions { requestMiddleware = singleRequestMiddleware reqMw }) (\_ -> singleMiddleware fnMw)
