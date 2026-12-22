-- | A page with its components in `Routes.Posts.ParamPostIdView`. It sets the title, structured
-- | data and cache header, and streams a summary after the page.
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
import TanStack.Router (CompiledRouteSpec, Deferred, RouteApi, RouteOutcome(..), alternateLinks, canonicalLink, defaultSplitRoute, defer, defineSplitRoute, emptyHeadMeta, externalScript, jsonLd, localeOf, localizedHref, metaName, metaProperty)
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
        pageTitle = case loaderData of
          Just d -> d.post.title <> " — " <> label
          Nothing -> label
        canonicalUrl = siteOrigin <> localizedHref locales (localeOf locales localization) localization
      in
        pure $ emptyHeadMeta
          { title = Just pageTitle
          , meta =
              [ metaProperty "og:title" pageTitle
              , metaProperty "og:type" "article"
              ] <> case loaderData of
                Just { post } -> [ metaName "description" post.body ]
                Nothing -> []
          , jsonLd = case loaderData of
              Just { post } -> [ jsonLd { "@context": "https://schema.org", "@type": "Article", headline: post.title, articleBody: post.body } ]
              Nothing -> []
          , links = [ canonicalLink canonicalUrl ] <> alternateLinks locales { origin: siteOrigin } localization
          , scripts = [ externalScript "/analytics.js" { defer: true, crossOrigin: "anonymous" } ]
          }
  , headers = Just \_ ->
      Object.singleton "Cache-Control" "public, s-maxage=60, stale-while-revalidate=300"
  }
