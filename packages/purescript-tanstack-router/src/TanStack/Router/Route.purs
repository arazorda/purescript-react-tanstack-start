-- | Route handles and route definitions.
-- |
-- | Start from `defaultRoute` and set what the route needs:
-- |
-- | ```purescript
-- | route = defineRoute Routes.postsPostId defaultRoute
-- |   { loader = Just \{ params } -> loadPost params.postId
-- |   , component = \api -> reactComponent "Post" \_ -> React.do
-- |       post <- useLoaderData api
-- |       pure (R.h1_ [ R.text post.title ])
-- |   }
-- | ```
module TanStack.Router.Route
  ( Location
  , LoaderCause(..)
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
  , TrailingSlash(..)
  , trailingSlashToRaw
  , RouterOptions
  , defaultRouterOptions
  , CompiledRouterOptions
  , defineRouterOptions
  , defineRouterOptionsPerRequest
  , class ExclusiveSearchOption
  , class HasNoUpdateSearch
  , RouteHandle
  , LayoutHandle
  , RootHandle
  , routePath
  , routeId
  , routeParseSearch
  , routeSerializeSearch
  , encodeRouteOptions
  , routeSsrOverride
  , layoutId
  , layoutParseSearch
  , rootParseSearch
  , restrictSSR
  , restrictLayoutSSR
  , restrictRootSSR
  , unsafeRouteHandle
  , unsafeRouteHandleWithSearch
  , unsafeLayoutHandle
  , unsafeLayoutHandleWithSearch
  , unsafeRootHandle
  , unsafeRootHandleWithSearch
  , RouteApi
  , routeApiId
  , routeApiParseSearch
  , decodeLoaderWire
  , RedirectTarget(..)
  , RedirectOptions
  , ExternalRedirectOptions
  , redirectTo
  , redirectWith
  , redirectExternal
  , redirectExternalWith
  , redirectToLocale
  , rawRedirect
  , RouteOutcome(..)
  , notFoundAt
  , notFoundAtRoot
  , module HeadReexport
  , ErrorComponentProps
  , errorMessage
  , BeforeLoadContext
  , LoaderContext
  , HeadContext
  , ViewFields
  , RouteFields
  , Guard
  , RouteConfig
  , defaultRoute
  , defineRoute
  , SplitRouteConfig
  , defaultSplitRoute
  , defineSplitRoute
  , ClientOnlyRouteConfig
  , defineClientOnlyRoute
  , LayoutRouteConfig
  , defaultLayoutRoute
  , defineLayoutRoute
  , ParentRouteConfig
  , defineParentRoute
  , RootRouteConfig
  , defaultRootRoute
  , defineRootRoute
  , RouteViewConfig
  , CompiledRouteView
  , defaultRouteView
  , defineRouteView
  , CompiledRouteSpec
  , runRouteOutcome
  , throwRedirect
  , throwNotFound
  , throwRawRedirect
  ) where

import Prelude

import TanStack.Router.Promise (fromAff)
import Data.Maybe (Maybe(..), maybe)
import Data.Nullable (Nullable, toMaybe, toNullable)
import Effect (Effect)
import Effect.Aff (Aff)
import Effect.Class (liftEffect)
import Effect.Uncurried (EffectFn1, EffectFn2, runEffectFn1, runEffectFn2)
import Foreign (Foreign)
import Foreign.Object (Object)
import Foreign.Object as Object
import Prim.Row (class Nub, class Union)
import Prim.RowList (class RowToList, Cons, Nil, RowList)
import Prim.TypeError (class Fail, Text)
import React.Basic (JSX, ReactComponent)
import Record as Record
import Record.Unsafe.Union (unsafeUnion)
import TanStack.Router.ClientM (ClientM)
import TanStack.Router.Head (HeadMeta, formatHeadMeta)
import TanStack.Router.Head (ExternalScriptProps, HeadMeta, HeadScript, HeadStyle, HeadStyleProps, InlineScriptProps, JsonLd, LinkOptionalProps, LinkTag, MetaProps, MetaTag, PreloadLinkProps, canonicalLink, emptyHeadMeta, externalScript, iconLink, inlineScript, inlineStyle, jsonLd, linkTag, meta, metaCharSet, metaHttpEquiv, metaName, metaProperty, preconnectLink, preloadLink, stylesheetLink) as HeadReexport
import TanStack.Router.Locale (InstallLocales, LocaleRouting, Locales, Localization, RawLocalization, installLocales, localizationFromRaw, localizedHref)
import TanStack.Router.Serializable (class Wire, WireValue, fromWire, toWire)
import Type.Proxy (Proxy(..))
import Unsafe.Coerce (unsafeCoerce)

type Location =
  { href :: String
  , pathname :: String
  , searchStr :: String
  , hash :: String
  }

-- | Why a route's `beforeLoad` or `loader` is running.
data LoaderCause
  = CausePreload
  | CauseEnter
  | CauseStay

derive instance Eq LoaderCause

parseLoaderCause :: String -> LoaderCause
parseLoaderCause = case _ of
  "preload" -> CausePreload
  "stay" -> CauseStay
  _ -> CauseEnter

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

-- | Exhaustive trailing-slash policy ADT.
data TrailingSlash
  = TrailingSlashNever
  | TrailingSlashAlways
  | TrailingSlashPreserve

derive instance Eq TrailingSlash

trailingSlashToRaw :: TrailingSlash -> String
trailingSlashToRaw = case _ of
  TrailingSlashNever -> "never"
  TrailingSlashAlways -> "always"
  TrailingSlashPreserve -> "preserve"

