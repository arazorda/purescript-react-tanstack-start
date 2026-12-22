-- | Standard REST API route returning tag-free JSON (`PlainJson`, where `Nothing -> null`).
module Routes.Api.Health (apiRoute) where

import Prelude

import Data.Maybe (Maybe(..))
import Generated.Routes as Routes
import Start (startContext)
import TanStack.Start (CompiledApiRouteSpec, HttpStatus(..), defaultApiRoute, defineApiRoute, getGlobalRequestContext, globalRequestMiddleware, jsonResponse)

apiRoute :: CompiledApiRouteSpec
apiRoute = defineApiRoute Routes.apiHealth defaultApiRoute
  { middleware = globalRequestMiddleware startContext
  , get = Just \{ context } -> do
      globalCtx <- getGlobalRequestContext startContext
      pure $ jsonResponse StatusOK
        { ok: true
        , framework: "purescript-react-tanstack-start"
        , globalMw: context.globalMw && globalCtx.globalMw
        , optionalNote: Nothing :: Maybe String
        }
  }
