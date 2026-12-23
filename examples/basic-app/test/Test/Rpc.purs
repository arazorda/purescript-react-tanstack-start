-- | Vitest supplies the HTTP clients for the built server. Keep request encoding,
-- | result decoding and assertions with the actual application types.
module Test.Rpc (addNotes, posts, publicPost, csv) where

import Prelude

import Control.Promise (Promise)
import Data.Either (Either(..))
import Data.Maybe (Maybe(..))
import Effect (Effect)
import Effect.Aff (throwError)
import Effect.Class (liftEffect)
import Effect.Exception (error)
import Server.SecretStore (Note, Post)
import TanStack.Router.Promise (fromAff)
import TanStack.Start (FormData, GET, POST, RawServerFn, ServerFn, ServerFnError(..), appendFormField, callRawServerFn, callServerFn, newFormData, readWebResponseText)
import Test.Assert (check, equal)

addNotes
  :: { json :: ServerFn POST { title :: String } Note, form :: ServerFn POST FormData Note }
  -> Effect (Promise Unit)
addNotes clients = fromAff do
  callServerFn clients.json { title: "   " } >>= equal "blank title" (Left (ValidationError "Title cannot be empty"))
  let title = "Created over HTTP POST RPC"
  callServerFn clients.json { title } >>= equal "JSON POST" (Right { id: 3, title })
  let submit value = do
        body <- liftEffect newFormData
        liftEffect $ appendFormField "title" value body
        callServerFn clients.form body
  bad <- submit "  "
  check "form validation" case bad of
    Left (ValidationError _) -> true
    _ -> false
  submit "Created via FormData POST" >>= equal "form POST" (Right { id: 4, title: "Created via FormData POST" })

posts :: ServerFn GET { postId :: String } (Maybe Post) -> Effect (Promise Unit)
posts client = fromAff do
  found <- callServerFn client { postId: "1" }
  equal "post title" (Right (Just "Type-Safe Full-Stack PureScript")) (map (map _.title) found)
  callServerFn client { postId: "999" } >>= equal "missing post" (Right Nothing)

publicPost :: ServerFn GET { postId :: String } Post -> Effect (Promise Unit)
publicPost client = fromAff $
  callServerFn client { postId: "999" } >>= equal "public 404" (Left NotFoundError)

csv :: RawServerFn GET { label :: String } -> Effect (Promise String)
csv client = fromAff do
  result <- callRawServerFn client { label: "ps" }
  case result of
    Left err -> throwError (error (show err))
    Right response -> readWebResponseText response