-- | PureScript-native TanStack Router configuration (exported from optional `src/Router.purs`).
type RouterOptions =
  { defaultPreload :: PreloadStrategy
  , defaultPreloadDelay :: Maybe Int
  , defaultPreloadStaleTime :: Maybe Int
  , defaultPreloadGcTime :: Maybe Int
  , scrollRestoration :: Boolean
  , defaultViewTransition :: Boolean
  , defaultHashScrollIntoView :: Boolean
  , notFoundMode :: NotFoundMode
  , basepath :: Maybe String
  , trailingSlash :: TrailingSlash
  , caseSensitive :: Boolean
  , defaultStaleTime :: Maybe Int
  , defaultGcTime :: Maybe Int
  , defaultPendingMs :: Maybe Int
  , defaultPendingMinMs :: Maybe Int
  , defaultComponent :: Maybe (Effect (ReactComponent {}))
  , defaultPendingComponent :: Maybe (Effect (ReactComponent {}))
  , defaultNotFoundComponent :: Maybe (Effect (ReactComponent {}))
  , defaultErrorComponent :: Maybe (Effect (ReactComponent ErrorComponentProps))
  , defaultOnCatch :: Maybe (Foreign -> Effect Unit)
  , wrap :: Maybe (Effect (ReactComponent { children :: JSX }))
  , innerWrap :: Maybe (Effect (ReactComponent { children :: JSX }))
  , dehydrate :: Maybe (Aff Foreign)
  , hydrate :: Maybe (Foreign -> Aff Unit)
  -- | Per-request CSP nonce generator evaluated inside each `getRouter()` call.
  , ssrNonce :: Maybe (Effect String)
  -- | Languages served from the same route files (see `TanStack.Router.Locale`).
  , locales :: Maybe LocaleRouting
  }

defaultRouterOptions :: RouterOptions
defaultRouterOptions =
  { defaultPreload: PreloadIntent
  , defaultPreloadDelay: Nothing
  , defaultPreloadStaleTime: Nothing
  , defaultPreloadGcTime: Nothing
  , scrollRestoration: true
  , defaultViewTransition: false
  , defaultHashScrollIntoView: true
  , notFoundMode: NotFoundFuzzy
  , basepath: Nothing
  , trailingSlash: TrailingSlashNever
  , caseSensitive: false
  , defaultStaleTime: Nothing
  , defaultGcTime: Nothing
  , defaultPendingMs: Nothing
  , defaultPendingMinMs: Nothing
  , defaultComponent: Nothing
  , defaultPendingComponent: Nothing
  , defaultNotFoundComponent: Nothing
  , defaultErrorComponent: Nothing
  , defaultOnCatch: Nothing
  , wrap: Nothing
  , innerWrap: Nothing
  , dehydrate: Nothing
  , hydrate: Nothing
  , ssrNonce: Nothing
  , locales: Nothing
  }

foreign import data CompiledRouterOptions :: Type

-- | Compile static `RouterOptions` (for stateless router configuration).
-- | When using stateful providers or hydration (`wrap`/`innerWrap` + `dehydrate`/`hydrate`,
-- | e.g. a per-request TanStack Query client), use `defineRouterOptionsPerRequest` so each
-- | SSR request receives its own isolated instance.
defineRouterOptions :: RouterOptions -> CompiledRouterOptions
defineRouterOptions opts =
  unsafeCoerce
    { defaultPreload: preloadStrategyToRaw opts.defaultPreload :: Foreign
    , defaultPreloadDelay: toNullable opts.defaultPreloadDelay
    , defaultPreloadStaleTime: toNullable opts.defaultPreloadStaleTime
    , defaultPreloadGcTime: toNullable opts.defaultPreloadGcTime
    , scrollRestoration: opts.scrollRestoration
    , defaultViewTransition: opts.defaultViewTransition
    , defaultHashScrollIntoView: opts.defaultHashScrollIntoView
    , notFoundMode: notFoundModeToRaw opts.notFoundMode
    , basepath: toNullable opts.basepath
    , trailingSlash: trailingSlashToRaw opts.trailingSlash
    , caseSensitive: opts.caseSensitive
    , defaultStaleTime: toNullable opts.defaultStaleTime
    , defaultGcTime: toNullable opts.defaultGcTime
    , defaultPendingMs: toNullable opts.defaultPendingMs
    , defaultPendingMinMs: toNullable opts.defaultPendingMinMs
    , defaultComponent: toNullable (map once_ opts.defaultComponent)
    , defaultPendingComponent: toNullable (map once_ opts.defaultPendingComponent)
    , defaultNotFoundComponent: toNullable (map once_ opts.defaultNotFoundComponent)
    , defaultErrorComponent: toNullable (map (wrapErrorComponent_ Nothing Just) opts.defaultErrorComponent)
    , defaultOnCatch: toNullable opts.defaultOnCatch
    , wrap: toNullable (map once_ opts.wrap)
    , innerWrap: toNullable (map once_ opts.innerWrap)
    , dehydrate: toNullable (map fromAff opts.dehydrate)
    , hydrate: toNullable (map (\fn raw -> fromAff (fn raw)) opts.hydrate)
    , ssrNonce: toNullable opts.ssrNonce
    , installLocales: toNullable (map installLocales opts.locales) :: Nullable InstallLocales
    }

