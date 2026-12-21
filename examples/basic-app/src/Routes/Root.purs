module Routes.Root (route) where

import Prelude

import Data.Maybe (Maybe(..))
import Effect (Effect)
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.Hooks (ReactComponent, reactComponent)
import TanStack.Router (CompiledRouteSpec, PreloadStrategy(..), defineRootRoute, emptyHeadMeta, headContent, link, linkWithProps, linkWithSearch, outlet, scripts)

rootComponent :: Effect (ReactComponent {})
rootComponent = reactComponent "RootLayout" \_ -> pure do
  R.html
    { lang: "en"
    , children:
        [ R.head_ [ headContent ]
        , R.body_
            [ R.header_
                [ R.nav_
                    [ linkWithProps Routes.index {} { preload: PreloadIntent } [ R.text "Home" ]
                    , R.text " | "
                    , linkWithSearch Routes.index {} { filter: Just "SSR" } [ R.text "SSR Notes" ]
                    , R.text " | "
                    , link Routes.about {} [ R.text "About" ]
                    , R.text " | "
                    , link Routes.postsPostId { postId: "1" } [ R.text "Post #1" ]
                    , R.text " | "
                    , link Routes.layoutAuthenticatedDashboard {} [ R.text "Dashboard" ]
                    , R.text " | "
                    , link Routes.clientWidget {} [ R.text "Client Widget" ]
                    ]
                ]
            , R.main_ [ outlet ]
            , scripts
            ]
        ]
    }

route :: CompiledRouteSpec
route = defineRootRoute
  { component: rootComponent
  , head: Just $ pure $ emptyHeadMeta { title = Just "PureScript + TanStack Start" }
  , headers: Nothing
  , pendingComponent: Nothing
  , notFoundComponent: Just $ reactComponent "NotFound" \_ -> pure $
      R.div_ [ R.h1_ [ R.text "404 — Not Found" ] ]
  , errorComponent: Nothing
  }
