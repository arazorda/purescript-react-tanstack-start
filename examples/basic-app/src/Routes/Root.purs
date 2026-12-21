module Routes.Root (route) where

import Prelude

import Data.Maybe (Maybe(..))
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.Hooks (ReactComponent, reactComponent)
import TanStack.Router (CompiledRouteSpec, defineRootRoute, emptyHeadMeta, headContent, link, outlet, scripts)
import Effect.Unsafe (unsafePerformEffect)

rootComponent :: ReactComponent {}
rootComponent = unsafePerformEffect $ reactComponent "RootLayout" \_ -> pure do
  R.html
    { lang: "en"
    , children:
        [ R.head_ [ headContent ]
        , R.body_
            [ R.header_
                [ R.nav_
                    [ link Routes.index {} [ R.text "Home" ]
                    , R.text " | "
                    , link Routes.about {} [ R.text "About" ]
                    , R.text " | "
                    , link Routes.postsPostId { postId: "1" } [ R.text "Post #1" ]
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
  , notFoundComponent: Just $ unsafePerformEffect $ reactComponent "NotFound" \_ -> pure $
      R.div_ [ R.h1_ [ R.text "404 — Not Found" ] ]
  , errorComponent: Nothing
  }