-- | Create fresh `RouterOptions` on every `getRouter()` call (once per SSR request on the
-- | server, once on browser startup). Use this whenever `wrap`/`innerWrap` shares state with
-- | `dehydrate`/`hydrate` (such as a per-request query cache) so concurrent requests stay isolated.
defineRouterOptionsPerRequest :: Effect RouterOptions -> CompiledRouterOptions
defineRouterOptionsPerRequest mkOpts = unsafeCoerce (map defineRouterOptions mkOpts)

-- | Compile-time guard preventing passing both `search` and `updateSearch` in the same options record.
class ExclusiveSearchOption :: RowList Type -> Constraint
class ExclusiveSearchOption rl

class HasNoUpdateSearch :: RowList Type -> Constraint
class HasNoUpdateSearch rl

instance HasNoUpdateSearch Nil
else instance Fail (Text "Pass either `search` or `updateSearch`, not both.") => HasNoUpdateSearch (Cons "updateSearch" a tail)
else instance HasNoUpdateSearch tail => HasNoUpdateSearch (Cons k a tail)

instance ExclusiveSearchOption Nil
else instance HasNoUpdateSearch tail => ExclusiveSearchOption (Cons "search" a tail)
else instance ExclusiveSearchOption tail => ExclusiveSearchOption (Cons k a tail)

-- | Phantom-typed route handle carrying URL path, TanStack route ID (differs from path
-- | under pathless layouts), required path params, URL search codec, inherited parent
-- | context row, own provided context row (for path-bearing parent routes), and inherited Selective SSR mode.
newtype RouteHandle (path :: Symbol) (params :: Row Type) (search :: Type) (parentCtx :: Row Type) (ownCtx :: Row Type) (parentSSR :: Type) =
  RouteHandle
    { path :: String
    , routeId :: String
    , search :: Maybe (SearchCodec search)
    , parseSearch :: Foreign -> search
    , ssrOverride :: Maybe Foreign
    }

type role RouteHandle nominal nominal nominal nominal nominal nominal

-- | Phantom-typed handle for a pathless layout route (`Routes/Layout<Name>.purs`).
-- | `ownCtx` is statically tied to the layout's paired `*Context.purs` row.
newtype LayoutHandle (id :: Symbol) (params :: Row Type) (search :: Type) (parentCtx :: Row Type) (ownCtx :: Row Type) (parentSSR :: Type) =
  LayoutHandle
    { routeId :: String
    , search :: Maybe (SearchCodec search)
    , parseSearch :: Foreign -> search
    , ssrOverride :: Maybe Foreign
    }

type role LayoutHandle nominal nominal nominal nominal nominal nominal

-- | Phantom-typed handle for the root route (`Routes/Root.purs`).
newtype RootHandle (search :: Type) (ownCtx :: Row Type) (parentSSR :: Type) =
  RootHandle
    { search :: Maybe (SearchCodec search)
    , parseSearch :: Foreign -> search
    , ssrOverride :: Maybe Foreign
    }

type role RootHandle nominal nominal nominal

routePath :: forall path params search ctx ownCtx ssr. RouteHandle path params search ctx ownCtx ssr -> String
routePath (RouteHandle r) = r.path

routeId :: forall path params search ctx ownCtx ssr. RouteHandle path params search ctx ownCtx ssr -> String
routeId (RouteHandle r) = r.routeId

routeParseSearch :: forall path params search ctx ownCtx ssr. RouteHandle path params search ctx ownCtx ssr -> Foreign -> search
routeParseSearch (RouteHandle r) = r.parseSearch

routeSerializeSearch :: forall path params search ctx ownCtx ssr. RouteHandle path params search ctx ownCtx ssr -> search -> Foreign
routeSerializeSearch (RouteHandle r) = maybe (const emptySearch) _.serialize r.search

routeSsrOverride :: forall path params search ctx ownCtx ssr. RouteHandle path params search ctx ownCtx ssr -> Maybe Foreign
routeSsrOverride (RouteHandle r) = r.ssrOverride

layoutId :: forall id params search parentCtx ownCtx ssr. LayoutHandle id params search parentCtx ownCtx ssr -> String
layoutId (LayoutHandle r) = r.routeId

layoutParseSearch :: forall id params search parentCtx ownCtx ssr. LayoutHandle id params search parentCtx ownCtx ssr -> Foreign -> search
layoutParseSearch (LayoutHandle r) = r.parseSearch

rootParseSearch :: forall search ownCtx ssr. RootHandle search ownCtx ssr -> Foreign -> search
rootParseSearch (RootHandle r) = r.parseSearch

-- | Statically narrow a route's Selective SSR mode (`SSRFull -> SSRDataOnly -> SSRClientOnly`).
-- | Attempting to widen a parent layout's SSR mode is a compile-time error.
restrictSSR
  :: forall path params search ctx ownCtx parentSSR childSSR
   . CanRestrictSSR parentSSR childSSR
  => IsSSRMode childSSR
  => childSSR
  -> RouteHandle path params search ctx ownCtx parentSSR
  -> RouteHandle path params search ctx ownCtx childSSR
restrictSSR mode (RouteHandle r) =
  RouteHandle (r { ssrOverride = Just (staticSsrToRaw mode) })

-- | Statically narrow a pathless layout route's Selective SSR mode.
restrictLayoutSSR
  :: forall id params search parentCtx ownCtx parentSSR childSSR
   . CanRestrictSSR parentSSR childSSR
  => IsSSRMode childSSR
  => childSSR
  -> LayoutHandle id params search parentCtx ownCtx parentSSR
  -> LayoutHandle id params search parentCtx ownCtx childSSR
