-- | Type-safe route handles, route outcomes, and route definitions for TanStack Router.
module TanStack.Router.Route
  ( RouteHandle
  , routePath
  , unsafeRouteHandle
  , RouteApi
  , routeApiPath
  , RedirectTarget
  , redirectTo
  , redirectToWithSearch
  , redirectExternal
  , RouteOutcome(..)
  , HeadMeta
  , emptyHeadMeta
  , SearchValidator
  , RootRouteConfig
  , defineRootRoute
  , StaticRouteConfig
  , defineStaticRoute
  , defineStaticRouteWithSearch
  , RouteConfig
  , defineRoute
  , defineRouteWithSearch
  , CompiledRouteSpec
  , runRouteOutcome
  ) where

import Prelude

import Control.Promise (Promise, fromAff)
import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable, toNullable)
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Class (liftEffect)
import Effect.Exception (error, throwException)
import Foreign (Foreign)
import Foreign.Object (Object)
import React.Basic (ReactComponent)
import TanStack.Router.Serializable (class Serializable)
import Unsafe.Coerce (unsafeCoerce)

-- | A zero-cost phantom-typed handle identifying a route by its literal path,
-- | required path parameters row, and validated search parameters type.
-- |
-- | Generated automatically by `vite-plugin-purescript-start` in `Generated.Routes`
-- | so it is impossible to link, navigate, or redirect to an unknown route or pass
-- | invalid parameters.
newtype RouteHandle (path :: Symbol) (params :: Row Type) (search :: Type) =
  RouteHandle String

routePath :: forall path params search. RouteHandle path params search -> String
routePath (RouteHandle p) = p

-- | Internal constructor used only by generated route manifests.
unsafeRouteHandle :: forall path params search. String -> RouteHandle path params search
unsafeRouteHandle = RouteHandle

-- | A zero-cost phantom-typed API handle passed to a route's component factory.
-- | Binds `params`, `search`, and `loaderData` directly to the route's own loader
-- | and search validator so `useLoaderData`, `useParams`, and `useSearch` can never
-- | disagree with the route definition.
newtype RouteApi (path :: Symbol) (params :: Row Type) (search :: Type) (loaderData :: Type) =
  RouteApi String

routeApiPath
  :: forall path params search loaderData
   . RouteApi path params search loaderData
  -> String
routeApiPath (RouteApi p) = p

-- | A validated redirect target (internal type-safe route or external URL).
data RedirectTarget
  = InternalRedirect
      { to :: String
      , params :: Foreign
      , search :: Foreign
      , replace :: Boolean
      , statusCode :: Maybe Int
      }
  | ExternalRedirect
      { href :: String
      , statusCode :: Maybe Int
      }

-- | Create a type-safe internal redirect to a known route with its exact params.
redirectTo
  :: forall path params search
   . RouteHandle path params search
  -> Record params
  -> RedirectTarget
redirectTo handle params =
  InternalRedirect
    { to: routePath handle
    , params: unsafeCoerce params
    , search: unsafeCoerce {}
    , replace: false
    , statusCode: Nothing
    }

-- | Create a type-safe internal redirect with both params and validated search state.
redirectToWithSearch
  :: forall path params search
   . RouteHandle path params search
  -> Record params
  -> search
  -> RedirectTarget
redirectToWithSearch handle params search =
  InternalRedirect
    { to: routePath handle
    , params: unsafeCoerce params
    , search: unsafeCoerce search
    , replace: false
    , statusCode: Nothing
    }

-- | Create an external URL redirect.
redirectExternal :: String -> RedirectTarget
redirectExternal href = ExternalRedirect { href, statusCode: Nothing }

-- | Explicit outcome of a route `loader` or `beforeLoad` hook.
-- | Replaces untyped JS `throw redirect(...)` / `throw notFound()` with exhaustive ADTs.
data RouteOutcome a
  = Ok a
  | Redirect RedirectTarget
  | NotFound

