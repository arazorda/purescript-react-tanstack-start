-- | Type-safe route handles, route outcomes, and route definitions for TanStack Router.
-- |
-- | Safety invariants enforced statically:
-- | - `defineStaticRoute` passes `StaticRouteApi` (calling `useLoaderData` is a compile error).
-- | - `defineRoute` passes `LoadedRouteApi` (locks `useLoaderData` to `loaderData`, with
-- |   automatic lossless `Wire` encoding/decoding across SSR hydration & client navigation).
-- | - `SearchParser` is total (`Foreign -> search`), so malformed URL query strings can
-- |   never crash a route at runtime.
-- | - Component factories take `Effect (ReactComponent {})`, eliminating `unsafePerformEffect`
-- |   from user route code.
module TanStack.Router.Route
  ( RouteHandle
  , SearchCodec
  , searchObject
  , emptySearch
  , PreloadStrategy(..)
  , preloadStrategyToRaw
  , RouterOptions
  , defaultRouterOptions
  , CompiledRouterOptions
  , defineRouterOptions
  , routePath
  , routeParseSearch
  , routeSerializeSearch
  , unsafeRouteHandle
  , unsafeRouteHandleWithSearch
  , StaticRouteApi
  , LoadedRouteApi
  , class HasRouteApi
  , routeApiPath
  , routeApiParseSearch
  , decodeLoaderWire
  , RedirectTarget
  , redirectTo
  , redirectToWithSearch
  , redirectExternal
  , RouteOutcome(..)
  , HeadMeta
  , emptyHeadMeta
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
import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable, toNullable)
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Class (liftEffect)
import Effect.Unsafe (unsafePerformEffect)
import Foreign (Foreign)
import Foreign.Object (Object)
import Foreign.Object as Object
import React.Basic (ReactComponent)
import TanStack.Router.Serializable (class Wire, WireValue, fromWire, toWire)
import Unsafe.Coerce (unsafeCoerce)

-- | Bidirectional, total URL search parameter codec.
-- | - `parse` is total (`Foreign -> search`): untrusted query strings never crash a route.
-- | - `serialize` produces clean, human-readable URL query objects (e.g. omitting `Nothing` keys).
type SearchCodec search =
  { parse :: Foreign -> search
  , serialize :: search -> Foreign
  }

-- | Safely construct a URL search payload from a `Foreign.Object String` (no JS FFI needed).
searchObject :: Object String -> Foreign
searchObject = unsafeCoerce

-- | Empty URL search payload (`{}`).
emptySearch :: Foreign
emptySearch = searchObject Object.empty

-- | Exhaustive preload strategy ADT (invalid string preload values are unrepresentable).
data PreloadStrategy
  = PreloadIntent
  | PreloadViewport
  | PreloadRender
  | PreloadFalse

derive instance Eq PreloadStrategy

preloadStrategyToRaw :: forall a. PreloadStrategy -> a
preloadStrategyToRaw = case _ of
  PreloadIntent -> unsafeCoerce "intent"
  PreloadViewport -> unsafeCoerce "viewport"
  PreloadRender -> unsafeCoerce "render"
  PreloadFalse -> unsafeCoerce false

-- | PureScript-native TanStack Router configuration (exported from optional `src/Router.purs`).
type RouterOptions =
  { defaultPreload :: PreloadStrategy
  , scrollRestoration :: Boolean
  , defaultPreloadStaleTime :: Maybe Int
  }

defaultRouterOptions :: RouterOptions
defaultRouterOptions =
  { defaultPreload: PreloadIntent
  , scrollRestoration: true
  , defaultPreloadStaleTime: Nothing
  }

foreign import data CompiledRouterOptions :: Type

defineRouterOptions :: RouterOptions -> CompiledRouterOptions
defineRouterOptions opts =
  unsafeCoerce
    { defaultPreload: preloadStrategyToRaw opts.defaultPreload :: Foreign
    , scrollRestoration: opts.scrollRestoration
    , defaultPreloadStaleTime: toNullable opts.defaultPreloadStaleTime
    }

-- | A phantom-typed handle identifying a route by its literal path, required path
-- | parameters row, and URL `SearchCodec`.
newtype RouteHandle (path :: Symbol) (params :: Row Type) (search :: Type) =
  RouteHandle
    { path :: String
    , parseSearch :: Foreign -> search
    , serializeSearch :: search -> Foreign
    }

routePath :: forall path params search. RouteHandle path params search -> String
routePath (RouteHandle r) = r.path

routeParseSearch :: forall path params search. RouteHandle path params search -> Foreign -> search
routeParseSearch (RouteHandle r) = r.parseSearch

routeSerializeSearch :: forall path params search. RouteHandle path params search -> search -> Foreign
routeSerializeSearch (RouteHandle r) = r.serializeSearch

-- | Internal constructor used only by generated `Generated.Routes` manifests (no search params).
unsafeRouteHandle :: forall path params. String -> RouteHandle path params Unit
unsafeRouteHandle p = RouteHandle
  { path: p
  , parseSearch: \_ -> unit
  , serializeSearch: \_ -> unsafeCoerce {}
  }

