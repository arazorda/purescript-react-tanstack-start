module LayoutContext where

import Prelude

import Data.Maybe (Maybe(..))
import React.Basic.Hooks (reactComponent)
import TanStack.Router (CompiledRouteSpec, LayoutHandle, RouteOutcome(..), SSRFull, defaultLayoutRoute, defineLayoutRoute)
bad :: LayoutHandle "/private" () Unit () ( user :: String ) SSRFull -> CompiledRouteSpec
bad handle = defineLayoutRoute handle defaultLayoutRoute
  { component = \_ -> reactComponent "Private" \_ -> pure mempty }
