-- | Compile-time-safe public environment variable access (`VITE_*` only).
-- |
-- | Attempting to read a non-`VITE_` secret (e.g. `DATABASE_URL` or `SESSION_SECRET`)
-- | via `getPublicEnv` fails at compile time because `Prim.Symbol.Append "VITE_" rest name`
-- | cannot be solved. For server-only secrets, use `getServerEnv` / `requireServerEnv`
-- | in `TanStack.Start.Server` (restricted to `ServerM`).
module TanStack.Start.Env
  ( getPublicEnv
  ) where

import Prelude

import Data.Maybe (Maybe)
import Data.Nullable (Nullable, toMaybe)
import Data.Symbol (class IsSymbol, reflectSymbol)
import Effect (Effect)
import Effect.Uncurried (EffectFn1, runEffectFn1)
import Prim.Symbol (class Append)
import Type.Proxy (Proxy)

-- | Read a Vite public environment variable (`import.meta.env.<name>`).
-- | Statically requires `name` to begin with `"VITE_"`.
getPublicEnv
  :: forall name rest
   . Append "VITE_" rest name
  => IsSymbol name
  => Proxy name
  -> Effect (Maybe String)
getPublicEnv proxy = toMaybe <$> runEffectFn1 getPublicEnv_ (reflectSymbol proxy)

foreign import getPublicEnv_ :: EffectFn1 String (Nullable String)