-- | Internal constructor used only by generated `Generated.Routes` manifests (with `*Search.purs`).
unsafeRouteHandleWithSearch
  :: forall path params search
   . String
  -> SearchCodec search
  -> RouteHandle path params search
unsafeRouteHandleWithSearch p codec = RouteHandle
  { path: p
  , parseSearch: codec.parse
  , serializeSearch: codec.serialize
  }

-- | API handle for static (loader-less) routes.
-- | `useParams` and `useSearch` are available; calling `useLoaderData` is a compile error.
newtype StaticRouteApi (path :: Symbol) (params :: Row Type) (search :: Type) =
  StaticRouteApi
    { path :: String
    , parseSearch :: Foreign -> search
    }

-- | API handle for routes with a loader.
-- | Carries the route path, search parser, and `fromWire` decoder for lossless `useLoaderData`.
newtype LoadedRouteApi (path :: Symbol) (params :: Row Type) (search :: Type) (loaderData :: Type) =
  LoadedRouteApi
    { path :: String
    , parseSearch :: Foreign -> search
    , decode :: WireValue -> loaderData
    }

class HasRouteApi api (path :: Symbol) (params :: Row Type) (search :: Type) | api -> path params search where
  routeApiPath :: api -> String
  routeApiParseSearch :: api -> Foreign -> search

instance HasRouteApi (StaticRouteApi path params search) path params search where
  routeApiPath (StaticRouteApi r) = r.path
  routeApiParseSearch (StaticRouteApi r) = r.parseSearch

instance HasRouteApi (LoadedRouteApi path params search loaderData) path params search where
  routeApiPath (LoadedRouteApi r) = r.path
  routeApiParseSearch (LoadedRouteApi r) = r.parseSearch

decodeLoaderWire
  :: forall path params search loaderData
   . LoadedRouteApi path params search loaderData
  -> WireValue
  -> loaderData
decodeLoaderWire (LoadedRouteApi r) = r.decode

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

-- | Create a type-safe internal redirect with both params and encoded URL search state.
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
    , search: routeSerializeSearch handle search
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
  { component :: Effect (ReactComponent {})
  , head :: Maybe (Effect HeadMeta)
  , notFoundComponent :: Maybe (Effect (ReactComponent {}))
  , errorComponent :: Maybe (Effect (ReactComponent { error :: Foreign }))
  }

-- | Define the root layout route (`Routes.Root`).
defineRootRoute :: RootRouteConfig -> CompiledRouteSpec
defineRootRoute cfg = makeRouteOptions_
  { routePath: "__root__"
  , component: unsafePerformEffect cfg.component
  , head: compileHead cfg.head
  , notFoundComponent: toNullable (map unsafePerformEffect cfg.notFoundComponent)
  , errorComponent: toNullable (map unsafePerformEffect cfg.errorComponent)
  }

type StaticRouteConfig (path :: Symbol) (params :: Row Type) (search :: Type) =
  { component :: StaticRouteApi path params search -> Effect (ReactComponent {})
  , beforeLoad :: Maybe ({ params :: Record params, search :: search } -> Aff (RouteOutcome Unit))
  , head :: Maybe (Effect HeadMeta)
  , notFoundComponent :: Maybe (Effect (ReactComponent {}))
  , errorComponent :: Maybe (Effect (ReactComponent { error :: Foreign }))
  }

-- | Define a static route with no loader (`useLoaderData` is a compile error)
-- | and no search params (`search = Unit`).
defineStaticRoute
  :: forall path params
   . RouteHandle path params Unit
  -> StaticRouteConfig path params Unit
  -> CompiledRouteSpec
defineStaticRoute handle cfg =
  makeRouteOptions_
    { routePath: routePath handle
    , component: unsafePerformEffect (cfg.component (StaticRouteApi { path: routePath handle, parseSearch: routeParseSearch handle }))
    , validateSearch: toNullable (Nothing :: Maybe (Foreign -> Foreign))
    , beforeLoad: toNullable $ map compileBeforeLoad cfg.beforeLoad
    , loader: toNullable (Nothing :: Maybe ({ params :: Record params, search :: Foreign } -> Effect (Promise WireValue)))
    , head: compileHead cfg.head
    , notFoundComponent: toNullable (map unsafePerformEffect cfg.notFoundComponent)
    , errorComponent: toNullable (map unsafePerformEffect cfg.errorComponent)
    }
  where
  compileBeforeLoad
    :: ({ params :: Record params, search :: Unit } -> Aff (RouteOutcome Unit))
    -> { params :: Record params, search :: Foreign }
    -> Effect (Promise Unit)
  compileBeforeLoad fn ctx = fromAff (fn { params: ctx.params, search: unit } >>= runRouteOutcome)

-- | Define a static route with its paired `*Search.purs` codec and no loader.
defineStaticRouteWithSearch
  :: forall path params search
   . RouteHandle path params search
  -> StaticRouteConfig path params search
  -> CompiledRouteSpec
