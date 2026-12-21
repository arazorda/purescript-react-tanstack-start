-- | Global TanStack Start configuration (`createStart`) for optional `src/Start.purs`.
-- |
-- | Security invariant:
-- | In raw TanStack Start, defining `src/start.ts` silently disables built-in CSRF protection
-- | unless `createCsrfMiddleware()` is manually added to `requestMiddleware`.
-- | Here `CsrfProtection` defaults to `CsrfServerFunctions` so CSRF protection stays enabled
-- | automatically whenever `src/Start.purs` is present unless explicitly opted out via
-- | `CsrfDisabledUnsafe`.
module TanStack.Start.Config
  ( CsrfProtection(..)
  , csrfProtectionToRaw
  , StartOptions
  , defaultStartOptions
  , CompiledStartOptions
  , defineStartOptions
  ) where

import Prelude

import Data.Maybe (Maybe(..))
import Data.Nullable (toNullable)
import TanStack.Router.Route (SSRMode(..), ssrModeToRaw)
import TanStack.Start.Middleware (MiddlewareChain, RequestMiddlewareChain, toRawMiddlewareArray, toRawRequestMiddlewareArray)
import Unsafe.Coerce (unsafeCoerce)

-- | Exhaustive CSRF protection policy for `StartOptions`.
data CsrfProtection
  = CsrfServerFunctions
  | CsrfAllRequests
  | CsrfDisabledUnsafe

derive instance Eq CsrfProtection

csrfProtectionToRaw :: CsrfProtection -> String
csrfProtectionToRaw = case _ of
  CsrfServerFunctions -> "serverFn"
  CsrfAllRequests -> "all"
  CsrfDisabledUnsafe -> "disabled"

type StartOptions (reqCtx :: Row Type) (fnCtx :: Row Type) =
  { defaultSsr :: SSRMode
  , csrfProtection :: CsrfProtection
  , requestMiddleware :: Maybe (RequestMiddlewareChain reqCtx)
  , functionMiddleware :: Maybe (MiddlewareChain fnCtx)
  }

defaultStartOptions :: StartOptions () ()
defaultStartOptions =
  { defaultSsr: ModeSSRFull
  , csrfProtection: CsrfServerFunctions
  , requestMiddleware: Nothing
  , functionMiddleware: Nothing
  }

foreign import data CompiledStartOptions :: Type

defineStartOptions :: forall reqCtx fnCtx. StartOptions reqCtx fnCtx -> CompiledStartOptions
defineStartOptions opts =
  unsafeCoerce
    { defaultSsr: ssrModeToRaw opts.defaultSsr
    , csrfProtection: csrfProtectionToRaw opts.csrfProtection
    , requestMiddleware: toNullable (map toRawRequestMiddlewareArray opts.requestMiddleware)
    , functionMiddleware: toNullable (map toRawMiddlewareArray opts.functionMiddleware)
    }
