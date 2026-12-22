module Routes.Root (route) where

import Prelude

import Data.Maybe (Maybe(..))
import Effect (Effect)
import Generated.Routes as Routes
import I18n (Locale(..), copy, locales)
import React.Basic.DOM as R
import React.Basic.Hooks (ReactComponent, reactComponent)
import React.Basic.Hooks as React
import TanStack.Router (ActiveLinkProps, ActiveOptions, CompiledRouteSpec, PreloadStrategy(..), activeLinkProps, activeOptions, defaultRootRoute, defineRootRoute, emptyHeadMeta, headContent, linkWith, localeCode, localeOf, localizedHref, metaCharSet, metaName, metaProperty, outlet, scripts, useLocale, useLocalization)

navLinkProps
  :: { className :: String
     , activeProps :: ActiveLinkProps
     , activeOptions :: ActiveOptions
     , preload :: PreloadStrategy
     }
navLinkProps =
  { className: "nav-link"
  , activeProps: activeLinkProps { className: "nav-link nav-link-active" }
  , activeOptions: activeOptions { exact: true }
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
                            [ linkWith Routes.index {} { className: "brand" }
                                [ R.span { className: "brand-mark", children: [ R.text "PS" ] }
                                , R.text "PureScript + TanStack Start"
                                ]
                            , R.nav
                                { className: "site-nav"
                                , children:
                                    [ linkWith Routes.index {} navLinkProps [ R.text text.home ]
                                    , linkWith Routes.index {} { search: { filter: Just "SSR" }, className: "nav-link", activeProps: navLinkProps.activeProps, preload: PreloadIntent } [ R.text "SSR Notes" ]
                                    , linkWith Routes.about {} navLinkProps [ R.text text.about ]
                                    , linkWith Routes.postsPostId { postId: "1" } navLinkProps [ R.text (text.post <> " #1") ]
                                    , linkWith Routes.layoutAuthenticatedDashboard {} navLinkProps [ R.text "Dashboard" ]
                                    , linkWith Routes.clientWidget {} navLinkProps [ R.text "Client Widget" ]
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
route = defineRootRoute Routes.root defaultRootRoute
  { component = \_ -> rootComponent
  , head = Just \_ -> pure $ emptyHeadMeta
      { title = Just "PureScript + TanStack Start"
      , meta =
          [ metaCharSet "utf-8"
          , metaName "viewport" "width=device-width, initial-scale=1"
          , metaName "description" "Full-stack PureScript application powered by TanStack Start and React 19."
          , metaProperty "og:type" "website"
          ]
      }
  , notFoundComponent = Just $ reactComponent "NotFound" \_ -> React.do
      text <- copy <$> useLocale locales
      pure $ R.div
        { className: "card not-found"
        , children:
            [ R.h1_ [ R.text text.notFound ]
            , R.p { className: "prose", children: [ R.text "That route or resource does not exist." ] }
            , R.div
                { className: "actions-row"
                , children: [ linkWith Routes.index {} { className: "btn btn-primary" } [ R.text text.backToHome ] ]
                }
            ]
        }
  }