defineStaticRouteWithSearch handle cfg =
  makeRouteOptions_
    { routePath: routePath handle
    , component: unsafePerformEffect (cfg.component (StaticRouteApi { path: routePath handle, parseSearch: routeParseSearch handle }))
    , validateSearch: toNullable $ Just (\raw -> routeSerializeSearch handle (routeParseSearch handle raw))
    , beforeLoad: toNullable $ map compileBeforeLoad cfg.beforeLoad
    , loader: toNullable (Nothing :: Maybe ({ params :: Record params, search :: Foreign } -> Effect (Promise WireValue)))
    , head: compileHead cfg.head
    , notFoundComponent: toNullable (map unsafePerformEffect cfg.notFoundComponent)
    , errorComponent: toNullable (map unsafePerformEffect cfg.errorComponent)
    }
  where
  compileBeforeLoad
    :: ({ params :: Record params, search :: search } -> Aff (RouteOutcome Unit))
    -> { params :: Record params, search :: Foreign }
    -> Effect (Promise Unit)
  compileBeforeLoad fn ctx =
    fromAff (fn { params: ctx.params, search: routeParseSearch handle ctx.search } >>= runRouteOutcome)

type RouteConfig (path :: Symbol) (params :: Row Type) (search :: Type) (loaderData :: Type) =
  { component :: LoadedRouteApi path params search loaderData -> Effect (ReactComponent {})
  , loader :: { params :: Record params, search :: search } -> Aff (RouteOutcome loaderData)
  , beforeLoad :: Maybe ({ params :: Record params, search :: search } -> Aff (RouteOutcome Unit))
  , head :: Maybe (Effect HeadMeta)
  , notFoundComponent :: Maybe (Effect (ReactComponent {}))
  , errorComponent :: Maybe (Effect (ReactComponent { error :: Foreign }))
  }

-- | Define a route with a required loader and no search parameters (`search = Unit`).
-- | `loaderData` is encoded via `Wire` so ADTs (`Maybe`, `Either`, `Tuple`) round-trip
-- | losslessly across SSR hydration and client navigation.
defineRoute
  :: forall path params loaderData
   . Wire loaderData
  => RouteHandle path params Unit
  -> RouteConfig path params Unit loaderData
  -> CompiledRouteSpec
defineRoute handle cfg =
  let
    api = LoadedRouteApi { path: routePath handle, parseSearch: routeParseSearch handle, decode: fromWire }
  in
    makeRouteOptions_
      { routePath: routePath handle
      , component: unsafePerformEffect (cfg.component api)
      , validateSearch: toNullable (Nothing :: Maybe (Foreign -> Foreign))
      , beforeLoad: toNullable $ map compileBeforeLoad cfg.beforeLoad
      , loader: toNullable $ Just compileLoader
      , head: compileHead cfg.head
      , notFoundComponent: toNullable (map unsafePerformEffect cfg.notFoundComponent)
      , errorComponent: toNullable (map unsafePerformEffect cfg.errorComponent)
      }
  where
  compileBeforeLoad
    :: ({ params :: Record params, search :: Unit } -> Aff (RouteOutcome Unit))
    -> { params :: Record params, search :: Foreign }
    -> Effect (Promise Unit)
  compileBeforeLoad fn ctx = fromAff (fn { params: ctx.params, search: unit } >>= runRouteOutcome)

  compileLoader
    :: { params :: Record params, search :: Foreign }
    -> Effect (Promise WireValue)
  compileLoader ctx = fromAff (toWire <$> (cfg.loader { params: ctx.params, search: unit } >>= runRouteOutcome))

-- | Define a route with its paired `*Search.purs` codec and a required `Wire`-encoded loader.
defineRouteWithSearch
  :: forall path params search loaderData
   . Wire loaderData
  => RouteHandle path params search
  -> RouteConfig path params search loaderData
  -> CompiledRouteSpec
defineRouteWithSearch handle cfg =
  let
    api = LoadedRouteApi { path: routePath handle, parseSearch: routeParseSearch handle, decode: fromWire }
  in
    makeRouteOptions_
      { routePath: routePath handle
      , component: unsafePerformEffect (cfg.component api)
      , validateSearch: toNullable $ Just (\raw -> routeSerializeSearch handle (routeParseSearch handle raw))
      , beforeLoad: toNullable $ map compileBeforeLoad cfg.beforeLoad
      , loader: toNullable $ Just compileLoader
      , head: compileHead cfg.head
      , notFoundComponent: toNullable (map unsafePerformEffect cfg.notFoundComponent)
      , errorComponent: toNullable (map unsafePerformEffect cfg.errorComponent)
      }
  where
  compileBeforeLoad
    :: ({ params :: Record params, search :: search } -> Aff (RouteOutcome Unit))
    -> { params :: Record params, search :: Foreign }
    -> Effect (Promise Unit)
  compileBeforeLoad fn ctx =
    fromAff (fn { params: ctx.params, search: routeParseSearch handle ctx.search } >>= runRouteOutcome)

  compileLoader
    :: { params :: Record params, search :: Foreign }
    -> Effect (Promise WireValue)
  compileLoader ctx =
    fromAff (toWire <$> (cfg.loader { params: ctx.params, search: routeParseSearch handle ctx.search } >>= runRouteOutcome))
