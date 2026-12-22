-- | Code-split loaded route (paired with `Routes.Posts.ParamPostIdView`).
-- | Contains ZERO React UI code so Vite/Rolldown puts 100% of `ParamPostIdView` into
-- | a lazy `_postId-*.js` chunk. Demonstrates dynamic `head`, ISR `headers`, and
-- | React 19 streaming SSR via `Deferred`.
module Routes.Posts.ParamPostId
  ( PostLoaderData
  , api
  , route
  ) where

import Prelude

import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Effect.Class (liftEffect)
import Foreign.Object as Object
import Functions.Notes (getPostById)
import Generated.Routes as Routes
import I18n (copy, locales, siteOrigin)
import Server.SecretStore (Post)
import TanStack.Router (CompiledRouteSpec, Deferred, RouteApi, RouteOutcome(..), alternateLinks, defaultSplitRoute, defer, defineSplitRoute, emptyHeadMeta, jsonLd, localeOf)
import TanStack.Start (callServerFn, serverFnToRouteOutcome)

type PostLoaderData =
  { post :: Post
  , badge :: Either String String
  , deferredSummary :: Deferred String
  }

api :: RouteApi "/posts/$postId" ( postId :: String ) Unit () PostLoaderData
api = postRoute.api

route :: CompiledRouteSpec
route = postRoute.route

postRoute :: { route :: CompiledRouteSpec, api :: RouteApi "/posts/$postId" ( postId :: String ) Unit () PostLoaderData }
postRoute = defineSplitRoute Routes.postsPostId defaultSplitRoute
  { loader = Just \{ params, localization } -> do
      res <- callServerFn getPostById { postId: params.postId }
      case serverFnToRouteOutcome res of
        Right (Ok (Just post)) -> do
          deferredSummary <- liftEffect $ defer $ pure ((copy (localeOf locales localization)).summaryFor <> " " <> post.id)
          pure $ Ok { post, badge: Right ("post-" <> post.id), deferredSummary }
        Right (Redirect target) -> pure (Redirect target)
        _ -> pure NotFound
  , head = Just \{ loaderData, params, localization } ->
      let
        label = (copy (localeOf locales localization)).post <> " #" <> params.postId
      in
        pure $ emptyHeadMeta
          { title = Just case loaderData of
              Just d -> d.post.title <> " — " <> label
              Nothing -> label
          , jsonLd = case loaderData of
              Just { post } -> [ jsonLd { "@context": "https://schema.org", "@type": "Article", headline: post.title, articleBody: post.body } ]
              Nothing -> []
          , links = alternateLinks locales { origin: siteOrigin } localization
          }
  , headers = Just \_ ->
      Object.singleton "Cache-Control" "public, s-maxage=60, stale-while-revalidate=300"
  }
