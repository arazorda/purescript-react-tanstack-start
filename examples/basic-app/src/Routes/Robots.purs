-- | Dotted literal route (`/robots.txt`) using `routePattern`.
module Routes.Robots (apiRoute, routePattern) where

import Prelude

import Data.Maybe (Maybe(..))
import Generated.Routes as Routes
import TanStack.Start (CompiledApiRouteSpec, HttpStatus(..), defaultApiRoute, defineApiRoute, textResponse)

routePattern :: String
routePattern = "/robots.txt"

apiRoute :: CompiledApiRouteSpec
apiRoute = defineApiRoute Routes.robots defaultApiRoute
  { get = Just \_ -> pure $ textResponse StatusOK "User-agent: *\nAllow: /\n"
  }
