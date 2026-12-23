module FunctionMiddlewareRejectsNextResultStatus where

import Prelude

import TanStack.Start (FunctionMiddleware, continue, createFunctionMiddleware, nextResultStatus)
bad :: FunctionMiddleware () ()
bad = createFunctionMiddleware
  { server: \{ next } -> do
      res <- next {}
      let _ = nextResultStatus res
      continue (pure res)
  }
