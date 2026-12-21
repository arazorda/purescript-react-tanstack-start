-- | Selective SSR client-only route (`ssr: false`) using `restrictSSR SSRClientOnly`
-- | and `defineClientOnlyRoute`, proving at compile time that `ClientM` is safe here.
module Routes.ClientWidget (route) where

import Prelude

import Effect.Class (liftEffect)
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.Hooks (reactComponent)
import TanStack.Router (CompiledRouteSpec, SSRClientOnly(..), defaultStaticLifecycle, defineClientOnlyRoute, restrictSSR)

route :: CompiledRouteSpec
route = defineClientOnlyRoute (restrictSSR SSRClientOnly Routes.clientWidget)
  { component: \_ -> liftEffect $ reactComponent "ClientWidgetPage" \_ -> pure $
      R.section
        { className: "card page-stack"
        , children:
            [ R.span { className: "badge badge-accent", children: [ R.text "Selective SSR · ssr: false" ] }
            , R.h1_ [ R.text "Client-Only Selective SSR Route" ]
            , R.p
                { className: "prose"
                , children: [ R.text "Rendered exclusively on the client via ssr: false." ]
                }
            ]
        }
  , lifecycle: defaultStaticLifecycle
  }
