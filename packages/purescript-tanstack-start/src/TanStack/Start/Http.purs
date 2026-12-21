-- | Shared HTTP status ADT and standard response builders used by both
-- | `TanStack.Start.Middleware` (short-circuit responses) and `TanStack.Start.Server`
-- | (API routes).
module TanStack.Start.Http
  ( HttpStatus(..)
  , statusCode
  , ApiResponse
  , WebResponse
  , jsonResponse
  , jsonRawResponse
  , textResponse
  , emptyResponse
  , withResponseHeader
  , toWebResponse
  ) where

import Prelude

import Foreign (Foreign)
import Foreign.Object (Object)
import Foreign.Object as Object
import TanStack.Router.Serializable (class PlainJson, toPlainJson)

-- | Exhaustive HTTP status ADT so invalid status codes (e.g. -1, 99999) are unrepresentable.
data HttpStatus
  = StatusOK
  | StatusCreated
  | StatusAccepted
  | StatusNoContent
  | StatusMovedPermanently
  | StatusFound
  | StatusSeeOther
  | StatusNotModified
  | StatusBadRequest
  | StatusUnauthorized
  | StatusForbidden
  | StatusNotFound
  | StatusMethodNotAllowed
  | StatusConflict
  | StatusUnprocessableEntity
  | StatusTooManyRequests
  | StatusInternalServerError
  | StatusBadGateway
  | StatusServiceUnavailable

derive instance Eq HttpStatus

statusCode :: HttpStatus -> Int
statusCode = case _ of
  StatusOK -> 200
  StatusCreated -> 201
  StatusAccepted -> 202
  StatusNoContent -> 204
  StatusMovedPermanently -> 301
  StatusFound -> 302
  StatusSeeOther -> 303
  StatusNotModified -> 304
  StatusBadRequest -> 400
  StatusUnauthorized -> 401
  StatusForbidden -> 403
  StatusNotFound -> 404
  StatusMethodNotAllowed -> 405
  StatusConflict -> 409
  StatusUnprocessableEntity -> 422
  StatusTooManyRequests -> 429
  StatusInternalServerError -> 500
  StatusBadGateway -> 502
  StatusServiceUnavailable -> 503

type ApiResponse =
  { status :: HttpStatus
  , headers :: Object String
  , body :: String
  }

foreign import data WebResponse :: Type

-- | Create a standard, tag-free JSON HTTP response for external REST consumers.
-- | Unlike `Wire`, `PlainJson` serializes `Nothing` as `null` and `Just x` as `x`.
jsonResponse :: forall a. PlainJson a => HttpStatus -> a -> ApiResponse
jsonResponse status value =
  { status
  , headers: Object.singleton "content-type" "application/json; charset=utf-8"
  , body: jsonStringify_ (toPlainJson value)
  }

-- | Create a JSON HTTP response from an already-encoded `Foreign` payload.
jsonRawResponse :: HttpStatus -> Foreign -> ApiResponse
jsonRawResponse status value =
  { status
  , headers: Object.singleton "content-type" "application/json; charset=utf-8"
  , body: jsonStringify_ value
  }

-- | Create a plain-text HTTP response.
textResponse :: HttpStatus -> String -> ApiResponse
textResponse status body =
  { status
  , headers: Object.singleton "content-type" "text/plain; charset=utf-8"
  , body
  }

-- | Create an empty-body HTTP response (e.g. `StatusNoContent` 204, `HEAD`, `OPTIONS`).
emptyResponse :: HttpStatus -> ApiResponse
emptyResponse status =
  { status
  , headers: Object.empty
  , body: ""
  }

-- | Attach or override a header on an `ApiResponse`.
withResponseHeader :: String -> String -> ApiResponse -> ApiResponse
withResponseHeader name value res =
  res { headers = Object.insert name value res.headers }

toWebResponse :: ApiResponse -> WebResponse
toWebResponse res = toWebResponse_
  { status: statusCode res.status
  , headers: res.headers
  , body: res.body
  }

foreign import toWebResponse_ :: { status :: Int, headers :: Object String, body :: String } -> WebResponse
foreign import jsonStringify_ :: forall a. a -> String