restrictLayoutSSR mode (LayoutHandle r) =
  LayoutHandle (r { ssrOverride = Just (staticSsrToRaw mode) })

-- | Statically narrow the root route's Selective SSR mode.
restrictRootSSR
  :: forall search ownCtx parentSSR childSSR
   . CanRestrictSSR parentSSR childSSR
  => IsSSRMode childSSR
  => childSSR
  -> RootHandle search ownCtx parentSSR
  -> RootHandle search ownCtx childSSR
restrictRootSSR mode (RootHandle r) =
  RootHandle (r { ssrOverride = Just (staticSsrToRaw mode) })

-- | Internal constructor used by generated `Generated.Routes` manifests (no search params).
unsafeRouteHandle :: forall path params ctx ownCtx ssr. String -> String -> RouteHandle path params Unit ctx ownCtx ssr
unsafeRouteHandle id p = RouteHandle
  { path: p
  , routeId: id
  , search: Nothing
  , parseSearch: \_ -> unit
  , ssrOverride: Nothing
  }

-- | Internal constructor used by generated `Generated.Routes` manifests (with `*Search.purs`).
unsafeRouteHandleWithSearch
  :: forall path params search ctx ownCtx ssr
   . String
  -> String
  -> SearchCodec search
  -> RouteHandle path params search ctx ownCtx ssr
unsafeRouteHandleWithSearch id p codec = RouteHandle
  { path: p
  , routeId: id
  , search: Just codec
  , parseSearch: codec.parse
  , ssrOverride: Nothing
  }

-- | Internal constructor used by generated `Generated.Routes` manifests for pathless layouts.
unsafeLayoutHandle :: forall id params parentCtx ownCtx ssr. String -> LayoutHandle id params Unit parentCtx ownCtx ssr
unsafeLayoutHandle id = LayoutHandle
  { routeId: id
  , search: Nothing
  , parseSearch: \_ -> unit
  , ssrOverride: Nothing
  }

-- | Internal constructor used by generated `Generated.Routes` manifests for pathless layouts with `*Search.purs`.
unsafeLayoutHandleWithSearch
  :: forall id params search parentCtx ownCtx ssr
   . String
  -> SearchCodec search
  -> LayoutHandle id params search parentCtx ownCtx ssr
unsafeLayoutHandleWithSearch id codec = LayoutHandle
  { routeId: id
  , search: Just codec
  , parseSearch: codec.parse
  , ssrOverride: Nothing
  }

-- | Internal constructor used by generated `Generated.Routes` manifests for the root route.
unsafeRootHandle :: forall ownCtx ssr. RootHandle Unit ownCtx ssr
unsafeRootHandle = RootHandle
  { search: Nothing
  , parseSearch: \_ -> unit
  , ssrOverride: Nothing
  }

-- | Internal constructor used by generated `Generated.Routes` manifests for the root route with `RootSearch.purs`.
unsafeRootHandleWithSearch :: forall search ownCtx ssr. SearchCodec search -> RootHandle search ownCtx ssr
unsafeRootHandleWithSearch codec = RootHandle
  { search: Just codec
  , parseSearch: codec.parse
  , ssrOverride: Nothing
  }

-- | Connects a route's component to the hooks that read its params, search, context and
-- | loader data. A route without a loader has `Unit` loader data.
newtype RouteApi (path :: Symbol) (params :: Row Type) (search :: Type) (ctx :: Row Type) (loaderData :: Type) =
  RouteApi
    { routeId :: String
    , parseSearch :: Foreign -> search
    , decode :: WireValue -> loaderData
    }

type role RouteApi nominal nominal nominal nominal nominal

routeApiId :: forall path params search ctx loaderData. RouteApi path params search ctx loaderData -> String
routeApiId (RouteApi r) = r.routeId

routeApiParseSearch :: forall path params search ctx loaderData. RouteApi path params search ctx loaderData -> Foreign -> search
routeApiParseSearch (RouteApi r) = r.parseSearch

decodeLoaderWire :: forall path params search ctx loaderData. RouteApi path params search ctx loaderData -> WireValue -> loaderData
decodeLoaderWire (RouteApi r) = r.decode

-- | A validated redirect target (internal type-safe route, external URL, or forwarded server redirect).
data RedirectTarget
  = InternalRedirect Foreign
  | ExternalRedirect Foreign
  | RawRedirect Foreign

-- | Optional fields for `redirectWith`.
type RedirectOptions search =
  ( search :: search
  , updateSearch :: search -> search
  , hash :: String
  , replace :: Boolean
  , statusCode :: Int
  , headers :: Object String
  , reloadDocument :: Boolean
  )

-- | Optional fields for `redirectExternalWith`.
type ExternalRedirectOptions =
  ( statusCode :: Int
  , headers :: Object String
  )

-- | Create a type-safe internal redirect to a known route with its exact params.
redirectTo
  :: forall path params search ctx ownCtx ssr
   . RouteHandle path params search ctx ownCtx ssr
  -> Record params
  -> RedirectTarget
redirectTo handle params = redirectWith handle params {}

-- | Create a type-safe internal redirect with any subset of `RedirectOptions` (`search`, `updateSearch`, `statusCode`, `replace`, `hash`, `headers`, `reloadDocument`).
redirectWith
  :: forall path params search ctx ownCtx ssr opts opts_ optsList
   . Union opts opts_ (RedirectOptions search)
  => RowToList opts optsList
  => ExclusiveSearchOption optsList
  => RouteHandle path params search ctx ownCtx ssr
  -> Record params
  -> Record opts
  -> RedirectTarget
