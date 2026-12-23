module RequestCollision where

import Prelude

import TanStack.Start
first :: RequestMiddleware () (tag :: String)
first = createRequestMiddleware { server: \{ next } -> continue (next { tag: "text" }) }
second :: RequestMiddleware () (tag :: Int)
second = createRequestMiddleware { server: \{ next } -> continue (next { tag: 1 }) }
bad = composeRequestMiddleware (singleRequestMiddleware first) second
