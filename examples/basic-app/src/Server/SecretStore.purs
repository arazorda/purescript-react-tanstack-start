-- | Strictly server-only data store.
-- | All operations return `ServerM`, so client components cannot call them,
-- | and `@tanstack/start-plugin-core` strips this entire module from client bundles.
module Server.SecretStore
  ( Note
  , Post
  , ServerMeta
  , readNotes
  , appendNote
  , readServerMeta
  , lookupPost
  ) where

import Prelude

import Data.Maybe (Maybe)
import Data.Nullable (Nullable, toMaybe)
import Effect (Effect)
import Effect.Class (liftEffect)
import TanStack.Start.ServerM (ServerM)

type Note =
  { id :: Int
  , title :: String
  }

type Post =
  { id :: String
  , title :: String
  , body :: String
  }

type ServerMeta =
  { pid :: Int
  , secretLength :: Int
  }

readNotes :: ServerM (Array Note)
readNotes = liftEffect readNotes_

appendNote :: String -> ServerM Note
appendNote title = liftEffect (appendNote_ title)

readServerMeta :: ServerM ServerMeta
readServerMeta = liftEffect readServerMeta_

lookupPost :: String -> ServerM (Maybe Post)
lookupPost id = liftEffect (toMaybe <$> lookupPost_ id)

foreign import readNotes_ :: Effect (Array Note)
foreign import appendNote_ :: String -> Effect Note
foreign import readServerMeta_ :: Effect ServerMeta
foreign import lookupPost_ :: String -> Effect (Nullable Post)
