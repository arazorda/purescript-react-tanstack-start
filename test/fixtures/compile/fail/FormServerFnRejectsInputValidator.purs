module FormServerFnRejectsInputValidator where

import Prelude

import Data.Either (Either(..))
import TanStack.Start (FormData, POST, ServerFn, createFormServerFn)
bad :: ServerFn POST FormData String
bad = createFormServerFn { formValidator: \_ -> Right unit, inputValidator: \_ -> Right unit, handler: \_ -> pure "ok" }
