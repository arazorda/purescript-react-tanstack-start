-- | Server functions and middleware.
module Functions.Notes
  ( NotesPayload
  , requestTagMiddleware
  , auditMiddleware
  , getNotes
  , addNote
  , addNoteForm
  , getPostById
  , getPublicPostById
  , getPublicFailingFn
  , getCurrentSession
  , setDemoSessionCookie
  , redirectToAboutFn
  , readServerEnvDemo
  , exportNotesJsonRaw
  , exportNotesCsv
  , streamNoteLines
  ) where

import Prelude

import Data.Array as Array
import Data.Either (Either(..))
import Data.Maybe (Maybe(..), isJust)
import Data.String (trim)
import Data.Tuple (Tuple(..))
import Effect.Aff (throwError)
import Effect.Class (liftEffect)
import Effect.Exception (error)
import Foreign.Object as Object
import Generated.Routes as Routes
import Routes.LayoutAuthenticatedContext (SessionUser)
import Server.SecretStore (Note, Post, appendNote, readNotes, readPostStore, readServerMeta)
import TanStack.Router (createByteStream, redirectTo, safeFromWire)
import TanStack.Start (FormData, FormValidator, FunctionMiddleware, GET(..), HttpStatus(..), InputValidator, POST(..), RawServerFn, RawStream, ServerFn, composeMiddleware, continue, createFormServerFn, createFunctionMiddleware, createPublicGetFn, createRawServerFn, createServerFn, getCookie, getServerEnv, jsonResponse, rawTextStream, readFormField, setCookie, setResponseHeader, singleMiddleware, textResponse, throwServerNotFound, throwServerRedirect)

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
  createServerFn GET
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
  createServerFn POST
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
  createServerFn GET
    { inputValidator: validatePostId
    , handler: \{ data: input } -> Object.lookup input.postId <$> readPostStore
    }

-- | Public, CDN-cacheable GET server function running in `PublicServerM`.
-- | Dynamic `cacheHeaders` compute per-record cache tags ONLY after the handler succeeds;
-- | short-TTL `notFoundCacheHeaders` are attached on `throwServerNotFound`.
getPublicPostById :: ServerFn GET { postId :: String } Post
getPublicPostById =
  createPublicGetFn
    { inputValidator: validatePostId
    , cacheHeaders: \post ->
        [ Tuple "Cache-Control" "public, max-age=60, s-maxage=300"
        , Tuple "Vercel-CDN-Cache-Control" "public, s-maxage=300, stale-while-revalidate=600"
        , Tuple "Vercel-Cache-Tag" ("post:" <> post.id <> ",posts")
        ]
    , notFoundCacheHeaders:
        [ Tuple "Cache-Control" "public, max-age=0, s-maxage=30"
        , Tuple "Vercel-Cache-Tag" "posts"
        ]
    , handler: \{ data: input } -> do
        store <- readPostStore
        case Object.lookup input.postId store of
          Just post -> pure post
          Nothing -> throwServerNotFound
    }

-- | Public GET server function that fails so E2E tests can verify cache headers are NOT attached on error.
getPublicFailingFn :: ServerFn GET Unit String
getPublicFailingFn =
  createPublicGetFn
    { cacheHeaders: \_ ->
        [ Tuple "Cache-Control" "public, s-maxage=300"
        , Tuple "Vercel-CDN-Cache-Control" "public, s-maxage=300"
        ]
    , handler: \_ -> throwError (error "db-down")
    }

-- | Read authenticated session user from secure HttpOnly cookie (`ps_demo_user`).
getCurrentSession :: ServerFn GET Unit (Maybe SessionUser)
getCurrentSession =
  createServerFn GET
    { handler: \_ -> do
        mUser <- getCookie "ps_demo_user"
        pure case mUser of
          Just name | trim name /= "" -> Just { name: trim name, role: Just "member" }
          _ -> Nothing
    }

-- | Set a session cookie using secure defaults (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`).
setDemoSessionCookie :: ServerFn POST { user :: String } { ok :: Boolean }
setDemoSessionCookie =
  createServerFn POST
    { inputValidator: safeFromWire
    , handler: \{ data: input } -> do
        setCookie "ps_demo_user" (trim input.user)
        pure { ok: true }
    }

-- | Demonstrate type-safe TanStack Router redirect thrown directly from inside a `ServerFn`.
redirectToAboutFn :: ServerFn GET Unit String
redirectToAboutFn =
  createServerFn GET
    { middleware: singleMiddleware requestTagMiddleware
    , handler: \_ -> throwServerRedirect (redirectTo Routes.about {})
    }

-- | Only expose whether the demo setting exists.
readServerEnvDemo :: ServerFn GET Unit Boolean
readServerEnvDemo =
  createServerFn GET
    { handler: \_ -> isJust <$> getServerEnv "PS_DEMO_SERVER_SECRET"
    }

-- | Raw HTTP server function returning a JSON `ApiResponse`.
exportNotesJsonRaw :: RawServerFn GET Unit
exportNotesJsonRaw =
  createRawServerFn GET
    { handler: \_ -> do
        notes <- readNotes
        pure $ jsonResponse StatusOK { count: Array.length notes, kind: "raw-json" }
    }

-- | Raw HTTP server function with validated input returning CSV text.
exportNotesCsv :: RawServerFn GET { label :: String }
exportNotesCsv =
  createRawServerFn GET
    { inputValidator: safeFromWire
    , handler: \{ data: input } -> do
        notes <- readNotes
        pure $ textResponse StatusOK ("label,count\n" <> input.label <> "," <> show (Array.length notes) <> "\n")
    }

-- | Server function returning a streaming `RawStream` (`ReadableStream<Uint8Array>`).
streamNoteLines :: ServerFn GET Unit RawStream
streamNoteLines =
  createServerFn GET
    { handler: \_ -> do
        stream <- liftEffect $ createByteStream \{ enqueueText, close } -> do
          liftEffect $ enqueueText "chunk-1\n"
          liftEffect $ enqueueText "chunk-2\n"
          liftEffect close
        pure (rawTextStream stream)
    }