redirectWith handle params opts =
  InternalRedirect (encodeRouteOptions "redirectWith" handle (unsafeUnion { to: routePath handle, params } opts))

-- | Internal. Use one search codec for links, navigation, preloads and redirects.
encodeRouteOptions
  :: forall path params search ctx ownCtx ssr opts
   . String
  -> RouteHandle path params search ctx ownCtx ssr
  -> Record opts
  -> Foreign
encodeRouteOptions source handle =
  encodeRouteOptions_ source serialize (\update -> serialize <<< update <<< routeParseSearch handle)
  where
  serialize = routeSerializeSearch handle

-- | Create an external URL redirect.
redirectExternal :: String -> RedirectTarget
redirectExternal href = redirectExternalWith href {}

-- | Create an external URL redirect with optional `statusCode` and `headers`.
redirectExternalWith
  :: forall opts opts_
   . Union opts opts_ ExternalRedirectOptions
  => String
  -> Record opts
  -> RedirectTarget
redirectExternalWith href opts = ExternalRedirect (unsafeCoerce (unsafeUnion { href } opts))

-- | Redirect to the current page in another language. This loads a new document.
-- | `redirectTo` keeps the current language.
redirectToLocale :: forall locale. Locales locale -> locale -> Localization -> RedirectTarget
redirectToLocale locales locale localization =
  RawRedirect (documentRedirect_ (localizedHref locales locale localization))

foreign import documentRedirect_ :: String -> Foreign
foreign import encodeRouteOptions_
  :: forall search opts
   . String
  -> (search -> Foreign)
  -> ((search -> search) -> Foreign -> Foreign)
  -> Record opts
  -> Foreign

-- | Wrap a raw TanStack redirect object (e.g. forwarded from `ServerFnError.RedirectError`).
rawRedirect :: Foreign -> RedirectTarget
rawRedirect = RawRedirect

-- | Explicit outcome of a route `loader` or `beforeLoad` hook.
data RouteOutcome a
  = Ok a
  | Redirect RedirectTarget
  | NotFound
  | NotFoundWith { routeId :: Maybe String, headers :: Object String }

derive instance Functor RouteOutcome

-- | Trigger the `notFoundComponent` of a specific ancestor/target route handle.
notFoundAt :: forall path params search ctx ownCtx ssr a. RouteHandle path params search ctx ownCtx ssr -> RouteOutcome a
notFoundAt handle = NotFoundWith { routeId: Just (routeId handle), headers: Object.empty }

-- | Trigger the root route's `notFoundComponent` regardless of `notFoundMode`.
notFoundAtRoot :: forall a. RouteOutcome a
notFoundAtRoot = NotFoundWith { routeId: Just "__root__", headers: Object.empty }

-- | Props passed to a route `errorComponent`, including TanStack Router's `reset` callback.
type ErrorComponentProps =
  { error :: Foreign
  , componentStack :: Maybe String
  , reset :: Effect Unit
  }

-- | Safely extract a human-readable message from an unknown JS `error :: Foreign`.
foreign import errorMessage :: Foreign -> String

-- | Full context passed into a route's `beforeLoad` hook.
type BeforeLoadContext (params :: Row Type) (search :: Type) (ctx :: Row Type) =
  { params :: Record params
  , search :: search
  , context :: Record ctx
  , location :: Location
  , localization :: Localization
  , signal :: AbortSignal
  , preload :: Boolean
  , cause :: LoaderCause
  }

-- | Full context passed into a route's `loader` hook.
type LoaderContext (params :: Row Type) (deps :: Type) (ctx :: Row Type) =
  { params :: Record params
  , deps :: deps
  , context :: Record ctx
  , location :: Location
  , localization :: Localization
  , signal :: AbortSignal
  , preload :: Boolean
  , cause :: LoaderCause
  }

-- | Context passed to `head` and `headers`. `loaderData` is `Nothing` when the loader failed
-- | or found nothing.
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
foreign import wrapErrorComponent_ :: Maybe String -> (String -> Maybe String) -> Effect (ReactComponent ErrorComponentProps) -> Effect (ReactComponent ErrorComponentProps)
foreign import onClient_ :: ClientM (ReactComponent {}) -> Effect (ReactComponent {})
foreign import isAborted_ :: EffectFn1 AbortSignal Boolean
foreign import onAbort_ :: EffectFn2 AbortSignal (Effect Unit) (Effect Unit)
foreign import throwRedirect :: forall a. Foreign -> Effect a
foreign import throwRawRedirect :: forall a. Foreign -> Effect a
foreign import throwNotFound :: forall a. Effect a
foreign import throwNotFoundWith_ :: forall a. { routeId :: Nullable String, headers :: Object String } -> Effect a
foreign import makeRouteOptions_ :: forall r. Record r -> CompiledRouteSpec
foreign import makeRouteView_ :: forall r. Record r -> CompiledRouteView

runRouteOutcome :: forall a. RouteOutcome a -> Aff a
runRouteOutcome = case _ of
  Ok a -> pure a
  NotFound -> liftEffect throwNotFound
  NotFoundWith opts -> liftEffect (throwNotFoundWith_ { routeId: toNullable opts.routeId, headers: opts.headers })
  Redirect target -> liftEffect case target of
    RawRedirect raw -> throwRawRedirect raw
    ExternalRedirect opts -> throwRedirect opts
    InternalRedirect opts -> throwRedirect opts

