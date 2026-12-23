module MissingValidator where

import Prelude

import TanStack.Start (POST(..), ServerFn, createServerFn)
bad :: ServerFn POST String String
bad = createServerFn POST { handler: \_ -> pure "ok" }
