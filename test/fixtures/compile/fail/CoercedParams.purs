module CoercedParams where

import Prelude

import Generated.Routes as Routes
import Safe.Coerce (coerce)
import TanStack.Router (RouteHandle, SSRFull)
bad = coerce Routes.layoutPrivateHome :: RouteHandle "/home" (id :: String) Unit () () SSRFull
