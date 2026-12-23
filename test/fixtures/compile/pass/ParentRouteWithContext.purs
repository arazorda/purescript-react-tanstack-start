module ParentRouteWithContext where

import Prelude

import Data.Maybe (Maybe(..))
import React.Basic.Hooks (reactComponent)
import TanStack.Router (CompiledRouteSpec, RouteHandle, RouteOutcome(..), SSRFull, defaultLayoutRoute, defineParentRoute, link)
ok :: RouteHandle "/org/$orgId" ( orgId :: String ) Unit () ( org :: String ) SSRFull -> CompiledRouteSpec
ok handle = defineParentRoute handle defaultLayoutRoute
  { beforeLoad = \{ params } -> pure (Ok { org: params.orgId })
  , component = \_ -> reactComponent "Org" \_ -> pure (link handle { orgId: "acme" } [])
  }