type RawHeadContext params =
  { params :: Record params, loaderData :: Nullable WireValue, context :: WireValue, raw :: RawLocalization }

headContext
  :: forall params ctx loaderData
   . Wire (Record ctx)
  => Wire loaderData
  => RawHeadContext params
  -> HeadContext params ctx loaderData
headContext raw =
  { params: raw.params
  , loaderData: map fromWire (toMaybe raw.loaderData)
  , context: fromWire raw.context
  , localization: localizationFromRaw raw.raw
  }

-- | What a route shows.
type ViewFields component r =
  ( component :: component
  , pendingComponent :: Maybe (Effect (ReactComponent {}))
  , notFoundComponent :: Maybe (Effect (ReactComponent {}))
  , errorComponent :: Maybe (Effect (ReactComponent ErrorComponentProps))
  | r
  )

-- | What a route does.
-- |
-- | - `beforeLoad` runs before the loaders. Use it to redirect or to answer "not found". In a
-- |   layout it also returns the context for the layout and all pages in it.
-- | - `loaderDeps` picks the part of the search that the loader uses. The loader only gets
-- |   that part, and runs again only when it changes.
type RouteFields beforeLoad (params :: Row Type) (search :: Type) (ctx :: Row Type) (deps :: Type) (loaderData :: Type) r =
  ( beforeLoad :: beforeLoad
  , loaderDeps :: search -> deps
  , loader :: Maybe (LoaderContext params deps ctx -> Aff (RouteOutcome loaderData))
  , head :: Maybe (HeadContext params ctx loaderData -> Effect HeadMeta)
  , headers :: Maybe (HeadContext params ctx loaderData -> Object String)
  , pendingMs :: Maybe Int
  , pendingMinMs :: Maybe Int
  , staleTime :: Maybe Int
  , gcTime :: Maybe Int
  | r
  )

-- | A `beforeLoad` that adds nothing to the context.
type Guard params search ctx = Maybe (BeforeLoadContext params search ctx -> Aff (RouteOutcome Unit))

type RouteConfig path params search ctx deps loaderData =
  { | RouteFields (Guard params search ctx) params search ctx deps loaderData
      (ViewFields (RouteApi path params search ctx loaderData -> Effect (ReactComponent {})) ())
  }

-- Each field has its own type variables, so that setting one leaves the others free.
type DefaultFields beforeLoad search loader head headers r =
  ( beforeLoad :: beforeLoad
  , loaderDeps :: search -> Unit
  , loader :: Maybe (loader -> Aff (RouteOutcome Unit))
  , head :: Maybe head
  , headers :: Maybe headers
  , pendingMs :: Maybe Int
  , pendingMinMs :: Maybe Int
  , staleTime :: Maybe Int
  , gcTime :: Maybe Int
  | r
  )

-- | The defaults for `defineRoute` and `defineClientOnlyRoute`. Set at least `component`.
defaultRoute :: forall beforeLoad search loader head headers. { | DefaultFields (Maybe beforeLoad) search loader head headers (ViewFields Unit ()) }
defaultRoute = Record.merge defaultSplitRoute defaultRouteView

-- | Define a page.
defineRoute
  :: forall path params search ctx ssr deps loaderData
   . Wire (Record ctx)
  => Wire deps
  => Wire loaderData
  => RouteHandle path params search ctx () ssr
  -> RouteConfig path params search ctx deps loaderData
  -> CompiledRouteSpec
defineRoute handle cfg =
  withView_ (compileRoute handle cfg.beforeLoad cfg) (defineRouteView (viewConfig (cfg.component (routeApi handle)) cfg))

type SplitRouteConfig params search ctx deps loaderData =
  { | RouteFields (Guard params search ctx) params search ctx deps loaderData () }

-- | The defaults for `defineSplitRoute`. The components belong in the view module.
defaultSplitRoute :: forall beforeLoad search loader head headers. { | DefaultFields (Maybe beforeLoad) search loader head headers () }
defaultSplitRoute =
  { beforeLoad: Nothing
  , loaderDeps: \_ -> unit
  , loader: Nothing
  , head: Nothing
  , headers: Nothing
  , pendingMs: Nothing
  , pendingMinMs: Nothing
  , staleTime: Nothing
  , gcTime: Nothing
  }

-- | Define a page whose components are in a `*View.purs` module next to it. The browser
-- | loads that module when it first shows the page. Export both `route` and `api`, and use
-- | `api` in the view.
defineSplitRoute
  :: forall path params search ctx ssr deps loaderData
   . Wire (Record ctx)
  => Wire deps
  => Wire loaderData
  => RouteHandle path params search ctx () ssr
  -> SplitRouteConfig params search ctx deps loaderData
  -> { route :: CompiledRouteSpec, api :: RouteApi path params search ctx loaderData }
defineSplitRoute handle cfg = { route: compileRoute handle cfg.beforeLoad cfg, api: routeApi handle }

type ClientOnlyRouteConfig path params search ctx deps loaderData =
  { | RouteFields (Guard params search ctx) params search ctx deps loaderData
      (ViewFields (RouteApi path params search ctx loaderData -> ClientM (ReactComponent {})) ())
  }

