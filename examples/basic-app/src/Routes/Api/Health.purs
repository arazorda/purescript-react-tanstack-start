-- | Standard REST API route returning tag-free JSON (`PlainJson`, where `Nothing -> null`).
module Routes.Api.Health (apiRoute) where

import Prelude

import Data.Maybe (Maybe(..))
import Generated.Routes as Routes
import TanStack.Start (CompiledApiRouteSpec, HttpStatus(..), defineApiRoute, emptyApiRouteSpec, jsonResponse)

apiRoute :: CompiledApiRouteSpec
apiRoute = defineApiRoute Routes.apiHealth
  ( emptyApiRouteSpec
      { get = Just \_ -> pure $ jsonResponse StatusOK
          { ok: true
          , framework: "purescript-react-tanstack-start"
          , optionalNote: Nothing :: Maybe String
          }
      }
  )
