module FormGet where

import Prelude

import TanStack.Start (GET, FormData, ServerFn, createFormServerFn)
import Data.Either (Either(..))
bad :: ServerFn GET FormData String
bad = createFormServerFn { formValidator: \_ -> Right unit, handler: \_ -> pure "ok" }
