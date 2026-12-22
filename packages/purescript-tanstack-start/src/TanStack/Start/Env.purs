-- | Environment variables that Vite puts in the browser's code. Their names start with
-- | `VITE_`, and any other name is a compile error. For secrets, use `getServerEnv`.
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
