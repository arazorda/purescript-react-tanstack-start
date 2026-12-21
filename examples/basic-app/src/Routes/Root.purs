module Routes.Root (route) where

import Prelude

import Data.Maybe (Maybe(..))
import Effect (Effect)
import Foreign.Object as Object
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.Hooks (ReactComponent, reactComponent)
import TanStack.Router (CompiledRouteSpec, PreloadStrategy(..), defineRootRoute, emptyHeadMeta, headContent, link, linkWithProps, linkWithSearchAndProps, outlet, scripts)

navLinkProps
  :: { className :: String
     , activeProps :: { className :: String }
     , preload :: PreloadStrategy
     }
navLinkProps =
  { className: "nav-link"
  , activeProps: { className: "nav-link nav-link-active" }
  , preload: PreloadIntent
  }

rootComponent :: Effect (ReactComponent {})
rootComponent = reactComponent "RootLayout" \_ -> pure do
  R.html
    { lang: "en"
    , children:
        [ R.head_ [ headContent ]
        , R.body_
            [ R.header
                { className: "site-header"
                , children:
                    [ R.div
                        { className: "header-inner"
                        , children:
                            [ linkWithProps Routes.index {} { className: "brand" }
                                [ R.span { className: "brand-mark", children: [ R.text "PS" ] }
                                , R.text "PureScript + TanStack Start"
                                ]
                            , R.nav
                                { className: "site-nav"
                                , children:
                                    [ linkWithProps Routes.index {} navLinkProps [ R.text "Home" ]
                                    , linkWithSearchAndProps Routes.index {} { filter: Just "SSR" } navLinkProps [ R.text "SSR Notes" ]
                                    , linkWithProps Routes.about {} navLinkProps [ R.text "About" ]
                                    , linkWithProps Routes.postsPostId { postId: "1" } navLinkProps [ R.text "Post #1" ]
                                    , linkWithProps Routes.layoutAuthenticatedDashboard {} navLinkProps [ R.text "Dashboard" ]
                                    , linkWithProps Routes.clientWidget {} navLinkProps [ R.text "Client Widget" ]
                                    ]
                                }
                            ]
                        }
                    ]
                }
            , R.main
                { className: "page-shell"
                , children: [ outlet ]
                }
            , scripts
            ]
        ]
    }

route :: CompiledRouteSpec
route = defineRootRoute
  { component: rootComponent
  , head: Just $ pure $ emptyHeadMeta
      { title = Just "PureScript + TanStack Start"
      , meta =
          [ Object.singleton "charSet" "utf-8"
          , Object.insert "name" "viewport" (Object.singleton "content" "width=device-width, initial-scale=1")
          ]
      }
  , headers: Nothing
  , pendingComponent: Nothing
  , notFoundComponent: Just $ reactComponent "NotFound" \_ -> pure $
      R.div
        { className: "card not-found"
        , children:
            [ R.h1_ [ R.text "404 — Not Found" ]
            , R.p { className: "prose", children: [ R.text "That route or resource does not exist." ] }
            , R.div
                { className: "actions-row"
                , children: [ linkWithProps Routes.index {} { className: "btn btn-primary" } [ R.text "Back to Home" ] ]
                }
            ]
        }
  , errorComponent: Nothing
  }