derive instance Functor RouteOutcome

type HeadMeta =
  { title :: Maybe String
  , meta :: Array (Object String)
  , links :: Array (Object String)
  , scripts :: Array (Object String)
  }

emptyHeadMeta :: HeadMeta
emptyHeadMeta =
  { title: Nothing
  , meta: []
  , links: []
  , scripts: []
  }

-- | Library-agnostic search parameter validator.
type SearchValidator search = Foreign -> Either String search

-- | Opaque compiled route options consumed by generated TanStack route shims.
foreign import data CompiledRouteSpec :: Type

foreign import throwRedirect :: forall r a. Record r -> Effect a
foreign import throwNotFound :: forall a. Effect a
foreign import makeRouteOptions_ :: forall r. Record r -> CompiledRouteSpec

runRouteOutcome :: forall a. RouteOutcome a -> Aff a
runRouteOutcome = case _ of
  Ok a -> pure a
  NotFound -> liftEffect throwNotFound
  Redirect target -> liftEffect case target of
    ExternalRedirect { href, statusCode } ->
      case statusCode of
        Just code -> throwRedirect { href, statusCode: code }
        Nothing -> throwRedirect { href }
    InternalRedirect { to, params, search, replace, statusCode } ->
      case statusCode of
        Just code -> throwRedirect { to, params, search, replace, statusCode: code }
        Nothing -> throwRedirect { to, params, search, replace }

compileHead :: Maybe (Effect HeadMeta) -> Nullable (Effect { meta :: Array (Object String), links :: Array (Object String), scripts :: Array (Object String) })
compileHead = toNullable <<< map \mkHead -> do
  h <- mkHead
  let
    titleMeta = case h.title of
      Nothing -> []
      Just t -> [ unsafeCoerce { title: t } ]
  pure
    { meta: titleMeta <> h.meta
    , links: h.links
    , scripts: h.scripts
    }

type RootRouteConfig =
  { component :: ReactComponent {}
  , head :: Maybe (Effect HeadMeta)
  , notFoundComponent :: Maybe (ReactComponent {})
  , errorComponent :: Maybe (ReactComponent { error :: Foreign })
  }

-- | Define the root layout route (`Routes.Root`).
defineRootRoute :: RootRouteConfig -> CompiledRouteSpec
defineRootRoute cfg = makeRouteOptions_
  { component: cfg.component
  , head: compileHead cfg.head
  , notFoundComponent: toNullable cfg.notFoundComponent
  , errorComponent: toNullable cfg.errorComponent
  }

type StaticRouteConfig (path :: Symbol) (params :: Row Type) (search :: Type) =
  { component :: RouteApi path params search Unit -> ReactComponent {}
  , beforeLoad :: Maybe ({ params :: Record params, search :: search } -> Aff (RouteOutcome Unit))
  , head :: Maybe (Effect HeadMeta)
  , notFoundComponent :: Maybe (ReactComponent {})
  , errorComponent :: Maybe (ReactComponent { error :: Foreign })
  }

-- | Define a route with no loader (`loaderData = Unit`) and no search params (`search = Unit`).
defineStaticRoute
  :: forall path params
   . RouteHandle path params Unit
  -> StaticRouteConfig path params Unit
  -> CompiledRouteSpec
defineStaticRoute handle cfg = compileRoute handle Nothing
  { component: cfg.component
  , loader: Nothing
  , beforeLoad: cfg.beforeLoad
  , head: cfg.head
  , notFoundComponent: cfg.notFoundComponent
  , errorComponent: cfg.errorComponent
  }

-- | Define a route with validated search params and no loader.
defineStaticRouteWithSearch
  :: forall path params search
   . Serializable search
  => RouteHandle path params search
  -> SearchValidator search
  -> StaticRouteConfig path params search
  -> CompiledRouteSpec
