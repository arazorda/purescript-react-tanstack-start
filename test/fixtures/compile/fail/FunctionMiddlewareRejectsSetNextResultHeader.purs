module FunctionMiddlewareRejectsSetNextResultHeader where

import Prelude

import TanStack.Start (FunctionMiddleware, continue, createFunctionMiddleware, setNextResultHeader)
bad :: FunctionMiddleware () ()
bad = createFunctionMiddleware
  { server: \{ next } -> do
      res <- next {}
      setNextResultHeader "x-nope" "1" res
      continue (pure res)
  }
