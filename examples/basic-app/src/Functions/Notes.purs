-- | Full-stack TanStack Start server functions and chained middleware written in
-- | 100% pure PureScript (zero JS FFI).
module Functions.Notes
  ( NotesPayload
  , requestTagMiddleware
  , auditMiddleware
  , getNotes
  , addNote
  , addNoteForm
  , getPostById
  , getCurrentSession
  , setDemoSessionCookie
  , redirectToAboutFn
  , readServerEnvDemo
  ) where

import Prelude

import Data.Array as Array
import Data.Either (Either(..))
import Data.Maybe (Maybe(..), isJust)
import Data.String (trim)
import Generated.Routes as Routes
import Routes.LayoutAuthenticatedContext (SessionUser)
import Server.SecretStore (Note, Post, appendNote, lookupPost, readNotes, readServerMeta)
import TanStack.Router (redirectTo, safeFromWire)
import TanStack.Start (FormData, FormValidator, FunctionMiddleware, GET(..), InputValidator, POST(..), ServerFn, composeMiddleware, continue, createFormServerFn, createFunctionMiddleware, createServerFn, createServerFnWithMiddleware, createValidatedServerFn, getCookie, getServerEnv, readFormField, setCookie, setResponseHeader, singleMiddleware, throwServerRedirect)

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
        continue (next { requestTag: "ps-mw-ok" })
    }

-- | Downstream middleware statically requiring `requestTag :: String` from upstream middleware.
auditMiddleware :: FunctionMiddleware ( requestTag :: String ) ( auditId :: String )
auditMiddleware =
  createFunctionMiddleware
    { server: \{ context, next } ->
        continue (next { auditId: "audit:" <> context.requestTag })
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

validateTitle :: InputValidator { title :: String }
validateTitle raw = case safeFromWire raw of
  Left err -> Left err
  Right (rec :: { title :: String }) ->
    let
      trimmed = trim rec.title
    in
      if trimmed == "" then Left "Title cannot be empty"
      else Right { title: trimmed }

addNote :: ServerFn POST { title :: String } Note
addNote =
  createValidatedServerFn POST
    { inputValidator: validateTitle
    , handler: \{ data: input } -> appendNote input.title
    }

validateNoteForm :: FormValidator { title :: String }
validateNoteForm fd = case readFormField "title" fd of
  Nothing -> Left "Missing form field: title"
  Just raw ->
    let
      trimmed = trim raw
    in
      if trimmed == "" then Left "Title cannot be empty"
      else Right { title: trimmed }

-- | POST-only `FormData` server function (GET + FormData is a compile error).
addNoteForm :: ServerFn POST FormData Note
addNoteForm =
  createFormServerFn
    { formValidator: validateNoteForm
    , handler: \{ data: input } -> appendNote input.title
    }

validatePostId :: InputValidator { postId :: String }
validatePostId = safeFromWire

getPostById :: ServerFn GET { postId :: String } (Maybe Post)
getPostById =
  createValidatedServerFn GET
    { inputValidator: validatePostId
    , handler: \{ data: input } -> lookupPost input.postId
    }

-- | Read authenticated session user from secure HttpOnly cookie (`ps_demo_user`).
getCurrentSession :: ServerFn GET Unit (Maybe SessionUser)
getCurrentSession =
  createServerFn GET
    { handler: do
        mUser <- getCookie "ps_demo_user"
        pure case mUser of
          Just name | trim name /= "" -> Just { name: trim name, role: Just "member" }
          _ -> Nothing
    }

-- | Set a session cookie using secure defaults (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`).
setDemoSessionCookie :: ServerFn POST { user :: String } { ok :: Boolean }
setDemoSessionCookie =
  createValidatedServerFn POST
    { inputValidator: safeFromWire
    , handler: \{ data: input } -> do
        setCookie "ps_demo_user" (trim input.user)
        pure { ok: true }
    }

-- | Demonstrate type-safe TanStack Router redirect thrown directly from inside a `ServerFn`.
redirectToAboutFn :: ServerFn GET Unit String
redirectToAboutFn =
  createServerFnWithMiddleware GET
    { middleware: singleMiddleware requestTagMiddleware
    , handler: \_ -> throwServerRedirect (redirectTo Routes.about {})
    }

-- | Only expose whether the demo setting exists.
readServerEnvDemo :: ServerFn GET Unit Boolean
readServerEnvDemo =
  createServerFn GET
    { handler: isJust <$> getServerEnv "PS_DEMO_SERVER_SECRET"
    }
