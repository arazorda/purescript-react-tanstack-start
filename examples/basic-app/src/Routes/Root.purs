module Routes.Root (route) where

import Prelude

import Data.Maybe (Maybe(..))
import Effect (Effect)
import Foreign.Object as Object
import Generated.Routes as Routes
import I18n (Locale(..), copy, locales)
import React.Basic.DOM as R
import React.Basic.Hooks (ReactComponent, reactComponent)
import React.Basic.Hooks as React
import TanStack.Router (CompiledRouteSpec, PreloadStrategy(..), defineRootRoute, emptyHeadMeta, headContent, linkWithProps, linkWithSearchAndProps, localeCode, localeOf, localizedHref, outlet, scripts, useLocale, useLocalization)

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
rootComponent = reactComponent "RootLayout" \_ -> React.do
  localization <- useLocalization
  let
    locale = localeOf locales localization
    text = copy locale
    otherLocale = case locale of
      English -> French
      French -> English
  pure $ R.html
    { lang: localeCode locales locale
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
                                    [ linkWithProps Routes.index {} navLinkProps [ R.text text.home ]
                                    , linkWithSearchAndProps Routes.index {} { filter: Just "SSR" } navLinkProps [ R.text "SSR Notes" ]
                                    , linkWithProps Routes.about {} navLinkProps [ R.text text.about ]
                                    , linkWithProps Routes.postsPostId { postId: "1" } navLinkProps [ R.text (text.post <> " #1") ]
                                    , linkWithProps Routes.layoutAuthenticatedDashboard {} navLinkProps [ R.text "Dashboard" ]
                                    , linkWithProps Routes.clientWidget {} navLinkProps [ R.text "Client Widget" ]
                                    -- A plain anchor: another language is a new document.
                                    , R.a
                                        { className: "nav-link"
                                        , href: localizedHref locales otherLocale localization
                                        , hrefLang: localeCode locales otherLocale
                                        , lang: localeCode locales otherLocale
                                        , children: [ R.text text.otherLanguage ]
                                        }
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
  , notFoundComponent: Just $ reactComponent "NotFound" \_ -> React.do
      text <- copy <$> useLocale locales
      pure $ R.div
        { className: "card not-found"
        , children:
            [ R.h1_ [ R.text text.notFound ]
            , R.p { className: "prose", children: [ R.text "That route or resource does not exist." ] }
            , R.div
                { className: "actions-row"
                , children: [ linkWithProps Routes.index {} { className: "btn btn-primary" } [ R.text text.backToHome ] ]
                }
            ]
        }
  , errorComponent: Nothing
  }
