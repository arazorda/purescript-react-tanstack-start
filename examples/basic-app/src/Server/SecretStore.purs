-- | Strictly server-only data store written in 100% pure PureScript (zero JS FFI).
-- | All operations return `ServerM`, so client components cannot call them,
-- | and `@tanstack/start-plugin-core` strips this entire module (and `node:process`)
-- | from client bundles.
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

import Data.Array as Array
import Data.Maybe (Maybe(..))
import Data.Posix (Pid(..))
import Data.String as String
import Data.Tuple (Tuple(..))
import Foreign.Object (Object)
import Foreign.Object as Object
import Node.Process as Process
import TanStack.Start (ServerM, ServerRef, createServerRef, modifyServerRef, readServerRef)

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

-- | Sentinel secret used by automated tests to prove zero leakage into client bundles.
serverOnlySecret :: String
serverOnlySecret = "SUPER_SECRET_SERVER_ONLY_TOKEN_987654321"

notesRef :: ServerRef (Array Note)
notesRef = createServerRef
  [ { id: 1, title: "PureScript + TanStack Start SSR works!" }
  , { id: 2, title: "Zero server code leaked to client bundle" }
  ]

posts :: Object Post
posts = Object.fromFoldable
  [ Tuple "1"
      { id: "1"
      , title: "Type-Safe Full-Stack PureScript"
      , body: "Built on React 19 + TanStack Start."
      }
  , Tuple "2"
      { id: "2"
      , title: "Zero-Cost Abstractions"
      , body: "Phantom RouteHandles and ServerM erase completely at runtime, and text such as </script> stays text."
      }
  ]

readNotes :: ServerM (Array Note)
readNotes = readServerRef notesRef

appendNote :: String -> ServerM Note
appendNote title = do
  updated <- modifyServerRef
    (\xs -> Array.snoc xs { id: Array.length xs + 1, title })
    notesRef
  pure case Array.last updated of
    Just note -> note
    Nothing -> { id: 1, title }

readServerMeta :: ServerM ServerMeta
readServerMeta = do
  let Pid pid = Process.pid
  pure
    { pid
    , secretLength: String.length serverOnlySecret
    }

lookupPost :: String -> ServerM (Maybe Post)
lookupPost id = pure (Object.lookup id posts)
