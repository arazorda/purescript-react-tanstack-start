module RootContextMissing where

import Prelude

import React.Basic.Hooks (reactComponent)
import TanStack.Router (CompiledRouteSpec, RootHandle, SSRFull, defaultRootRoute, defineRootRoute)
bad :: RootHandle Unit ( theme :: String ) SSRFull -> CompiledRouteSpec
bad handle = defineRootRoute handle defaultRootRoute
  { component = \_ -> reactComponent "Root" \_ -> pure mempty }
