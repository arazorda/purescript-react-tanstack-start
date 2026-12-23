module Primitives where

import Prelude

import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Data.Tuple (Tuple(..))
import Effect.Aff (Aff)
import Effect.Class (liftEffect)
import Effect.Console (log)
import TanStack.Router (safeFromWire)
import TanStack.Start
tagged :: FunctionMiddleware () (tag :: String)
tagged = createFunctionMiddleware { server: \{ next } -> continue (next { tag: "t" }) }
logged :: RequestMiddleware () (seen :: Boolean)
logged = createRequestMiddleware { server: \{ next } -> continue (next { seen: true }) }
plain :: ServerFn GET Unit String
plain = createServerFn GET { handler: \_ -> pure "SERVER_ONLY" }
validated :: ServerFn POST { id :: Int } Int
validated = createServerFn POST { inputValidator: safeFromWire, handler: \{ data: input } -> pure input.id }
withMiddleware :: ServerFn GET Unit String
withMiddleware = createServerFn GET
  { middleware: singleMiddleware tagged, handler: \{ context } -> pure context.tag }
validatedWithMiddleware :: ServerFn GET { id :: Int } String
validatedWithMiddleware = createServerFn GET
  { middleware: singleMiddleware tagged, inputValidator: safeFromWire, handler: \{ context } -> pure context.tag }
form :: ServerFn POST FormData String
form = createFormServerFn { formValidator: \_ -> Right unit, handler: \_ -> pure "form" }
formWithMiddleware :: ServerFn POST FormData String
formWithMiddleware = createFormServerFn
  { middleware: singleMiddleware tagged, formValidator: \_ -> Right unit, handler: \_ -> pure "form" }
rawCsv :: RawServerFn GET Unit
rawCsv = createRawServerFn GET { handler: \_ -> pure (textResponse StatusOK "a,b\n1,2\n") }
rawValidated :: RawServerFn POST { id :: Int }
rawValidated = createRawServerFn POST
  { middleware: singleMiddleware tagged
  , inputValidator: safeFromWire
  , handler: \{ data: input, context } -> pure (textResponse StatusOK (context.tag <> show input.id))
  }
publicPlain :: ServerFn GET Unit String
publicPlain = createPublicGetFn
  { cacheHeaders: \_ -> [ Tuple "Cache-Control" "public, s-maxage=60" ]
  , handler: \_ -> do
      _ <- getServerEnv "PUBLIC_MODE"
      _ <- getRequestSignal
      pure "ok"
  }
publicFull :: ServerFn GET { id :: Int } Int
publicFull = createPublicGetFn
  { inputValidator: safeFromWire
  , cacheHeaders: \n ->
      [ Tuple "Cache-Control" "public, s-maxage=60"
      , Tuple "Vercel-Cache-Tag" ("item:" <> show n <> ",items")
      ]
  , notFoundCacheHeaders:
      [ Tuple "Cache-Control" "public, s-maxage=15"
      , Tuple "Vercel-Cache-Tag" "items"
      ]
  , handler: \{ data: input } ->
      if input.id == 0 then throwServerNotFound else pure input.id
  }
serverOnly = createServerOnlyFn \(name :: String) -> pure name
clientOnlyFn = createClientOnlyFn \(line :: String) -> liftEffect (log line)
isomorphic :: Unit -> Aff (Maybe String)
isomorphic = createIsomorphicFn { server: \_ -> getCookie "theme", client: \_ -> pure Nothing }
