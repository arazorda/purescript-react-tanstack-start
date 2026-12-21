module Routes.Posts.ParamPostId (route) where

import Prelude

import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Effect (Effect)
import Functions.Notes (getPostById)
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.Hooks (ReactComponent, reactComponent)
import React.Basic.Hooks as React
import Server.SecretStore (Post)
import TanStack.Router (CompiledRouteSpec, LoadedRouteApi, RouteOutcome(..), defineRoute, link, useLoaderData, useParams)
import TanStack.Start (callServerFnWith)

type PostLoaderData =
  { post :: Post
  , badge :: Either String String
  }

mkPostPage :: LoadedRouteApi "/posts/$postId" ( postId :: String ) Unit PostLoaderData -> Effect (ReactComponent {})
mkPostPage api = reactComponent "PostPage" \_ -> React.do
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
    , link Routes.index {} [ R.text "Back to Home" ]
    ]

route :: CompiledRouteSpec
route = defineRoute Routes.postsPostId
  { component: mkPostPage
  , loader: \{ params } -> do
      res <- callServerFnWith getPostById { postId: params.postId }
      pure case res of
        Right (Just post) -> Ok { post, badge: Right ("post-" <> post.id) }
        _ -> NotFound
  , beforeLoad: Nothing
  , head: Nothing
  , notFoundComponent: Nothing
  , errorComponent: Nothing
  }
