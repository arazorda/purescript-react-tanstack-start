module FunctionCollision where

import Prelude

import TanStack.Start
first :: FunctionMiddleware () (tag :: String)
first = createFunctionMiddleware { server: \{ next } -> continue (next { tag: "text" }) }
second :: FunctionMiddleware () (tag :: Int)
second = createFunctionMiddleware { server: \{ next } -> continue (next { tag: 1 }) }
bad = composeMiddleware (singleMiddleware first) second
