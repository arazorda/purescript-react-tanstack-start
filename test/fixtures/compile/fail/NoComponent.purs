module NoComponent where

import Prelude

import Generated.Routes as Routes
import TanStack.Router (CompiledRouteSpec, defaultRoute, defineRoute)
bad :: CompiledRouteSpec
bad = defineRoute Routes.layoutPrivateHome defaultRoute
