-- | Options for `src/Start.purs` and typed access to global middleware context.
-- |
-- | Use `defineStart` (or `defineStartWith` when global `functionMiddleware` depends on
-- | global `requestMiddleware` context) in `src/Start.purs` to get both
-- | `options :: CompiledStartOptions` and a type-safe `context :: StartContext reqCtx allFnCtx`
-- | token. Under `strict: true`, `defineStart` / `defineStartWith` are only permitted in
-- | `src/Start.purs` and verified against `startOptions` so `StartContext` cannot be forged.
module TanStack.Start.Config
  ( CsrfProtection(..)
  , csrfProtectionToRaw
  , StartOptions
  , defaultStartOptions
  , CompiledStartOptions
  , StartContext
  , defineStart
  , defineStartWith
  , defineStartOptions
  , globalRequestMiddleware
  , globalFunctionMiddleware
  , getGlobalRequestContext
  ) where

import Prelude

import Effect (Effect)
import Effect.Class (liftEffect)
import Prim.Row (class Nub, class Union)
import TanStack.Router.Route (SSRMode(..), ssrModeToRaw)
import TanStack.Start.Middleware (MiddlewareChain, RequestMiddlewareChain, noFunctionMiddleware, noRequestMiddleware, toRawMiddlewareArray, toRawRequestMiddlewareArray, unsafeSeedMiddlewareChain, unsafeSeedRequestMiddlewareChain)
import TanStack.Start.ServerM (ServerM)
import Unsafe.Coerce (unsafeCoerce)

-- | Exhaustive CSRF protection policy for `StartOptions`.
data CsrfProtection
  = CsrfServerFunctions
  | CsrfDisabledUnsafe

derive instance Eq CsrfProtection

csrfProtectionToRaw :: CsrfProtection -> String
csrfProtectionToRaw = case _ of
  CsrfServerFunctions -> "serverFn"
  CsrfDisabledUnsafe -> "disabled"

type StartOptions (reqCtx :: Row Type) (fnCtx :: Row Type) =
  { defaultSsr :: SSRMode
  , csrfProtection :: CsrfProtection
  , requestMiddleware :: RequestMiddlewareChain reqCtx
  , functionMiddleware :: MiddlewareChain fnCtx
  }

defaultStartOptions :: StartOptions () ()
defaultStartOptions =
  { defaultSsr: ModeSSRFull
  , csrfProtection: CsrfServerFunctions
  , requestMiddleware: noRequestMiddleware
  , functionMiddleware: noFunctionMiddleware
  }

foreign import data CompiledStartOptions :: Type

-- | Unforgeable token proving the global `requestMiddleware` (`reqCtx`) and combined
-- | `requestMiddleware + functionMiddleware` (`allFnCtx`) configured in `src/Start.purs`.
newtype StartContext (reqCtx :: Row Type) (allFnCtx :: Row Type) = StartContext Unit

type role StartContext nominal nominal

-- | Compile `StartOptions` and return both `options` (for `startOptions`) and `context`
-- | (for `getGlobalRequestContext`, `globalRequestMiddleware`, and `globalFunctionMiddleware`).
-- | Rejects colliding field names between `requestMiddleware` and `functionMiddleware`.
defineStart
  :: forall reqCtx fnCtx allFnCtx
   . Union reqCtx fnCtx allFnCtx
  => Nub allFnCtx allFnCtx
  => StartOptions reqCtx fnCtx
  -> { options :: CompiledStartOptions, context :: StartContext reqCtx allFnCtx }
defineStart opts =
  { options: defineStartOptions opts
  , context: StartContext unit
  }

-- | Like `defineStart`, when global `functionMiddleware` depends on context fields added by
-- | global `requestMiddleware` (seed the function chain with `globalFunctionMiddleware reqCtx`).
-- | Rejects dropping or colliding with fields from `reqCtx`.
defineStartWith
  :: forall reqCtx addedFnCtx allFnCtx
   . Union reqCtx addedFnCtx allFnCtx
  => Nub allFnCtx allFnCtx
  => StartOptions reqCtx ()
  -> (StartContext reqCtx reqCtx -> MiddlewareChain allFnCtx)
  -> { options :: CompiledStartOptions, context :: StartContext reqCtx allFnCtx }
defineStartWith opts mkFnMiddleware =
  let
    fnMiddleware = mkFnMiddleware (StartContext unit)
  in
    { options: unsafeCoerce
        { defaultSsr: ssrModeToRaw opts.defaultSsr
        , csrfProtection: csrfProtectionToRaw opts.csrfProtection
        , requestMiddleware: toRawRequestMiddlewareArray opts.requestMiddleware
        , functionMiddleware: toRawMiddlewareArray fnMiddleware
        }
    , context: StartContext unit
    }

defineStartOptions
  :: forall reqCtx fnCtx allFnCtx
   . Union reqCtx fnCtx allFnCtx
  => Nub allFnCtx allFnCtx
  => StartOptions reqCtx fnCtx
  -> CompiledStartOptions
defineStartOptions opts =
  unsafeCoerce
    { defaultSsr: ssrModeToRaw opts.defaultSsr
    , csrfProtection: csrfProtectionToRaw opts.csrfProtection
    , requestMiddleware: toRawRequestMiddlewareArray opts.requestMiddleware
    , functionMiddleware: toRawMiddlewareArray opts.functionMiddleware
    }

-- | Seed a per-route API `RequestMiddlewareChain` with the context provided by global
-- | `Start.purs` `requestMiddleware` (runs zero extra middleware at runtime).
globalRequestMiddleware :: forall reqCtx allFnCtx. StartContext reqCtx allFnCtx -> RequestMiddlewareChain reqCtx
globalRequestMiddleware _ = unsafeSeedRequestMiddlewareChain

-- | Seed a `ServerFn` `MiddlewareChain` with the combined context provided by global
-- | `Start.purs` `requestMiddleware` and `functionMiddleware` (runs zero extra middleware at runtime).
globalFunctionMiddleware :: forall reqCtx allFnCtx. StartContext reqCtx allFnCtx -> MiddlewareChain allFnCtx
globalFunctionMiddleware _ = unsafeSeedMiddlewareChain

-- | Read the global request context provided by `Start.purs`'s `requestMiddleware` inside `ServerM`.
getGlobalRequestContext :: forall reqCtx allFnCtx. StartContext reqCtx allFnCtx -> ServerM (Record reqCtx)
getGlobalRequestContext _ = liftEffect getGlobalStartContext_

foreign import getGlobalStartContext_ :: forall ctx. Effect (Record ctx)
