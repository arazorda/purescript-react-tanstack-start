module FakeLoader where

import Prelude

import Generated.Routes as Routes
import TanStack.Router.Route (RouteApi, routeApi)
bad :: RouteApi "/home" () Unit () Boolean
bad = routeApi Routes.layoutPrivateHome
