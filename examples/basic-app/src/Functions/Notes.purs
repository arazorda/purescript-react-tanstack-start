-- | Full-stack TanStack Start server functions and middleware written in PureScript.
module Functions.Notes
  ( NotesPayload
  , requestTagMiddleware
  , getNotes
  , addNote
  , getPostById
  ) where

import Prelude

import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable, toMaybe)
import Data.String (trim)
import Foreign (Foreign)
import Server.SecretStore (Note, Post, appendNote, lookupPost, readNotes, readServerMeta)
import TanStack.Start (FunctionMiddleware, GET(..), InputValidator, POST(..), ServerFn, createFunctionMiddleware, createServerFnWithMiddleware, createValidatedServerFn, setResponseHeader, singleMiddleware)

type NotesPayload =
  { notes :: Array Note
  , serverPid :: Int
  , tag :: String
  }

requestTagMiddleware :: FunctionMiddleware () ( requestTag :: String )
requestTagMiddleware =
  createFunctionMiddleware
    { server: \{ next } -> do
        setResponseHeader "x-purescript-start" "1"
        next { requestTag: "ps-mw-ok" }
    }

getNotes :: ServerFn GET Unit NotesPayload
getNotes =
  createServerFnWithMiddleware GET
    { middleware: singleMiddleware requestTagMiddleware
    , handler: \{ context } -> do
        notes <- readNotes
        meta <- readServerMeta
        pure
          { notes
          , serverPid: meta.pid
          , tag: context.requestTag
          }
    }

validateTitle :: InputValidator { title :: String }
validateTitle raw = case toMaybe (readStringField_ "title" raw) of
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
validatePostId raw = case toMaybe (readStringField_ "postId" raw) of
  Nothing -> Left "Expected { postId: String }"
  Just pid -> Right { postId: pid }

getPostById :: ServerFn GET { postId :: String } (Maybe Post)
getPostById =
  createValidatedServerFn GET
    { inputValidator: validatePostId
    , handler: \{ data: input } -> lookupPost input.postId
    }

foreign import readStringField_ :: String -> Foreign -> Nullable String
