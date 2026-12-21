module Routes.Api.Health (apiRoute) where

import Prelude

import Data.Maybe (Maybe(..))
import Generated.Routes as Routes
import TanStack.Start (CompiledApiRouteSpec, HttpStatus(..), defineApiRoute, jsonResponse)

apiRoute :: CompiledApiRouteSpec
apiRoute = defineApiRoute Routes.apiHealth
  { get: Just \_ -> pure $ jsonResponse StatusOK
      { ok: true
      , framework: "purescript-react-tanstack-start"
      }
  , post: Nothing
  , put: Nothing
  , delete: Nothing
  }