defineStaticRouteWithSearch handle validator cfg = compileRoute handle (Just validator)
  { component: cfg.component
  , loader: Nothing
  , beforeLoad: cfg.beforeLoad
  , head: cfg.head
  , notFoundComponent: cfg.notFoundComponent
  , errorComponent: cfg.errorComponent
  }

type RouteConfig (path :: Symbol) (params :: Row Type) (search :: Type) (loaderData :: Type) =
  { component :: RouteApi path params search loaderData -> ReactComponent {}
  , loader :: { params :: Record params, search :: search } -> Aff (RouteOutcome loaderData)
  , beforeLoad :: Maybe ({ params :: Record params, search :: search } -> Aff (RouteOutcome Unit))
  , head :: Maybe (Effect HeadMeta)
  , notFoundComponent :: Maybe (ReactComponent {})
  , errorComponent :: Maybe (ReactComponent { error :: Foreign })
  }

-- | Define a route with a required loader and no search parameters (`search = Unit`).
-- | `loaderData` must satisfy `Serializable` so SSR dehydration cannot crash at runtime,
-- | and the `RouteApi` passed to `component` statically locks `useLoaderData` to `loaderData`.
defineRoute
  :: forall path params loaderData
   . Serializable loaderData
  => RouteHandle path params Unit
  -> RouteConfig path params Unit loaderData
  -> CompiledRouteSpec
defineRoute handle cfg = compileRoute handle Nothing
  { component: cfg.component
  , loader: Just cfg.loader
  , beforeLoad: cfg.beforeLoad
  , head: cfg.head
  , notFoundComponent: cfg.notFoundComponent
  , errorComponent: cfg.errorComponent
  }

-- | Define a route with validated search parameters and a required loader.
-- | A `SearchValidator` is required at compile time so search params are never unvalidated.
defineRouteWithSearch
  :: forall path params search loaderData
   . Serializable search
  => Serializable loaderData
  => RouteHandle path params search
  -> SearchValidator search
  -> RouteConfig path params search loaderData
  -> CompiledRouteSpec
defineRouteWithSearch handle validator cfg = compileRoute handle (Just validator)
  { component: cfg.component
  , loader: Just cfg.loader
  , beforeLoad: cfg.beforeLoad
  , head: cfg.head
  , notFoundComponent: cfg.notFoundComponent
  , errorComponent: cfg.errorComponent
  }

compileRoute
  :: forall path params search loaderData
   . RouteHandle path params search
  -> Maybe (SearchValidator search)
  -> { component :: RouteApi path params search loaderData -> ReactComponent {}
     , loader :: Maybe ({ params :: Record params, search :: search } -> Aff (RouteOutcome loaderData))
     , beforeLoad :: Maybe ({ params :: Record params, search :: search } -> Aff (RouteOutcome Unit))
     , head :: Maybe (Effect HeadMeta)
     , notFoundComponent :: Maybe (ReactComponent {})
     , errorComponent :: Maybe (ReactComponent { error :: Foreign })
     }
  -> CompiledRouteSpec
compileRoute handle mValidator cfg = makeRouteOptions_
  { component: cfg.component (RouteApi (routePath handle))
  , validateSearch: toNullable $ map compileValidator mValidator
  , beforeLoad: toNullable $ map compileHook cfg.beforeLoad
  , loader: toNullable $ map compileHook cfg.loader
  , head: compileHead cfg.head
  , notFoundComponent: toNullable cfg.notFoundComponent
  , errorComponent: toNullable cfg.errorComponent
  }
  where
  compileValidator :: SearchValidator search -> Foreign -> Effect search
  compileValidator v raw = case v raw of
    Right ok -> pure ok
    Left msg -> throwException (error ("Invalid search params: " <> msg))

  compileHook
    :: forall a
     . ({ params :: Record params, search :: search } -> Aff (RouteOutcome a))
    -> { params :: Record params, search :: search }
    -> Effect (Promise a)
  compileHook fn ctx = fromAff (fn ctx >>= runRouteOutcome)
