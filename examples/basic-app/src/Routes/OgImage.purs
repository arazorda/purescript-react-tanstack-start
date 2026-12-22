-- | Dotted inline-parameter route (`/og/$slug.png` -> `/og/{$slug}.png`) using `routePattern`.
module Routes.OgImage (apiRoute, routePattern) where

import Prelude

import Data.Maybe (Maybe(..))
import Generated.Routes as Routes
import TanStack.Start (CompiledApiRouteSpec, HttpStatus(..), defaultApiRoute, defineApiRoute, textResponse)

routePattern :: String
routePattern = "/og/$slug.png"

apiRoute :: CompiledApiRouteSpec
apiRoute = defineApiRoute Routes.ogImage defaultApiRoute
  { get = Just \{ params } -> pure $ textResponse StatusOK ("og-image:" <> params.slug)
  }
