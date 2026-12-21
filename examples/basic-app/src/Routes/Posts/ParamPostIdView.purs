-- | Lazy code-split UI chunk for `/posts/$postId`.
-- | Loaded on demand by TanStack Router (`autoCodeSplitting`) — never in `index-*.js`.
module Routes.Posts.ParamPostIdView (view) where

import Prelude

import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Effect (Effect)
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.Hooks (ReactComponent, reactComponent)
import React.Basic.Hooks as React
import Routes.Posts.ParamPostId (api)
import TanStack.Router (CompiledRouteView, await, defineRouteView, link, useLoaderData, useParams)

mkPostPage :: Effect (ReactComponent {})
mkPostPage = reactComponent "PostPage" \_ -> React.do
  params <- useParams api
  loaded <- useLoaderData api
  let
    badgeText = case loaded.badge of
      Left warn -> "Notice: " <> warn
      Right ok -> "Verified: " <> ok
  pure $ R.article_
    [ R.h1_ [ R.text loaded.post.title ]
    , R.p_ [ R.text ("Route param postId: " <> params.postId) ]
    , R.p_ [ R.text badgeText ]
    , R.p_ [ R.text loaded.post.body ]
    , await
        { promise: loaded.deferredSummary
        , fallback: R.p_ [ R.text "Loading summary..." ]
        , children: \summary -> R.p_ [ R.text summary ]
        }
    , link Routes.index {} [ R.text "Back to Home" ]
    ]

view :: CompiledRouteView
view = defineRouteView
  { component: mkPostPage
  , pendingComponent: Nothing
  , notFoundComponent: Nothing
  , errorComponent: Nothing
  }
