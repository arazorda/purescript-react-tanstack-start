-- | Type-safe route handles, selective SSR narrowing proofs, pathless layouts,
-- | route context propagation, precision `loaderDeps`, and split-view route definitions.
-- |
-- | Static safety invariants:
-- | - `defineStaticRoute` passes `StaticRouteApi` (`useLoaderData` is a compile error).
-- | - `defineRoute` / `defineSplitRoute` passes `LoadedRouteApi` with automatic `Wire` decoding.
-- | - `defineRouteWithSearch` requires `loaderDeps :: search -> deps` and passes ONLY `deps`
-- |   (not raw `search`) to `loader`, preventing over-fetching and stale-dep bugs.
-- | - `restrictSSR` enforces TanStack Start's top-down SSR inheritance (`SSRFull -> SSRDataOnly
-- |   -> SSRClientOnly`) at compile time; widening a parent's SSR mode is a compile error.
-- | - `defineClientOnlyRoute` accepts `ClientM` ONLY on `SSRClientOnly` route handles.
-- | - `defineLayoutRoute` forces `beforeLoad` to return `Record ownCtx` matching the layout's
-- |   paired `*Context.purs` row, which automatically propagates into child `RouteHandle`s.
-- | - `head` and `headers` receive `Maybe loaderData`, preventing runtime crashes on 404/error.
module TanStack.Router.Route
  ( Location
  , AbortSignal
  , isAborted
  , onAbort
  , SSRFull(..)
  , SSRDataOnly(..)
  , SSRClientOnly(..)
  , SSRMode(..)
  , ssrModeToRaw
  , class IsSSRMode
  , staticSsrToRaw
  , class CanRestrictSSR
  , NotFoundMode(..)
  , notFoundModeToRaw
  , SearchCodec
  , searchObject
  , emptySearch
  , PreloadStrategy(..)
  , preloadStrategyToRaw
  , RouterOptions
  , defaultRouterOptions
  , CompiledRouterOptions
  , defineRouterOptions
  , RouteHandle
  , LayoutHandle
  , routePath
  , routeId
  , routeParseSearch
  , routeSerializeSearch
  , routeSsrOverride
  , layoutId
  , layoutSsrOverride
  , restrictSSR
  , restrictLayoutSSR
  , unsafeRouteHandle
  , unsafeRouteHandleWithSearch
  , unsafeLayoutHandle
  , StaticRouteApi
  , LoadedRouteApi
  , staticRouteApi
  , class HasRouteApi
  , routeApiId
  , routeApiPath
  , routeApiParseSearch
  , decodeLoaderWire
  , RedirectTarget(..)
  , redirectTo
  , redirectToWithSearch
  , redirectExternal
  , redirectToLocale
  , rawRedirect
  , RouteOutcome(..)
  , HeadMeta
  , HeadScript
  , externalScript
  , inlineScript
  , JsonLd
  , jsonLd
  , emptyHeadMeta
  , ErrorComponentProps
  , BeforeLoadContext
  , LoaderContext
  , StaticHeadContext
  , HeadContext
  , RouteLifecycle
  , defaultLifecycle
  , StaticRouteLifecycle
  , defaultStaticLifecycle
  , SplitRouteLifecycle
  , defaultSplitLifecycle
  , RootRouteConfig
  , RootRouteFields
  , defineRootRoute
  , LocalizedRootRouteConfig
  , defineLocalizedRootRoute
  , StaticRouteConfig
  , defineStaticRoute
  , defineStaticRouteWithSearch
  , ClientOnlyRouteConfig
  , defineClientOnlyRoute
  , RouteConfig
  , defineRoute
  , SearchRouteConfig
  , defineRouteWithSearch
  , ContextRouteConfig
  , defineRouteWithContext
  , SplitRouteConfig
  , defineSplitRoute
  , SplitSearchRouteConfig
  , defineSplitRouteWithSearch
  , SplitStaticRouteConfig
  , defineSplitStaticRoute
  , RouteViewConfig
  , CompiledRouteView
  , defineRouteView
  , LayoutRouteConfig
  , defineLayoutRoute
  , CompiledRouteSpec
  , runRouteOutcome
  , throwRedirect
  , throwNotFound
  , throwRawRedirect
  ) where

import Prelude

import Control.Promise (Promise, fromAff)
import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable, toMaybe, toNullable)
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Class (liftEffect)
import Effect.Uncurried (EffectFn1, EffectFn2, runEffectFn1, runEffectFn2)
import Foreign (Foreign)
import Foreign.Object (Object)
import Foreign.Object as Object
import Prim.Row (class Nub, class Union)
import React.Basic (ReactComponent)
import React.Basic.DOM (TrustedHtml)
import TanStack.Router.ClientM (ClientM)
import TanStack.Router.Locale (InstallLocales, LocaleRouting, Locales, Localization, RawLocalization, installLocales, localizationFromRaw, localizedHref)
import TanStack.Router.Serializable (class PlainJson, class Wire, WireValue, fromWire, toPlainJson, toWire)
import Unsafe.Coerce (unsafeCoerce)

type Location =
  { href :: String
  , pathname :: String
  , searchStr :: String
  , hash :: String
  }

-- | Web `AbortSignal` passed into route `beforeLoad`, `loader`, and server requests.
foreign import data AbortSignal :: Type

isAborted :: AbortSignal -> Effect Boolean
isAborted = runEffectFn1 isAborted_

-- | Register an abort listener and return an unsubscribe cleanup effect.
onAbort :: AbortSignal -> Effect Unit -> Effect (Effect Unit)
onAbort sig cb = runEffectFn2 onAbort_ sig cb

-- | Type-level Selective SSR mode markers for compile-time parent -> child narrowing.
data SSRFull = SSRFull
data SSRDataOnly = SSRDataOnly
data SSRClientOnly = SSRClientOnly

-- | Value-level Selective SSR mode ADT for `StartOptions` / dynamic SSR configuration.
data SSRMode
  = ModeSSRFull
  | ModeSSRDataOnly
  | ModeSSRClientOnly

derive instance Eq SSRMode

ssrModeToRaw :: SSRMode -> Foreign
ssrModeToRaw = case _ of
  ModeSSRFull -> unsafeCoerce true
  ModeSSRDataOnly -> unsafeCoerce "data-only"
  ModeSSRClientOnly -> unsafeCoerce false

class IsSSRMode mode where
  staticSsrToRaw :: mode -> Foreign

instance IsSSRMode SSRFull where
  staticSsrToRaw _ = ssrModeToRaw ModeSSRFull

instance IsSSRMode SSRDataOnly where
  staticSsrToRaw _ = ssrModeToRaw ModeSSRDataOnly

instance IsSSRMode SSRClientOnly where
  staticSsrToRaw _ = ssrModeToRaw ModeSSRClientOnly

-- | Compile-time proof of TanStack Start's Selective SSR inheritance rule:
-- | a child route may only stay equal or become MORE restrictive than its parent
-- | (`SSRFull -> SSRDataOnly -> SSRClientOnly`), never widen back up.
class CanRestrictSSR :: Type -> Type -> Constraint
class CanRestrictSSR parent child

instance CanRestrictSSR SSRFull SSRFull
instance CanRestrictSSR SSRFull SSRDataOnly
instance CanRestrictSSR SSRFull SSRClientOnly
instance CanRestrictSSR SSRDataOnly SSRDataOnly
instance CanRestrictSSR SSRDataOnly SSRClientOnly
instance CanRestrictSSR SSRClientOnly SSRClientOnly

-- | Exhaustive TanStack Router `notFoundMode` ADT.
data NotFoundMode
  = NotFoundFuzzy
  | NotFoundRoot

derive instance Eq NotFoundMode

notFoundModeToRaw :: NotFoundMode -> String
notFoundModeToRaw = case _ of
  NotFoundFuzzy -> "fuzzy"
  NotFoundRoot -> "root"

-- | Bidirectional, total URL search parameter codec.
type SearchCodec search =
  { parse :: Foreign -> search
  , serialize :: search -> Foreign
  }

-- | Safely construct a URL search payload from a `Foreign.Object String`.
searchObject :: Object String -> Foreign
searchObject = unsafeCoerce

-- | Empty URL search payload (`{}`).
emptySearch :: Foreign
emptySearch = searchObject Object.empty

-- | Exhaustive preload strategy ADT.
data PreloadStrategy
  = PreloadIntent
  | PreloadViewport
  | PreloadRender
  | PreloadFalse

derive instance Eq PreloadStrategy

preloadStrategyToRaw :: PreloadStrategy -> Foreign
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
  , notFoundMode :: NotFoundMode
  , defaultStaleTime :: Maybe Int
  , defaultGcTime :: Maybe Int
  , defaultPendingMs :: Maybe Int
  , defaultPendingMinMs :: Maybe Int
  -- | Languages served from the same route files (see `TanStack.Router.Locale`).
  , locales :: Maybe LocaleRouting
  }

defaultRouterOptions :: RouterOptions
defaultRouterOptions =
  { defaultPreload: PreloadIntent
  , scrollRestoration: true
  , defaultPreloadStaleTime: Nothing
  , notFoundMode: NotFoundFuzzy
  , defaultStaleTime: Nothing
  , defaultGcTime: Nothing
  , defaultPendingMs: Nothing
  , defaultPendingMinMs: Nothing
  , locales: Nothing
  }

foreign import data CompiledRouterOptions :: Type

defineRouterOptions :: RouterOptions -> CompiledRouterOptions
defineRouterOptions opts =
  unsafeCoerce
    { defaultPreload: preloadStrategyToRaw opts.defaultPreload :: Foreign
    , scrollRestoration: opts.scrollRestoration
    , defaultPreloadStaleTime: toNullable opts.defaultPreloadStaleTime
    , notFoundMode: notFoundModeToRaw opts.notFoundMode
    , defaultStaleTime: toNullable opts.defaultStaleTime
    , defaultGcTime: toNullable opts.defaultGcTime
    , defaultPendingMs: toNullable opts.defaultPendingMs
    , defaultPendingMinMs: toNullable opts.defaultPendingMinMs
    , installLocales: toNullable (map installLocales opts.locales) :: Nullable InstallLocales
    }

-- | Phantom-typed route handle carrying URL path, TanStack route ID (differs from path
-- | under pathless layouts), required path params, URL search codec, inherited parent
-- | layout context row, and inherited Selective SSR mode.
newtype RouteHandle (path :: Symbol) (params :: Row Type) (search :: Type) (parentCtx :: Row Type) (parentSSR :: Type) =
  RouteHandle
    { path :: String
    , routeId :: String
    , parseSearch :: Foreign -> search
    , serializeSearch :: search -> Foreign
    , ssrOverride :: Maybe Foreign
    }

type role RouteHandle nominal nominal nominal nominal nominal

-- | Phantom-typed handle for a pathless layout route (`Routes/Layout<Name>.purs`).
-- | `ownCtx` is statically tied to the layout's paired `*Context.purs` row.
newtype LayoutHandle (id :: Symbol) (params :: Row Type) (parentCtx :: Row Type) (ownCtx :: Row Type) (parentSSR :: Type) =
  LayoutHandle
    { routeId :: String
    , ssrOverride :: Maybe Foreign
    }

type role LayoutHandle nominal nominal nominal nominal nominal

routePath :: forall path params search ctx ssr. RouteHandle path params search ctx ssr -> String
routePath (RouteHandle r) = r.path

routeId :: forall path params search ctx ssr. RouteHandle path params search ctx ssr -> String
routeId (RouteHandle r) = r.routeId

routeParseSearch :: forall path params search ctx ssr. RouteHandle path params search ctx ssr -> Foreign -> search
routeParseSearch (RouteHandle r) = r.parseSearch

routeSerializeSearch :: forall path params search ctx ssr. RouteHandle path params search ctx ssr -> search -> Foreign
routeSerializeSearch (RouteHandle r) = r.serializeSearch

routeSsrOverride :: forall path params search ctx ssr. RouteHandle path params search ctx ssr -> Maybe Foreign
routeSsrOverride (RouteHandle r) = r.ssrOverride

layoutId :: forall id params parentCtx ownCtx ssr. LayoutHandle id params parentCtx ownCtx ssr -> String
layoutId (LayoutHandle r) = r.routeId

layoutSsrOverride :: forall id params parentCtx ownCtx ssr. LayoutHandle id params parentCtx ownCtx ssr -> Maybe Foreign
layoutSsrOverride (LayoutHandle r) = r.ssrOverride

-- | Statically narrow a route's Selective SSR mode (`SSRFull -> SSRDataOnly -> SSRClientOnly`).
-- | Attempting to widen a parent layout's SSR mode is a compile-time error.
restrictSSR
  :: forall path params search ctx parentSSR childSSR
   . CanRestrictSSR parentSSR childSSR
  => IsSSRMode childSSR
  => childSSR
  -> RouteHandle path params search ctx parentSSR
  -> RouteHandle path params search ctx childSSR
restrictSSR mode (RouteHandle r) =
  RouteHandle (r { ssrOverride = Just (staticSsrToRaw mode) })

-- | Statically narrow a pathless layout route's Selective SSR mode.
restrictLayoutSSR
  :: forall id params parentCtx ownCtx parentSSR childSSR
   . CanRestrictSSR parentSSR childSSR
  => IsSSRMode childSSR
  => childSSR
  -> LayoutHandle id params parentCtx ownCtx parentSSR
  -> LayoutHandle id params parentCtx ownCtx childSSR
restrictLayoutSSR mode (LayoutHandle r) =
  LayoutHandle (r { ssrOverride = Just (staticSsrToRaw mode) })

-- | Internal constructor used by generated `Generated.Routes` manifests (no search params).
unsafeRouteHandle :: forall path params ctx ssr. String -> String -> RouteHandle path params Unit ctx ssr
unsafeRouteHandle id p = RouteHandle
  { path: p
  , routeId: id
  , parseSearch: \_ -> unit
  , serializeSearch: \_ -> unsafeCoerce {}
  , ssrOverride: Nothing
  }

-- | Internal constructor used by generated `Generated.Routes` manifests (with `*Search.purs`).
unsafeRouteHandleWithSearch
  :: forall path params search ctx ssr
   . String
  -> String
  -> SearchCodec search
  -> RouteHandle path params search ctx ssr
unsafeRouteHandleWithSearch id p codec = RouteHandle
  { path: p
  , routeId: id
  , parseSearch: codec.parse
  , serializeSearch: codec.serialize
  , ssrOverride: Nothing
  }

-- | Internal constructor used by generated `Generated.Routes` manifests for pathless layouts.
unsafeLayoutHandle :: forall id params parentCtx ownCtx ssr. String -> LayoutHandle id params parentCtx ownCtx ssr
unsafeLayoutHandle id = LayoutHandle
  { routeId: id
  , ssrOverride: Nothing
  }

-- | API handle for static (loader-less) routes.
-- | `useParams`, `useSearch`, and `useRouteContext` are available; `useLoaderData` is a compile error.
newtype StaticRouteApi (path :: Symbol) (params :: Row Type) (search :: Type) (ctx :: Row Type) =
  StaticRouteApi
    { routeId :: String
    , path :: String
    , parseSearch :: Foreign -> search
    }

type role StaticRouteApi nominal nominal nominal nominal

-- | API handle for routes with a loader.
-- | Carries route ID, path, search parser, context row, and `fromWire` decoder.
newtype LoadedRouteApi (path :: Symbol) (params :: Row Type) (search :: Type) (ctx :: Row Type) (loaderData :: Type) =
  LoadedRouteApi
    { routeId :: String
    , path :: String
    , parseSearch :: Foreign -> search
    , decode :: WireValue -> loaderData
    }

type role LoadedRouteApi nominal nominal nominal nominal nominal

-- | Construct a `StaticRouteApi` from a `RouteHandle` (used by split `*View.purs` routes).
staticRouteApi
  :: forall path params search ctx ssr
   . RouteHandle path params search ctx ssr
  -> StaticRouteApi path params search ctx
staticRouteApi h = StaticRouteApi
  { routeId: routeId h
  , path: routePath h
  , parseSearch: routeParseSearch h
  }

-- The decoder must be fixed by the loader, never selected by a view.
loadedRouteApi
  :: forall path params search ctx ssr loaderData
   . Wire loaderData
  => RouteHandle path params search ctx ssr
  -> LoadedRouteApi path params search ctx loaderData
loadedRouteApi h = LoadedRouteApi
  { routeId: routeId h
  , path: routePath h
  , parseSearch: routeParseSearch h
  , decode: fromWire
  }

class HasRouteApi api (path :: Symbol) (params :: Row Type) (search :: Type) (ctx :: Row Type) | api -> path params search ctx where
  routeApiId :: api -> String
  routeApiPath :: api -> String
  routeApiParseSearch :: api -> Foreign -> search

instance HasRouteApi (StaticRouteApi path params search ctx) path params search ctx where
  routeApiId (StaticRouteApi r) = r.routeId
  routeApiPath (StaticRouteApi r) = r.path
  routeApiParseSearch (StaticRouteApi r) = r.parseSearch

instance HasRouteApi (LoadedRouteApi path params search ctx loaderData) path params search ctx where
  routeApiId (LoadedRouteApi r) = r.routeId
  routeApiPath (LoadedRouteApi r) = r.path
  routeApiParseSearch (LoadedRouteApi r) = r.parseSearch

decodeLoaderWire
  :: forall path params search ctx loaderData
   . LoadedRouteApi path params search ctx loaderData
  -> WireValue
  -> loaderData
decodeLoaderWire (LoadedRouteApi r) = r.decode

-- | A validated redirect target (internal type-safe route, external URL, or forwarded server redirect).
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
  | RawRedirect Foreign

-- | Create a type-safe internal redirect to a known route with its exact params.
redirectTo
  :: forall path params search ctx ssr
   . RouteHandle path params search ctx ssr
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
  :: forall path params search ctx ssr
   . RouteHandle path params search ctx ssr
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

-- | Redirect to the current page in another language. This loads a new document.
-- | `redirectTo` keeps the current language.
redirectToLocale :: forall locale. Locales locale -> locale -> Localization -> RedirectTarget
redirectToLocale locales locale localization =
  RawRedirect (documentRedirect_ (localizedHref locales locale localization))

foreign import documentRedirect_ :: String -> Foreign

-- | Wrap a raw TanStack redirect object (e.g. forwarded from `ServerFnError.RedirectError`).
rawRedirect :: Foreign -> RedirectTarget
rawRedirect = RawRedirect

-- | Explicit outcome of a route `loader` or `beforeLoad` hook.
data RouteOutcome a
  = Ok a
  | Redirect RedirectTarget
  | NotFound

derive instance Functor RouteOutcome

type HeadMeta =
  { title :: Maybe String
  , meta :: Array (Object String)
  , links :: Array (Object String)
  , scripts :: Array HeadScript
  , jsonLd :: Array JsonLd
  }

-- | A `<script>` in the document head.
foreign import data HeadScript :: Type

-- | Load a script from a URL, with extra attributes such as `async`.
externalScript :: String -> Object String -> HeadScript
externalScript src attributes = unsafeCoerce (Object.insert "src" src (Object.delete "children" attributes))

-- | Run a script written in the page. A `</script>` in it would end the tag, so it takes
-- | `TrustedHtml`. For structured data, use `jsonLd`.
inlineScript :: TrustedHtml -> Object String -> HeadScript
inlineScript code attributes = unsafeCoerce (Object.insert "children" (unsafeCoerce code) attributes)

-- | Structured data for search engines. TanStack Router escapes the text in it.
foreign import data JsonLd :: Type

jsonLd :: forall a. PlainJson a => a -> JsonLd
jsonLd value = unsafeCoerce (Object.singleton "script:ld+json" (toPlainJson value))

emptyHeadMeta :: HeadMeta
emptyHeadMeta =
  { title: Nothing
  , meta: []
  , links: []
  , scripts: []
  , jsonLd: []
  }

-- | Props passed to a route `errorComponent`, including TanStack Router's `reset` callback.
type ErrorComponentProps =
  { error :: Foreign
  , reset :: Effect Unit
  }

-- | Full context passed into a route's `beforeLoad` hook.
type BeforeLoadContext (params :: Row Type) (search :: Type) (ctx :: Row Type) =
  { params :: Record params
  , search :: search
  , context :: Record ctx
  , location :: Location
  , localization :: Localization
  , signal :: AbortSignal
  , preload :: Boolean
  }

-- | Full context passed into a route's `loader` hook.
type LoaderContext (params :: Row Type) (deps :: Type) (ctx :: Row Type) =
  { params :: Record params
  , deps :: deps
  , context :: Record ctx
  , localization :: Localization
  , signal :: AbortSignal
  , preload :: Boolean
  }

-- | Context passed to `head` and `headers` on static routes.
type StaticHeadContext (params :: Row Type) (ctx :: Row Type) =
  { params :: Record params
  , context :: Record ctx
  , localization :: Localization
  }

-- | Context passed to `head` and `headers` on loaded routes.
-- | `loaderData` is `Maybe` because TanStack Router may invoke `head` on 404/error states.
type HeadContext (params :: Row Type) (ctx :: Row Type) (loaderData :: Type) =
  { params :: Record params
  , loaderData :: Maybe loaderData
  , context :: Record ctx
  , localization :: Localization
  }

-- | Opaque compiled route options consumed by generated TanStack route shims.
foreign import data CompiledRouteSpec :: Type

-- | Opaque compiled lazy UI view consumed by generated split-route shims (`*View.purs`).
foreign import data CompiledRouteView :: Type

-- Run a component factory at most once, on first render. Running it at import would let
-- one route that reads `window` break every page of the app.
foreign import once_ :: forall p. Effect (ReactComponent p) -> Effect (ReactComponent p)
foreign import clientOnce_ :: ClientM (ReactComponent {}) -> Effect (ReactComponent {})
foreign import isAborted_ :: EffectFn1 AbortSignal Boolean
foreign import onAbort_ :: EffectFn2 AbortSignal (Effect Unit) (Effect Unit)
foreign import throwRedirect :: forall r a. Record r -> Effect a
foreign import throwRawRedirect :: forall a. Foreign -> Effect a
foreign import throwNotFound :: forall a. Effect a
foreign import makeRouteOptions_ :: forall r. Record r -> CompiledRouteSpec
foreign import makeRouteView_ :: forall r. Record r -> CompiledRouteView

runRouteOutcome :: forall a. RouteOutcome a -> Aff a
runRouteOutcome = case _ of
  Ok a -> pure a
  NotFound -> liftEffect throwNotFound
  Redirect target -> liftEffect case target of
    RawRedirect raw -> throwRawRedirect raw
    ExternalRedirect { href, statusCode } ->
      case statusCode of
        Just code -> throwRedirect { href, statusCode: code }
        Nothing -> throwRedirect { href }
    InternalRedirect { to, params, search, replace, statusCode } ->
      case statusCode of
        Just code -> throwRedirect { to, params, search, replace, statusCode: code }
        Nothing -> throwRedirect { to, params, search, replace }

type RawHead = { meta :: Array Foreign, links :: Array (Object String), scripts :: Array HeadScript }

formatHeadMeta :: HeadMeta -> RawHead
formatHeadMeta h =
  let
    titleMeta = case h.title of
      Nothing -> []
      Just t -> [ unsafeCoerce { title: t } ]
  in
    { meta: titleMeta <> unsafeCoerce h.meta <> unsafeCoerce h.jsonLd
    , links: h.links
    , scripts: h.scripts
    }

compileRootHead
  :: Maybe (Localization -> Effect HeadMeta)
  -> Nullable ({ raw :: RawLocalization } -> Effect RawHead)
compileRootHead = toNullable <<< map \fn { raw } -> formatHeadMeta <$> fn (localizationFromRaw raw)

type RawHeadContext params =
  { params :: Record params, loaderData :: Nullable WireValue, context :: WireValue, raw :: RawLocalization }

compileStatic
  :: forall params ctx a
   . Wire (Record ctx)
  => Maybe (StaticHeadContext params ctx -> a)
  -> Nullable (RawHeadContext params -> a)
compileStatic = toNullable <<< map \fn raw ->
  fn { params: raw.params, context: fromWire raw.context, localization: localizationFromRaw raw.raw }

compileStaticHead
  :: forall params ctx
   . Wire (Record ctx)
  => Maybe (StaticHeadContext params ctx -> Effect HeadMeta)
  -> Nullable (RawHeadContext params -> Effect RawHead)
compileStaticHead = compileStatic <<< map (map formatHeadMeta <<< _)

compileLoaded
  :: forall params ctx loaderData a
   . Wire (Record ctx)
  => Wire loaderData
  => Maybe (HeadContext params ctx loaderData -> a)
  -> Nullable (RawHeadContext params -> a)
compileLoaded = toNullable <<< map \fn raw ->
  fn
    { params: raw.params
    , loaderData: map fromWire (toMaybe raw.loaderData)
    , context: fromWire raw.context
    , localization: localizationFromRaw raw.raw
    }

compileLoadedHead
  :: forall params ctx loaderData
   . Wire (Record ctx)
  => Wire loaderData
  => Maybe (HeadContext params ctx loaderData -> Effect HeadMeta)
  -> Nullable (RawHeadContext params -> Effect RawHead)
compileLoadedHead = compileLoaded <<< map (map formatHeadMeta <<< _)

-- | Optional lifecycle hooks for single-file loaded routes.
type RouteLifecycle (params :: Row Type) (search :: Type) (ctx :: Row Type) (loaderData :: Type) =
  { beforeLoad :: Maybe (BeforeLoadContext params search ctx -> Aff (RouteOutcome Unit))
  , head :: Maybe (HeadContext params ctx loaderData -> Effect HeadMeta)
  , headers :: Maybe (HeadContext params ctx loaderData -> Object String)
  , pendingComponent :: Maybe (Effect (ReactComponent {}))
  , pendingMs :: Maybe Int
  , pendingMinMs :: Maybe Int
  , staleTime :: Maybe Int
  , gcTime :: Maybe Int
  , notFoundComponent :: Maybe (Effect (ReactComponent {}))
  , errorComponent :: Maybe (Effect (ReactComponent ErrorComponentProps))
  }

defaultLifecycle :: forall params search ctx loaderData. RouteLifecycle params search ctx loaderData
defaultLifecycle =
  { beforeLoad: Nothing
  , head: Nothing
  , headers: Nothing
  , pendingComponent: Nothing
  , pendingMs: Nothing
  , pendingMinMs: Nothing
  , staleTime: Nothing
  , gcTime: Nothing
  , notFoundComponent: Nothing
  , errorComponent: Nothing
  }

-- | Optional lifecycle hooks for static (loader-less) routes.
type StaticRouteLifecycle (params :: Row Type) (search :: Type) (ctx :: Row Type) =
  { beforeLoad :: Maybe (BeforeLoadContext params search ctx -> Aff (RouteOutcome Unit))
  , head :: Maybe (StaticHeadContext params ctx -> Effect HeadMeta)
  , headers :: Maybe (StaticHeadContext params ctx -> Object String)
  , pendingComponent :: Maybe (Effect (ReactComponent {}))
  , pendingMs :: Maybe Int
  , pendingMinMs :: Maybe Int
  , staleTime :: Maybe Int
  , gcTime :: Maybe Int
  , notFoundComponent :: Maybe (Effect (ReactComponent {}))
  , errorComponent :: Maybe (Effect (ReactComponent ErrorComponentProps))
  }

defaultStaticLifecycle :: forall params search ctx. StaticRouteLifecycle params search ctx
defaultStaticLifecycle =
  { beforeLoad: Nothing
  , head: Nothing
  , headers: Nothing
  , pendingComponent: Nothing
  , pendingMs: Nothing
  , pendingMinMs: Nothing
  , staleTime: Nothing
  , gcTime: Nothing
  , notFoundComponent: Nothing
  , errorComponent: Nothing
  }

-- | Optional critical-chunk lifecycle hooks for code-split routes paired with `*View.purs`
-- | (UI components live exclusively in `*View.purs` so zero UI code enters the main chunk).
type SplitRouteLifecycle (params :: Row Type) (search :: Type) (ctx :: Row Type) (loaderData :: Type) =
  { beforeLoad :: Maybe (BeforeLoadContext params search ctx -> Aff (RouteOutcome Unit))
  , head :: Maybe (HeadContext params ctx loaderData -> Effect HeadMeta)
  , headers :: Maybe (HeadContext params ctx loaderData -> Object String)
  , pendingMs :: Maybe Int
  , pendingMinMs :: Maybe Int
  , staleTime :: Maybe Int
  , gcTime :: Maybe Int
  }

defaultSplitLifecycle :: forall params search ctx loaderData. SplitRouteLifecycle params search ctx loaderData
defaultSplitLifecycle =
  { beforeLoad: Nothing
  , head: Nothing
  , headers: Nothing
  , pendingMs: Nothing
  , pendingMinMs: Nothing
  , staleTime: Nothing
  , gcTime: Nothing
  }

type RootRouteConfig = RootRouteFields (Effect HeadMeta)

-- | `RootRouteConfig` whose `head` receives the current language and page.
type LocalizedRootRouteConfig = RootRouteFields (Localization -> Effect HeadMeta)

type RootRouteFields head =
  { component :: Effect (ReactComponent {})
  , head :: Maybe head
  , headers :: Maybe (Effect (Object String))
  , pendingComponent :: Maybe (Effect (ReactComponent {}))
  , notFoundComponent :: Maybe (Effect (ReactComponent {}))
  , errorComponent :: Maybe (Effect (ReactComponent ErrorComponentProps))
  }

-- | Define the root layout route (`Routes.Root`).
defineRootRoute :: RootRouteConfig -> CompiledRouteSpec
defineRootRoute cfg = defineLocalizedRootRoute (cfg { head = map const cfg.head })

-- | Define the root layout route with a `head` that depends on the language.
defineLocalizedRootRoute :: LocalizedRootRouteConfig -> CompiledRouteSpec
defineLocalizedRootRoute cfg = makeRouteOptions_
  { routePath: "__root__"
  , routeId: "__root__"
  , component: once_ cfg.component
  , head: compileRootHead cfg.head
  , headers: toNullable cfg.headers
  , pendingComponent: toNullable (map once_ cfg.pendingComponent)
  , notFoundComponent: toNullable (map once_ cfg.notFoundComponent)
  , errorComponent: toNullable (map once_ cfg.errorComponent)
  }

type StaticRouteConfig (path :: Symbol) (params :: Row Type) (search :: Type) (ctx :: Row Type) =
  { component :: StaticRouteApi path params search ctx -> Effect (ReactComponent {})
  , lifecycle :: StaticRouteLifecycle params search ctx
  }

-- | Define a static route with no loader (`useLoaderData` is a compile error)
-- | and no search params (`search = Unit`).
defineStaticRoute
  :: forall path params ctx ssr
   . Wire (Record ctx)
  => RouteHandle path params Unit ctx ssr
  -> StaticRouteConfig path params Unit ctx
  -> CompiledRouteSpec
defineStaticRoute handle cfg =
  compileStaticRoute handle (routeSsrOverride handle) Nothing
    (once_ (cfg.component (staticRouteApi handle))) cfg.lifecycle

-- | Define a static route with its paired `*Search.purs` codec and no loader.
defineStaticRouteWithSearch
  :: forall path params search ctx ssr
   . Wire (Record ctx)
  => RouteHandle path params search ctx ssr
  -> StaticRouteConfig path params search ctx
  -> CompiledRouteSpec
defineStaticRouteWithSearch handle cfg =
  compileStaticRoute handle (routeSsrOverride handle)
    (Just (routeSerializeSearch handle <<< routeParseSearch handle))
    (once_ (cfg.component (staticRouteApi handle))) cfg.lifecycle

compileStaticRoute
  :: forall path params search ctx ssr
   . Wire (Record ctx)
  => RouteHandle path params search ctx ssr
  -> Maybe Foreign
  -> Maybe (Foreign -> Foreign)
  -> Effect (ReactComponent {})
  -> StaticRouteLifecycle params search ctx
  -> CompiledRouteSpec
compileStaticRoute handle ssr validate component lc =
  makeRouteOptions_
    { routePath: routePath handle
    , routeId: routeId handle
    , component
    , ssr: toNullable ssr
    , validateSearch: toNullable validate
    , beforeLoad: toNullable $ map (compileBeforeLoadUnit (routeParseSearch handle)) lc.beforeLoad
    , loaderDeps: toNullable (Nothing :: Maybe (Foreign -> WireValue))
    , loader: toNullable (Nothing :: Maybe (Foreign -> Effect (Promise WireValue)))
    , head: compileStaticHead lc.head
    , headers: compileStatic lc.headers
    , pendingComponent: toNullable (map once_ lc.pendingComponent)
    , pendingMs: toNullable lc.pendingMs
    , pendingMinMs: toNullable lc.pendingMinMs
    , staleTime: toNullable lc.staleTime
    , gcTime: toNullable lc.gcTime
    , notFoundComponent: toNullable (map once_ lc.notFoundComponent)
    , errorComponent: toNullable (map once_ lc.errorComponent)
    }

type ClientOnlyRouteConfig (path :: Symbol) (params :: Row Type) (search :: Type) (ctx :: Row Type) =
  { component :: StaticRouteApi path params search ctx -> ClientM (ReactComponent {})
  , lifecycle :: StaticRouteLifecycle params search ctx
  }

-- | Define a client-only (`ssr: false`) route whose component factory runs in `ClientM`.
-- | Statically requires `SSRClientOnly` (use `restrictSSR SSRClientOnly Routes.myRoute`),
-- | guaranteeing browser-only APIs can never run during SSR.
defineClientOnlyRoute
  :: forall path params search ctx
   . Wire (Record ctx)
  => RouteHandle path params search ctx SSRClientOnly
  -> ClientOnlyRouteConfig path params search ctx
  -> CompiledRouteSpec
defineClientOnlyRoute handle cfg =
  compileStaticRoute handle (Just (staticSsrToRaw SSRClientOnly)) Nothing
    (clientOnce_ (cfg.component (staticRouteApi handle))) cfg.lifecycle

type RouteConfig (path :: Symbol) (params :: Row Type) (ctx :: Row Type) (loaderData :: Type) =
  { component :: LoadedRouteApi path params Unit ctx loaderData -> Effect (ReactComponent {})
  , loader :: LoaderContext params Unit ctx -> Aff (RouteOutcome loaderData)
  , lifecycle :: RouteLifecycle params Unit ctx loaderData
  }

-- | Define a loaded route with no search params (`search = Unit`) and zero unnecessary `loaderDeps`.
defineRoute
  :: forall path params ctx ssr loaderData
   . Wire (Record ctx)
  => Wire loaderData
  => RouteHandle path params Unit ctx ssr
  -> RouteConfig path params ctx loaderData
  -> CompiledRouteSpec
defineRoute handle cfg =
  let
    split = defineSplitRoute handle { loader: cfg.loader, lifecycle: criticalLifecycle cfg.lifecycle }
  in
    attachView split.route (cfg.component split.api) cfg.lifecycle

-- | Loaded route with search params: `loaderDeps` selects ONLY the minimal cache key
-- | from `search`, and `loader` receives ONLY `deps` — making over-fetching and
-- | undeclared-search-dep bugs impossible at compile time.
type SearchRouteConfig (path :: Symbol) (params :: Row Type) (search :: Type) (deps :: Type) (ctx :: Row Type) (loaderData :: Type) =
  { component :: LoadedRouteApi path params search ctx loaderData -> Effect (ReactComponent {})
  , loaderDeps :: search -> deps
  , loader :: LoaderContext params deps ctx -> Aff (RouteOutcome loaderData)
  , lifecycle :: RouteLifecycle params search ctx loaderData
  }

defineRouteWithSearch
  :: forall path params search deps ctx ssr loaderData
   . Wire (Record ctx)
  => Wire deps
  => Wire loaderData
  => RouteHandle path params search ctx ssr
  -> SearchRouteConfig path params search deps ctx loaderData
  -> CompiledRouteSpec
defineRouteWithSearch handle cfg =
  let
    split = defineSplitRouteWithSearch handle
      { loader: cfg.loader, loaderDeps: cfg.loaderDeps, lifecycle: criticalLifecycle cfg.lifecycle }
  in
    attachView split.route (cfg.component split.api) cfg.lifecycle

-- Single-file and split routes share one implementation of each loader.
criticalLifecycle
  :: forall params search ctx loaderData
   . RouteLifecycle params search ctx loaderData
  -> SplitRouteLifecycle params search ctx loaderData
criticalLifecycle lc =
  { beforeLoad: lc.beforeLoad
  , head: lc.head
  , headers: lc.headers
  , pendingMs: lc.pendingMs
  , pendingMinMs: lc.pendingMinMs
  , staleTime: lc.staleTime
  , gcTime: lc.gcTime
  }

attachView
  :: forall r
   . CompiledRouteSpec
  -> Effect (ReactComponent {})
  -> { pendingComponent :: Maybe (Effect (ReactComponent {}))
     , notFoundComponent :: Maybe (Effect (ReactComponent {}))
     , errorComponent :: Maybe (Effect (ReactComponent ErrorComponentProps))
     | r
     }
  -> CompiledRouteSpec
attachView route component lc = withView_ route $ defineRouteView
  { component
  , pendingComponent: lc.pendingComponent
  , notFoundComponent: lc.notFoundComponent
  , errorComponent: lc.errorComponent
  }

foreign import withView_ :: CompiledRouteSpec -> CompiledRouteView -> CompiledRouteSpec

-- | Route whose `beforeLoad` injects typed `addedCtx` into `loader`, `head`, `headers`, and component.
type ContextRouteConfig (path :: Symbol) (params :: Row Type) (parentCtx :: Row Type) (addedCtx :: Row Type) (fullCtx :: Row Type) (loaderData :: Type) =
  { beforeLoad :: BeforeLoadContext params Unit parentCtx -> Aff (RouteOutcome (Record addedCtx))
  , loader :: LoaderContext params Unit fullCtx -> Aff (RouteOutcome loaderData)
  , component :: LoadedRouteApi path params Unit fullCtx loaderData -> Effect (ReactComponent {})
  , head :: Maybe (HeadContext params fullCtx loaderData -> Effect HeadMeta)
  , headers :: Maybe (HeadContext params fullCtx loaderData -> Object String)
  , pendingComponent :: Maybe (Effect (ReactComponent {}))
  , pendingMs :: Maybe Int
  , pendingMinMs :: Maybe Int
  , staleTime :: Maybe Int
  , gcTime :: Maybe Int
  , notFoundComponent :: Maybe (Effect (ReactComponent {}))
  , errorComponent :: Maybe (Effect (ReactComponent ErrorComponentProps))
  }

defineRouteWithContext
  :: forall path params parentCtx addedCtx fullCtx ssr loaderData
   . Union parentCtx addedCtx fullCtx
  => Nub fullCtx fullCtx
  => Wire (Record parentCtx)
  => Wire (Record addedCtx)
  => Wire (Record fullCtx)
  => Wire loaderData
  => RouteHandle path params Unit parentCtx ssr
  -> ContextRouteConfig path params parentCtx addedCtx fullCtx loaderData
  -> CompiledRouteSpec
defineRouteWithContext handle cfg =
  let
    api = LoadedRouteApi
      { routeId: routeId handle
      , path: routePath handle
      , parseSearch: routeParseSearch handle
      , decode: fromWire
      }
  in
    attachView (makeRouteOptions_
      { routePath: routePath handle
      , routeId: routeId handle
      , ssr: toNullable (routeSsrOverride handle)
      , validateSearch: toNullable (Nothing :: Maybe (Foreign -> Foreign))
      , beforeLoad: compileContext cfg.beforeLoad
      , loaderDeps: toNullable (Nothing :: Maybe (Foreign -> WireValue))
      , loader: toNullable $ Just \ctx ->
          fromAff (toWire <$> (cfg.loader (loaderContext unit ctx) >>= runRouteOutcome))
      , head: compileLoadedHead cfg.head
      , headers: compileLoaded cfg.headers
      , pendingMs: toNullable cfg.pendingMs
      , pendingMinMs: toNullable cfg.pendingMinMs
      , staleTime: toNullable cfg.staleTime
      , gcTime: toNullable cfg.gcTime
      }) (cfg.component api) cfg

-- | Code-split loaded route (paired with a sibling `*View.purs` exporting `view`).
-- | Contains ZERO React UI imports so Vite/Rolldown puts 100% of the component chunk into a lazy bundle.
type SplitRouteConfig (params :: Row Type) (ctx :: Row Type) (loaderData :: Type) =
  { loader :: LoaderContext params Unit ctx -> Aff (RouteOutcome loaderData)
  , lifecycle :: SplitRouteLifecycle params Unit ctx loaderData
  }

defineSplitRoute
  :: forall path params ctx ssr loaderData
   . Wire (Record ctx)
  => Wire loaderData
  => RouteHandle path params Unit ctx ssr
  -> SplitRouteConfig params ctx loaderData
  -> { route :: CompiledRouteSpec, api :: LoadedRouteApi path params Unit ctx loaderData }
defineSplitRoute handle cfg =
  let
    lc = cfg.lifecycle
  in
    { api: loadedRouteApi handle
    , route: makeRouteOptions_
      { routePath: routePath handle
      , routeId: routeId handle
      , ssr: toNullable (routeSsrOverride handle)
      , validateSearch: toNullable (Nothing :: Maybe (Foreign -> Foreign))
      , beforeLoad: toNullable $ map (compileBeforeLoadUnit (\_ -> unit)) lc.beforeLoad
      , loaderDeps: toNullable (Nothing :: Maybe (Foreign -> WireValue))
      , loader: toNullable $ Just \ctx ->
          fromAff (toWire <$> (cfg.loader (loaderContext unit ctx) >>= runRouteOutcome))
      , head: compileLoadedHead lc.head
      , headers: compileLoaded lc.headers
      , pendingMs: toNullable lc.pendingMs
      , pendingMinMs: toNullable lc.pendingMinMs
      , staleTime: toNullable lc.staleTime
      , gcTime: toNullable lc.gcTime
      }
    }

type SplitSearchRouteConfig (params :: Row Type) (search :: Type) (deps :: Type) (ctx :: Row Type) (loaderData :: Type) =
  { loaderDeps :: search -> deps
  , loader :: LoaderContext params deps ctx -> Aff (RouteOutcome loaderData)
  , lifecycle :: SplitRouteLifecycle params search ctx loaderData
  }

defineSplitRouteWithSearch
  :: forall path params search deps ctx ssr loaderData
   . Wire (Record ctx)
  => Wire deps
  => Wire loaderData
  => RouteHandle path params search ctx ssr
  -> SplitSearchRouteConfig params search deps ctx loaderData
  -> { route :: CompiledRouteSpec, api :: LoadedRouteApi path params search ctx loaderData }
defineSplitRouteWithSearch handle cfg =
  let
    lc = cfg.lifecycle
  in
    { api: loadedRouteApi handle
    , route: makeRouteOptions_
      { routePath: routePath handle
      , routeId: routeId handle
      , ssr: toNullable (routeSsrOverride handle)
      , validateSearch: toNullable $ Just (\raw -> routeSerializeSearch handle (routeParseSearch handle raw))
      , beforeLoad: toNullable $ map (compileBeforeLoadUnit (routeParseSearch handle)) lc.beforeLoad
      , loaderDeps: toNullable $ Just (\rawSearch -> toWire (cfg.loaderDeps (routeParseSearch handle rawSearch)))
      , loader: toNullable $ Just \ctx ->
          fromAff
            ( toWire <$>
                (cfg.loader (loaderContext (fromWire ctx.deps) ctx) >>= runRouteOutcome)
            )
      , head: compileLoadedHead lc.head
      , headers: compileLoaded lc.headers
      , pendingMs: toNullable lc.pendingMs
      , pendingMinMs: toNullable lc.pendingMinMs
      , staleTime: toNullable lc.staleTime
      , gcTime: toNullable lc.gcTime
      }
    }

type SplitStaticRouteConfig (params :: Row Type) (ctx :: Row Type) =
  { beforeLoad :: Maybe (BeforeLoadContext params Unit ctx -> Aff (RouteOutcome Unit))
  , head :: Maybe (StaticHeadContext params ctx -> Effect HeadMeta)
  , headers :: Maybe (StaticHeadContext params ctx -> Object String)
  , pendingMs :: Maybe Int
  , pendingMinMs :: Maybe Int
  , staleTime :: Maybe Int
  , gcTime :: Maybe Int
  }

defineSplitStaticRoute
  :: forall path params ctx ssr
   . Wire (Record ctx)
  => RouteHandle path params Unit ctx ssr
  -> SplitStaticRouteConfig params ctx
  -> CompiledRouteSpec
defineSplitStaticRoute handle cfg =
  makeRouteOptions_
    { routePath: routePath handle
    , routeId: routeId handle
    , ssr: toNullable (routeSsrOverride handle)
    , validateSearch: toNullable (Nothing :: Maybe (Foreign -> Foreign))
    , beforeLoad: toNullable $ map (compileBeforeLoadUnit (\_ -> unit)) cfg.beforeLoad
    , loaderDeps: toNullable (Nothing :: Maybe (Foreign -> WireValue))
    , loader: toNullable (Nothing :: Maybe (Foreign -> Effect (Promise WireValue)))
    , head: compileStaticHead cfg.head
    , headers: compileStatic cfg.headers
    , pendingMs: toNullable cfg.pendingMs
    , pendingMinMs: toNullable cfg.pendingMinMs
    , staleTime: toNullable cfg.staleTime
    , gcTime: toNullable cfg.gcTime
    }

-- | Lazy UI view exported from a sibling `*View.purs` module for true code-splitting.
type RouteViewConfig =
  { component :: Effect (ReactComponent {})
  , pendingComponent :: Maybe (Effect (ReactComponent {}))
  , notFoundComponent :: Maybe (Effect (ReactComponent {}))
  , errorComponent :: Maybe (Effect (ReactComponent ErrorComponentProps))
  }

defineRouteView :: RouteViewConfig -> CompiledRouteView
defineRouteView cfg = makeRouteView_
  { component: once_ cfg.component
  , pendingComponent: toNullable (map once_ cfg.pendingComponent)
  , notFoundComponent: toNullable (map once_ cfg.notFoundComponent)
  , errorComponent: toNullable (map once_ cfg.errorComponent)
  }

-- | Pathless layout route (`Routes/Layout<Name>.purs` -> `_<name>.tsx`).
-- | `beforeLoad` MUST produce `Record ownCtx` matching the layout's `*Context.purs` row,
-- | which is merged with `parentCtx` into `fullCtx` for the layout component and all child routes.
type LayoutRouteConfig (id :: Symbol) (params :: Row Type) (parentCtx :: Row Type) (ownCtx :: Row Type) (fullCtx :: Row Type) =
  { beforeLoad :: BeforeLoadContext params Unit parentCtx -> Aff (RouteOutcome (Record ownCtx))
  , component :: StaticRouteApi id params Unit fullCtx -> Effect (ReactComponent {})
  , head :: Maybe (StaticHeadContext params fullCtx -> Effect HeadMeta)
  , headers :: Maybe (StaticHeadContext params fullCtx -> Object String)
  , pendingComponent :: Maybe (Effect (ReactComponent {}))
  , notFoundComponent :: Maybe (Effect (ReactComponent {}))
  , errorComponent :: Maybe (Effect (ReactComponent ErrorComponentProps))
  }

defineLayoutRoute
  :: forall id params parentCtx ownCtx fullCtx ssr
   . Union parentCtx ownCtx fullCtx
  => Nub fullCtx fullCtx
  => Wire (Record parentCtx)
  => Wire (Record ownCtx)
  => Wire (Record fullCtx)
  => LayoutHandle id params parentCtx ownCtx ssr
  -> LayoutRouteConfig id params parentCtx ownCtx fullCtx
  -> CompiledRouteSpec
defineLayoutRoute handle cfg =
  let
    api = StaticRouteApi
      { routeId: layoutId handle
      , path: layoutId handle
      , parseSearch: \_ -> unit
      }
  in
    attachView (makeRouteOptions_
      { routePath: layoutId handle
      , routeId: layoutId handle
      , ssr: toNullable (layoutSsrOverride handle)
      , validateSearch: toNullable (Nothing :: Maybe (Foreign -> Foreign))
      , beforeLoad: compileContext cfg.beforeLoad
      , loaderDeps: toNullable (Nothing :: Maybe (Foreign -> WireValue))
      , loader: toNullable (Nothing :: Maybe (Foreign -> Effect (Promise WireValue)))
      , head: compileStaticHead cfg.head
      , headers: compileStatic cfg.headers
      }) (cfg.component api) cfg

type RawBeforeLoad params =
  { params :: Record params
  , search :: Foreign
  , context :: WireValue
  , location :: Location
  , signal :: AbortSignal
  , preload :: Boolean
  , raw :: RawLocalization
  }

type RawLoader params =
  { params :: Record params
  , deps :: WireValue
  , context :: WireValue
  , signal :: AbortSignal
  , preload :: Boolean
  , raw :: RawLocalization
  }

loaderContext
  :: forall params deps ctx
   . Wire (Record ctx)
  => deps
  -> RawLoader params
  -> LoaderContext params deps ctx
loaderContext deps ctx =
  { params: ctx.params
  , deps
  , context: fromWire ctx.context
  , localization: localizationFromRaw ctx.raw
  , signal: ctx.signal
  , preload: ctx.preload
  }

-- Router merges and dehydrates these records. Encode each contribution
-- before it reaches Router and decode the merged context at each consumer.
compileContext
  :: forall params parent own
   . Wire (Record parent)
  => Wire (Record own)
  => (BeforeLoadContext params Unit parent -> Aff (RouteOutcome (Record own)))
  -> RawBeforeLoad params
  -> Effect (Promise WireValue)
compileContext fn raw = fromAff (toWire <$> (fn (beforeLoadContext (const unit) raw) >>= runRouteOutcome))

beforeLoadContext
  :: forall params search ctx
   . Wire (Record ctx)
  => (Foreign -> search)
  -> RawBeforeLoad params
  -> BeforeLoadContext params search ctx
beforeLoadContext parseSearch ctx =
  { params: ctx.params
  , search: parseSearch ctx.search
  , context: fromWire ctx.context
  , location: ctx.location
  , localization: localizationFromRaw ctx.raw
  , signal: ctx.signal
  , preload: ctx.preload
  }

compileBeforeLoadUnit
  :: forall params search ctx
   . Wire (Record ctx)
  => (Foreign -> search)
  -> (BeforeLoadContext params search ctx -> Aff (RouteOutcome Unit))
  -> RawBeforeLoad params
  -> Effect (Promise Unit)
compileBeforeLoadUnit parseSearch fn ctx =
  fromAff (fn (beforeLoadContext parseSearch ctx) >>= runRouteOutcome)