-- | Define a page that only renders in the browser, so its component is made in `ClientM`.
-- | It needs a handle narrowed with `restrictSSR SSRClientOnly`.
defineClientOnlyRoute
  :: forall path params search ctx deps loaderData
   . Wire (Record ctx)
  => Wire deps
  => Wire loaderData
  => RouteHandle path params search ctx () SSRClientOnly
  -> ClientOnlyRouteConfig path params search ctx deps loaderData
  -> CompiledRouteSpec
defineClientOnlyRoute handle cfg =
  withView_ (compileRoute handle cfg.beforeLoad cfg) (defineRouteView (viewConfig (onClient_ (cfg.component (routeApi handle))) cfg))

type LayoutRouteConfig id params search parentCtx ownCtx ctx deps loaderData =
  { | RouteFields (BeforeLoadContext params search parentCtx -> Aff (RouteOutcome (Record ownCtx))) params search ctx deps loaderData
      (ViewFields (RouteApi id params search ctx loaderData -> Effect (ReactComponent {})) ())
  }

foreign import withView_ :: CompiledRouteSpec -> CompiledRouteView -> CompiledRouteSpec
foreign import withShell_ :: Nullable (Effect (ReactComponent { children :: JSX })) -> CompiledRouteSpec -> CompiledRouteSpec
foreign import markDefaultBeforeLoad_ :: forall a. a -> a
foreign import isDefaultBeforeLoad_ :: forall a. a -> Boolean

defaultNoopBeforeLoad :: forall ctx. ctx -> Aff (RouteOutcome {})
defaultNoopBeforeLoad = markDefaultBeforeLoad_ \_ -> pure (Ok {})

-- | The defaults for `defineLayoutRoute` and `defineParentRoute`. Set at least `component`,
-- | and `beforeLoad` if the route has a `*Context.purs` module.
defaultLayoutRoute :: forall ctx search loader head headers. { | DefaultFields (ctx -> Aff (RouteOutcome {})) search loader head headers (ViewFields Unit ()) }
defaultLayoutRoute = defaultRoute { beforeLoad = defaultNoopBeforeLoad }

-- | Define a pathless layout around other pages (`Routes/Layout<Name>.purs`). `beforeLoad`
-- | must return the record in the layout's `*Context.purs` module.
defineLayoutRoute
  :: forall id params search parentCtx ownCtx ctx ssr deps loaderData
   . Union parentCtx ownCtx ctx
  => Nub ctx ctx
  => Wire (Record parentCtx)
  => Wire (Record ownCtx)
  => Wire (Record ctx)
  => Wire deps
  => Wire loaderData
  => LayoutHandle id params search parentCtx ownCtx ssr
  -> LayoutRouteConfig id params search parentCtx ownCtx ctx deps loaderData
  -> CompiledRouteSpec
defineLayoutRoute (LayoutHandle r) cfg =
  withView_ (compileRoute handle beforeLoadOpt cfg) (defineRouteView (viewConfig (cfg.component (routeApi handle)) cfg))
  where
  beforeLoadOpt = if isDefaultBeforeLoad_ cfg.beforeLoad then Nothing else Just cfg.beforeLoad
  handle :: RouteHandle id params search parentCtx ownCtx ssr
  handle = RouteHandle { path: r.routeId, routeId: r.routeId, search: r.search, parseSearch: r.parseSearch, ssrOverride: r.ssrOverride }

type ParentRouteConfig path params search parentCtx ownCtx ctx deps loaderData =
  LayoutRouteConfig path params search parentCtx ownCtx ctx deps loaderData

-- | Define a path-bearing parent route that provides context via a paired `*Context.purs`
-- | module (e.g. `Routes/Org/ParamOrgId.purs` + `Routes/Org/ParamOrgIdContext.purs`).
defineParentRoute
  :: forall path params search parentCtx ownCtx ctx ssr deps loaderData
   . Union parentCtx ownCtx ctx
  => Nub ctx ctx
  => Wire (Record parentCtx)
  => Wire (Record ownCtx)
  => Wire (Record ctx)
  => Wire deps
  => Wire loaderData
  => RouteHandle path params search parentCtx ownCtx ssr
  -> ParentRouteConfig path params search parentCtx ownCtx ctx deps loaderData
  -> CompiledRouteSpec
defineParentRoute handle cfg =
  withView_ (compileRoute handle beforeLoadOpt cfg) (defineRouteView (viewConfig (cfg.component (routeApi handle)) cfg))
  where
  beforeLoadOpt = if isDefaultBeforeLoad_ cfg.beforeLoad then Nothing else Just cfg.beforeLoad

type RootRouteConfig search ownCtx deps loaderData =
  { | RouteFields (BeforeLoadContext () search () -> Aff (RouteOutcome (Record ownCtx))) () search ownCtx deps loaderData
      ( ViewFields (RouteApi "__root__" () search ownCtx loaderData -> Effect (ReactComponent {}))
          ( shellComponent :: Maybe (Effect (ReactComponent { children :: JSX }))
          )
      )
  }

-- | The defaults for `defineRootRoute`. Set at least `component` (and optionally `shellComponent`).
defaultRootRoute
  :: forall ctx search loader head headers
   . { | DefaultFields (ctx -> Aff (RouteOutcome {})) search loader head headers
         ( ViewFields Unit
             ( shellComponent :: Maybe (Effect (ReactComponent { children :: JSX }))
             )
         )
     }
defaultRootRoute = Record.insert (Proxy :: Proxy "shellComponent") Nothing defaultLayoutRoute

