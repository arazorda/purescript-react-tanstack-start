module Routes.About (route) where

import Prelude

import Data.Maybe (Maybe(..))
import Effect.Unsafe (unsafePerformEffect)
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.Hooks (reactComponent)
import TanStack.Router (CompiledRouteSpec, defineStaticRoute, emptyHeadMeta)

route :: CompiledRouteSpec
route = defineStaticRoute Routes.about
  { component: \_ -> unsafePerformEffect $ reactComponent "AboutPage" \_ -> pure $
      R.section_
        [ R.h1_ [ R.text "About PureScript + TanStack Start" ]
        , R.p_ [ R.text "End-to-end compile-time safety with React 19 SSR and zero client bundle leakage." ]
        ]
  , beforeLoad: Nothing
  , head: Just $ pure $ emptyHeadMeta { title = Just "About — PureScript + TanStack Start" }
  , notFoundComponent: Nothing
  , errorComponent: Nothing
  }
