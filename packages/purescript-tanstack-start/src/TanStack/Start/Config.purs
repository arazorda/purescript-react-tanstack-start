-- | Options for `src/Start.purs`.
-- |
-- | An app with its own start options has to add TanStack Start's check for requests from other
-- | sites itself. `defaultStartOptions` does that.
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
  | CsrfDisabledUnsafe

derive instance Eq CsrfProtection

csrfProtectionToRaw :: CsrfProtection -> String
csrfProtectionToRaw = case _ of
  CsrfServerFunctions -> "serverFn"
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