-- | Define the document around every page (`Routes/Root.purs`).
-- | Supports `shellComponent`, `beforeLoad`, `loader`, `loaderDeps`, `head`, `headers`, and `RootContext.purs`.
defineRootRoute
  :: forall search ownCtx ssr deps loaderData
   . Wire (Record ownCtx)
  => Wire deps
  => Wire loaderData
  => RootHandle search ownCtx ssr
  -> RootRouteConfig search ownCtx deps loaderData
  -> CompiledRouteSpec
defineRootRoute (RootHandle r) cfg =
  withShell_ (toNullable (map once_ cfg.shellComponent))
    (withView_ (compileRoute handle beforeLoadOpt cfg) (defineRouteView (viewConfig (cfg.component (routeApi handle)) cfg)))
  where
  beforeLoadOpt = if isDefaultBeforeLoad_ cfg.beforeLoad then Nothing else Just cfg.beforeLoad
  handle :: RouteHandle "__root__" () search () ownCtx ssr
  handle = RouteHandle { path: "__root__", routeId: "__root__", search: r.search, parseSearch: r.parseSearch, ssrOverride: r.ssrOverride }

type RouteViewConfig = { | ViewFields (Effect (ReactComponent {})) () }

-- | The defaults for `defineRouteView`. Set at least `component`.
defaultRouteView :: { | ViewFields Unit () }
defaultRouteView =
  { component: unit
  , pendingComponent: Nothing
  , notFoundComponent: Nothing
  , errorComponent: Nothing
  }

-- | Define the components of a page made with `defineSplitRoute`, in its `*View.purs` module.
defineRouteView :: RouteViewConfig -> CompiledRouteView
defineRouteView cfg = makeRouteView_
  { component: once_ cfg.component
  , pendingComponent: toNullable (map once_ cfg.pendingComponent)
  , notFoundComponent: toNullable (map once_ cfg.notFoundComponent)
  , errorComponent: toNullable (map (wrapErrorComponent_ Nothing Just) cfg.errorComponent)
  }

viewConfig :: forall component other r. component -> { | ViewFields other r } -> { | ViewFields component () }
viewConfig component cfg =
  { component
  , pendingComponent: cfg.pendingComponent
  , notFoundComponent: cfg.notFoundComponent
  , errorComponent: cfg.errorComponent
  }

-- The loader decides the type of the loader data. A view can't choose it, so this isn't exported.
routeApi
  :: forall path params search parentCtx ownCtx ctx ssr loaderData
   . Wire loaderData
  => RouteHandle path params search parentCtx ownCtx ssr
  -> RouteApi path params search ctx loaderData
routeApi (RouteHandle r) = RouteApi { routeId: r.routeId, parseSearch: r.parseSearch, decode: fromWire }

-- Router merges the records of `beforeLoad` and sends them to the browser, so each one is
-- encoded first, and the merged record is decoded wherever it is used.
compileRoute
  :: forall path params search parentCtx ownCtx added ctx ssr deps loaderData beforeLoad r
   . Wire (Record parentCtx)
  => Wire added
  => Wire (Record ctx)
  => Wire deps
  => Wire loaderData
  => RouteHandle path params search parentCtx ownCtx ssr
  -> Maybe (BeforeLoadContext params search parentCtx -> Aff (RouteOutcome added))
  -> { | RouteFields beforeLoad params search ctx deps loaderData r }
  -> CompiledRouteSpec
compileRoute (RouteHandle handle) beforeLoad cfg = makeRouteOptions_
  { ssr: toNullable handle.ssrOverride
  , validateSearch: toNullable $ handle.search <#> \codec -> codec.serialize <<< codec.parse
  , beforeLoad: toNullable $ beforeLoad <#> \fn ctx ->
      fromAff (toWire <$> (fn (beforeLoadContext handle.parseSearch ctx) >>= runRouteOutcome))
  , loaderDeps: toNullable $ cfg.loader <#> \_ -> toWire <<< cfg.loaderDeps <<< handle.parseSearch
  , loader: toNullable $ cfg.loader <#> \fn ctx ->
      fromAff (toWire <$> (fn (loaderContext ctx) >>= runRouteOutcome))
  , head: toNullable $ cfg.head <#> \fn ctx -> formatHeadMeta <$> fn (headContext ctx)
  , headers: toNullable $ cfg.headers <#> \fn ctx -> fn (headContext ctx)
  , pendingMs: toNullable cfg.pendingMs
  , pendingMinMs: toNullable cfg.pendingMinMs
  , staleTime: toNullable cfg.staleTime
  , gcTime: toNullable cfg.gcTime
  }

type RawBeforeLoad params =
  { params :: Record params
  , search :: Foreign
  , context :: WireValue
  , location :: Location
  , signal :: AbortSignal
  , preload :: Boolean
  , cause :: String
  , raw :: RawLocalization
  }

type RawLoader params =
  { params :: Record params
  , deps :: WireValue
  , context :: WireValue
  , location :: Location
  , signal :: AbortSignal
  , preload :: Boolean
  , cause :: String
  , raw :: RawLocalization
  }

loaderContext
  :: forall params deps ctx
   . Wire (Record ctx)
  => Wire deps
  => RawLoader params
  -> LoaderContext params deps ctx
loaderContext ctx =
  { params: ctx.params
  , deps: fromWire ctx.deps
  , context: fromWire ctx.context
  , location: ctx.location
  , localization: localizationFromRaw ctx.raw
  , signal: ctx.signal
  , preload: ctx.preload
  , cause: parseLoaderCause ctx.cause
  }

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
  , cause: parseLoaderCause ctx.cause
  }
