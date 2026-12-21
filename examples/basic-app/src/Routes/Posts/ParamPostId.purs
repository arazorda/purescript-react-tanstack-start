module Routes.Posts.ParamPostId (route) where

import Prelude

import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Effect.Unsafe (unsafePerformEffect)
import Functions.Notes (getPostById)
import Generated.Routes as Routes
import React.Basic.DOM as R
import React.Basic.Hooks (ReactComponent, reactComponent)
import React.Basic.Hooks as React
import Server.SecretStore (Post)
import TanStack.Router (CompiledRouteSpec, RouteApi, RouteOutcome(..), defineRoute, link, useLoaderData, useParams)
import TanStack.Start (callServerFnWith)

mkPostPage :: RouteApi "/posts/$postId" ( postId :: String ) Unit Post -> ReactComponent {}
mkPostPage api = unsafePerformEffect $ reactComponent "PostPage" \_ -> React.do
  params <- useParams api
  post <- useLoaderData api
  pure $ R.article_
    [ R.h1_ [ R.text post.title ]
    , R.p_ [ R.text ("Route param postId: " <> params.postId) ]
    , R.p_ [ R.text post.body ]
    , link Routes.index {} [ R.text "Back to Home" ]
    ]

route :: CompiledRouteSpec
route = defineRoute Routes.postsPostId
  { component: mkPostPage
  , loader: \{ params } -> do
      res <- callServerFnWith getPostById { postId: params.postId }
      pure case res of
        Right (Just post) -> Ok post
        _ -> NotFound
  , beforeLoad: Nothing
  , head: Nothing
  , notFoundComponent: Nothing
  , errorComponent: Nothing
  }
