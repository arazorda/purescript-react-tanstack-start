-- | Full-stack TanStack Start server functions and chained middleware written in
-- | 100% pure PureScript (zero JS FFI).
module Functions.Notes
  ( NotesPayload
  , requestTagMiddleware
  , auditMiddleware
  , getNotes
  , addNote
  , getPostById
  ) where

import Prelude

import Control.Monad.Except (runExcept)
import Data.Array as Array
import Data.Either (Either(..), hush)
import Data.Maybe (Maybe(..))
import Data.String (trim)
import Foreign (Foreign, readString)
import Foreign.Index (readProp)
import Server.SecretStore (Note, Post, appendNote, lookupPost, readNotes, readServerMeta)
import TanStack.Start (FunctionMiddleware, GET(..), InputValidator, POST(..), ServerFn, composeMiddleware, createFunctionMiddleware, createServerFnWithMiddleware, createValidatedServerFn, setResponseHeader, singleMiddleware)

type NotesPayload =
  { notes :: Array Note
  , featured :: Maybe Note
  , serverPid :: Int
  , tag :: String
  , audit :: String
  }

requestTagMiddleware :: FunctionMiddleware () ( requestTag :: String )
requestTagMiddleware =
  createFunctionMiddleware
    { server: \{ next } -> do
        setResponseHeader "x-purescript-start" "1"
        next { requestTag: "ps-mw-ok" }
    }

-- | Downstream middleware statically requiring `requestTag :: String` from upstream middleware.
auditMiddleware :: FunctionMiddleware ( requestTag :: String ) ( auditId :: String )
auditMiddleware =
  createFunctionMiddleware
    { server: \{ context, next } ->
        next { auditId: "audit:" <> context.requestTag }
    }

getNotes :: ServerFn GET Unit NotesPayload
getNotes =
  createServerFnWithMiddleware GET
    { middleware: composeMiddleware (singleMiddleware requestTagMiddleware) auditMiddleware
    , handler: \{ context } -> do
        notes <- readNotes
        meta <- readServerMeta
        pure
          { notes
          , featured: Array.head notes
          , serverPid: meta.pid
          , tag: context.requestTag
          , audit: context.auditId
          }
    }

readStringField :: String -> Foreign -> Maybe String
readStringField key raw = hush (runExcept (readProp key raw >>= readString))

validateTitle :: InputValidator { title :: String }
validateTitle raw = case readStringField "title" raw of
  Nothing -> Left "Expected { title: String }"
  Just t ->
    let
      trimmed = trim t
    in
      if trimmed == "" then Left "Title cannot be empty"
      else Right { title: trimmed }

addNote :: ServerFn POST { title :: String } Note
addNote =
  createValidatedServerFn POST
    { inputValidator: validateTitle
    , handler: \{ data: input } -> appendNote input.title
    }

validatePostId :: InputValidator { postId :: String }
validatePostId raw = case readStringField "postId" raw of
  Nothing -> Left "Expected { postId: String }"
  Just pid -> Right { postId: pid }

getPostById :: ServerFn GET { postId :: String } (Maybe Post)
getPostById =
  createValidatedServerFn GET
    { inputValidator: validatePostId
    , handler: \{ data: input } -> lookupPost input.postId
    }
