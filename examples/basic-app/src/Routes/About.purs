-- | Pure static route with zero critical hooks -> automatically 100% lazy code-split
-- | into its own `about-*.js` client chunk (zero bytes in `index-*.js`).
module Routes.About (route) where

import Prelude

import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.Hooks (reactComponent)
import TanStack.Router (CompiledRouteSpec, defaultStaticLifecycle, defineStaticRoute)

route :: CompiledRouteSpec
route = defineStaticRoute Routes.about
  { component: \_ -> reactComponent "AboutPage" \_ -> pure $
      R.section_
        [ R.h1_ [ R.text "About PureScript + TanStack Start" ]
        , R.p_ [ R.text "End-to-end compile-time safety with React 19 SSR and true lazy code-splitting." ]
        ]
  , lifecycle: defaultStaticLifecycle
  }
