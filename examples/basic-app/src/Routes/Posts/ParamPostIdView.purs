-- | Lazy code-split UI chunk for `/posts/$postId`.
-- | Loaded on demand by TanStack Router (`autoCodeSplitting`) — never in `index-*.js`.
module Routes.Posts.ParamPostIdView (view) where

import Prelude

import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Effect (Effect)
import Generated.Routes as Routes
import I18n (copy, locales)
import React.Basic.DOM as R
import React.Basic.Hooks (ReactComponent, reactComponent)
import React.Basic.Hooks as React
import Routes.Posts.ParamPostId (api)
import TanStack.Router (CompiledRouteView, await, defineRouteView, linkWithProps, useLoaderData, useLocale, useParams)

mkPostPage :: Effect (ReactComponent {})
mkPostPage = reactComponent "PostPage" \_ -> React.do
  params <- useParams api
  loaded <- useLoaderData api
  text <- copy <$> useLocale locales
  let
    badgeText = case loaded.badge of
      Left warn -> "Notice: " <> warn
      Right ok -> "Verified: " <> ok
  pure $ R.article
    { className: "card"
    , children:
        [ R.h1_ [ R.text loaded.post.title ]
        , R.div
            { className: "badge-row"
            , children:
                [ R.p { className: "badge", children: [ R.text ("Route param postId: " <> params.postId) ] }
                , R.p { className: "badge badge-accent", children: [ R.text badgeText ] }
                ]
            }
        , R.p { className: "prose", children: [ R.text loaded.post.body ] }
        , await
            { promise: loaded.deferredSummary
            , fallback: R.p { className: "callout callout-info", children: [ R.text "Loading summary..." ] }
            , children: \summary -> R.p { className: "callout callout-info", children: [ R.text summary ] }
            }
        , R.div
            { className: "actions-row"
            , children:
                [ linkWithProps Routes.index {} { className: "btn btn-secondary" } [ R.text text.backToHome ]
                , linkWithProps Routes.postsPostId { postId: "2" } { className: "btn btn-primary" } [ R.text text.readNext ]
                ]
            }
        ]
    }

view :: CompiledRouteView
view = defineRouteView
  { component: mkPostPage
  , pendingComponent: Nothing
  , notFoundComponent: Nothing
  , errorComponent: Nothing
  }
