-- | Shared HTTP status ADT, streaming/binary response builders, and Web Request/Response
-- | helpers used by `TanStack.Start.Middleware`, `TanStack.Start.Server`, and `TanStack.Start.ServerFn`.
module TanStack.Start.Http
  ( CustomStatusCode
  , customStatusCode
  , customStatus
  , HttpStatus(..)
  , statusCode
  , ApiRequest
  , apiRequestMethod
  , apiRequestUrl
  , apiRequestHeader
  , apiRequestHeaders
  , apiRequestCookie
  , apiRequestCookies
  , isSecureApiRequest
  , apiRequestSignal
  , apiRequestSearchParam
  , apiRequestSearchParams
  , apiRequestBodyStream
  , SameSitePolicy(..)
  , CookieOptions
  , RawCookieOptions
  , defaultSecureCookieOptions
  , devCookieOptions
  , encodeCookieOptions
  , ApiResponseBody(..)
  , ApiResponse
  , WebResponse
  , webResponseStatus
  , webResponseOk
  , webResponseHeader
  , webResponseHeaders
  , webResponseSetCookies
  , readWebResponseText
  , readWebResponseBytes
  , webResponseBodyStream
  , RawStream
  , rawStream
  , rawTextStream
  , unwrapRawStream
  , jsonResponse
  , jsonRawResponse
  , textResponse
  , htmlResponse
  , bytesResponse
  , streamResponse
  , sseResponse
  , redirectResponse
  , emptyResponse
  , withResponseHeader
  , appendApiResponseHeader
  , withCookie
  , withCookieOptions
  , tryWithCookie
  , tryWithCookieOptions
  , clearCookie
  , clearCookieWithOptions
  , toWebResponse
  ) where

import Prelude

import Control.Promise (Promise)
import TanStack.Router.Promise (toAffE)
import Data.Array as Array
import Data.ArrayBuffer.Types (Uint8Array)
import Data.Either (Either(..))
import Data.Function.Uncurried (Fn2, Fn3, Fn5, runFn2, runFn3, runFn5)
import Data.JSDate (JSDate)
import Data.Maybe (Maybe(..))
import Data.Nullable (Nullable, toMaybe, toNullable)
import Data.String as String
import Data.Tuple (Tuple(..))
import Effect.Aff (Aff)
import Effect.Uncurried (EffectFn1, runEffectFn1)
import Foreign (Foreign)
import Foreign.Object (Object)
import React.Basic.DOM (TrustedHtml)
import TanStack.Router.Route (AbortSignal)
import TanStack.Router.Serializable (class PlainJson, class Wire, ByteStream, toPlainJson, unchanged)
import Unsafe.Coerce (unsafeCoerce)

-- | Validated custom HTTP status code (200–599, per the Fetch `Response` specification).
newtype CustomStatusCode = CustomStatusCode Int

derive instance Eq CustomStatusCode

customStatusCode :: Int -> Maybe CustomStatusCode
customStatusCode n
  | n >= 200 && n <= 599 = Just (CustomStatusCode n)
  | otherwise = Nothing

-- | Construct an `HttpStatus` for any valid Fetch HTTP status code (200–599).
customStatus :: Int -> Maybe HttpStatus
customStatus = map StatusCustom <<< customStatusCode

-- | Exhaustive HTTP status ADT so invalid status codes (e.g. -1, 99999) are unrepresentable.
data HttpStatus
  = StatusOK
  | StatusCreated
  | StatusAccepted
  | StatusNoContent
  | StatusPartialContent
  | StatusMovedPermanently
  | StatusFound
  | StatusSeeOther
  | StatusNotModified
  | StatusTemporaryRedirect
  | StatusPermanentRedirect
  | StatusBadRequest
  | StatusUnauthorized
  | StatusPaymentRequired
  | StatusForbidden
  | StatusNotFound
  | StatusMethodNotAllowed
  | StatusRequestTimeout
  | StatusConflict
  | StatusGone
  | StatusPayloadTooLarge
  | StatusUnsupportedMediaType
  | StatusUnprocessableEntity
  | StatusTooManyRequests
  | StatusInternalServerError
  | StatusBadGateway
  | StatusServiceUnavailable
  | StatusGatewayTimeout
  | StatusCustom CustomStatusCode

derive instance Eq HttpStatus

statusCode :: HttpStatus -> Int
statusCode = case _ of
  StatusOK -> 200
  StatusCreated -> 201
  StatusAccepted -> 202
  StatusNoContent -> 204
  StatusPartialContent -> 206
  StatusMovedPermanently -> 301
  StatusFound -> 302
  StatusSeeOther -> 303
  StatusNotModified -> 304
  StatusTemporaryRedirect -> 307
  StatusPermanentRedirect -> 308
  StatusBadRequest -> 400
  StatusUnauthorized -> 401
  StatusPaymentRequired -> 402
  StatusForbidden -> 403
  StatusNotFound -> 404
  StatusMethodNotAllowed -> 405
  StatusRequestTimeout -> 408
  StatusConflict -> 409
  StatusGone -> 410
  StatusPayloadTooLarge -> 413
  StatusUnsupportedMediaType -> 415
  StatusUnprocessableEntity -> 422
  StatusTooManyRequests -> 429
  StatusInternalServerError -> 500
  StatusBadGateway -> 502
  StatusServiceUnavailable -> 503
  StatusGatewayTimeout -> 504
  StatusCustom (CustomStatusCode n) -> n

-- | Opaque Web `Request` passed into `defineApiRoute` handlers and `createRequestMiddleware`.
foreign import data ApiRequest :: Type

apiRequestMethod :: ApiRequest -> String
apiRequestMethod = apiRequestMethod_

apiRequestUrl :: ApiRequest -> String
apiRequestUrl = apiRequestUrl_

apiRequestHeader :: String -> ApiRequest -> Maybe String
apiRequestHeader name req = toMaybe (runFn2 apiRequestHeader_ name req)

apiRequestHeaders :: ApiRequest -> Object String
apiRequestHeaders = apiRequestHeaders_

-- | Parse all cookies from the request's `Cookie` header.
apiRequestCookies :: ApiRequest -> Object String
apiRequestCookies req = case apiRequestHeader "cookie" req of
  Nothing -> parseCookieHeader_ ""
  Just raw -> parseCookieHeader_ raw

-- | Look up a single cookie by name from the request's `Cookie` header.
apiRequestCookie :: String -> ApiRequest -> Maybe String
apiRequestCookie name req = case apiRequestHeader "cookie" req of
  Nothing -> Nothing
  Just raw -> toMaybe (runFn2 lookupCookieHeader_ name raw)

-- | Return whether the request arrived over HTTPS. Pass `{ xForwardedProto: true }` only
-- | behind a trusted reverse proxy or CDN (matches `getRequestProtocol`).
isSecureApiRequest :: { xForwardedProto :: Boolean } -> ApiRequest -> Boolean
isSecureApiRequest opts req = runFn2 isSecureApiRequest_ opts req

-- | Exhaustive `SameSite` policy ADT making the browser-invalid combination
-- | `SameSite=None` without `Secure=true` unrepresentable.
data SameSitePolicy
  = SameSiteStrict
  | SameSiteLax
  | SameSiteNoneSecure

derive instance Eq SameSitePolicy

type CookieOptions =
  { httpOnly :: Boolean
  , secure :: Boolean
  , sameSite :: SameSitePolicy
  , path :: String
  , domain :: Maybe String
  , maxAge :: Maybe Int
  , expires :: Maybe JSDate
  , partitioned :: Boolean
  }

-- | Secure cookie defaults (`httpOnly: true`, `secure: true`, `sameSite: SameSiteLax`, `path: "/"`).
defaultSecureCookieOptions :: CookieOptions
defaultSecureCookieOptions =
  { httpOnly: true
  , secure: true
  , sameSite: SameSiteLax
  , path: "/"
  , domain: Nothing
  , maxAge: Nothing
  , expires: Nothing
  , partitioned: false
  }

-- | Cookie defaults for non-HTTPS local development (`secure: false`). Use `defaultSecureCookieOptions` in production.
devCookieOptions :: CookieOptions
devCookieOptions = defaultSecureCookieOptions { secure = false }

type RawCookieOptions =
  { httpOnly :: Boolean
  , secure :: Boolean
  , sameSite :: String
  , path :: String
  , domain :: Nullable String
  , maxAge :: Nullable Int
  , expires :: Nullable JSDate
  , partitioned :: Boolean
  }

encodeCookieOptions :: CookieOptions -> RawCookieOptions
encodeCookieOptions opts =
  let
    sameSiteStr = case opts.sameSite of
      SameSiteStrict -> "strict"
      SameSiteLax -> "lax"
      SameSiteNoneSecure -> "none"
    effectiveSecure = opts.secure || opts.partitioned || opts.sameSite == SameSiteNoneSecure
  in
    { httpOnly: opts.httpOnly
    , secure: effectiveSecure
    , sameSite: sameSiteStr
    , path: opts.path
    , domain: toNullable opts.domain
    , maxAge: toNullable opts.maxAge
    , expires: toNullable opts.expires
    , partitioned: opts.partitioned
    }

apiRequestSignal :: ApiRequest -> AbortSignal
apiRequestSignal = apiRequestSignal_

-- | Read a query string parameter from the request URL (e.g. `?code=abc`).
apiRequestSearchParam :: String -> ApiRequest -> Maybe String
apiRequestSearchParam name req = toMaybe (runFn2 apiRequestSearchParam_ name req)

-- | Read all values of a repeated query string parameter from the request URL (e.g. `?tag=a&tag=b`).
apiRequestSearchParams :: String -> ApiRequest -> Array String
apiRequestSearchParams name req = runFn2 apiRequestSearchParams_ name req

-- | Access the request's streaming body (`Request.body`), if present.
apiRequestBodyStream :: ApiRequest -> Maybe ByteStream
apiRequestBodyStream req = toMaybe (apiRequestBodyStream_ req)

-- | Response payload: UTF-8 text, raw binary bytes, a Web `ReadableStream`, or empty.
data ApiResponseBody
  = TextBody String
  | BytesBody Uint8Array
  | StreamBody ByteStream
  | EmptyBody

type ApiResponse =
  { status :: HttpStatus
  , headers :: Array (Tuple String String)
  , body :: ApiResponseBody
  }

foreign import data WebResponse :: Type

webResponseStatus :: WebResponse -> Int
webResponseStatus = webResponseStatus_

webResponseOk :: WebResponse -> Boolean
webResponseOk = webResponseOk_

webResponseHeader :: String -> WebResponse -> Maybe String
webResponseHeader name res = toMaybe (runFn2 webResponseHeader_ name res)

webResponseHeaders :: WebResponse -> Object String
webResponseHeaders = webResponseHeaders_

-- | Read all `Set-Cookie` header values from a `WebResponse` without Fetch's comma-joining.
webResponseSetCookies :: WebResponse -> Array String
webResponseSetCookies = webResponseSetCookies_

readWebResponseText :: WebResponse -> Aff String
readWebResponseText res = toAffE (runEffectFn1 readWebResponseText_ res)

readWebResponseBytes :: WebResponse -> Aff Uint8Array
readWebResponseBytes res = toAffE (runEffectFn1 readWebResponseBytes_ res)

webResponseBodyStream :: WebResponse -> Maybe ByteStream
webResponseBodyStream res = toMaybe (webResponseBodyStream_ res)

-- | TanStack `RawStream` for streaming binary or UTF-8 chunks across SSR loaders and server functions.
foreign import data RawStream :: Type

-- | Wrap a `ByteStream` as a binary `RawStream`.
foreign import rawStream :: ByteStream -> RawStream

-- | Wrap a `ByteStream` as a UTF-8 text-hinted `RawStream`.
foreign import rawTextStream :: ByteStream -> RawStream

-- | Access the underlying `ByteStream` of a `RawStream`.
foreign import unwrapRawStream :: RawStream -> ByteStream

instance Wire RawStream where
  wire = unchanged \_ -> Left "A RawStream can't be input"

-- | Create a standard, tag-free JSON HTTP response for external REST consumers.
-- | Unlike `Wire`, `PlainJson` serializes `Nothing` as `null` and `Just x` as `x`.
jsonResponse :: forall a. PlainJson a => HttpStatus -> a -> ApiResponse
jsonResponse status value =
  { status
  , headers: [ Tuple "content-type" "application/json; charset=utf-8" ]
  , body: TextBody (jsonStringify_ (toPlainJson value))
  }

-- | Create a JSON HTTP response from an already-encoded `Foreign` payload.
jsonRawResponse :: HttpStatus -> Foreign -> ApiResponse
jsonRawResponse status value =
  { status
  , headers: [ Tuple "content-type" "application/json; charset=utf-8" ]
  , body: TextBody (jsonStringify_ value)
  }

-- | Create a plain-text HTTP response.
textResponse :: HttpStatus -> String -> ApiResponse
textResponse status body =
  { status
  , headers: [ Tuple "content-type" "text/plain; charset=utf-8" ]
  , body: TextBody body
  }

-- | Create an HTML HTTP response from `TrustedHtml`.
htmlResponse :: HttpStatus -> TrustedHtml -> ApiResponse
htmlResponse status html =
  { status
  , headers: [ Tuple "content-type" "text/html; charset=utf-8" ]
  , body: TextBody (unsafeCoerce html)
  }

-- | Create a binary HTTP response (e.g. PNG, PDF, ZIP) with an explicit `Content-Type`.
bytesResponse :: HttpStatus -> String -> Uint8Array -> ApiResponse
bytesResponse status contentType bytes =
  { status
  , headers: [ Tuple "content-type" contentType ]
  , body: BytesBody bytes
  }

-- | Create a streaming HTTP response backed by a `ByteStream` (`ReadableStream<Uint8Array>`).
streamResponse :: HttpStatus -> String -> ByteStream -> ApiResponse
streamResponse status contentType stream =
  { status
  , headers: [ Tuple "content-type" contentType ]
  , body: StreamBody stream
  }

-- | Create a Server-Sent Events (`text/event-stream`) streaming HTTP response.
sseResponse :: ByteStream -> ApiResponse
sseResponse stream =
  { status: StatusOK
  , headers:
      [ Tuple "content-type" "text/event-stream; charset=utf-8"
      , Tuple "cache-control" "no-cache, no-transform"
      ]
  , body: StreamBody stream
  }

-- | Create an HTTP redirect response (`Location` header and empty body).
redirectResponse :: HttpStatus -> String -> ApiResponse
redirectResponse status location =
  { status
  , headers: [ Tuple "location" location ]
  , body: EmptyBody
  }

-- | Create an empty-body HTTP response (e.g. `StatusNoContent` 204, `HEAD`, `OPTIONS`).
emptyResponse :: HttpStatus -> ApiResponse
emptyResponse status =
  { status
  , headers: []
  , body: EmptyBody
  }

-- | Set or replace a header on an `ApiResponse` (case-insensitive replacement).
withResponseHeader :: String -> String -> ApiResponse -> ApiResponse
withResponseHeader name value res =
  let
    lower = String.toLower name
    filtered = Array.filter (\(Tuple k _) -> String.toLower k /= lower) res.headers
  in
    res { headers = Array.snoc filtered (Tuple name value) }

-- | Append a header to an `ApiResponse` without replacing existing headers of the same name
-- | (e.g. multiple `Set-Cookie` or `Link` headers).
appendApiResponseHeader :: String -> String -> ApiResponse -> ApiResponse
appendApiResponseHeader name value res =
  res { headers = Array.snoc res.headers (Tuple name value) }

-- | Append a `Set-Cookie` header to an `ApiResponse` using `defaultSecureCookieOptions`.
withCookie :: String -> String -> ApiResponse -> ApiResponse
withCookie name value = withCookieOptions name value defaultSecureCookieOptions

-- | Append a `Set-Cookie` header to an `ApiResponse` with explicit `CookieOptions`.
-- | Preserves existing `Set-Cookie` headers so multiple cookies can be set on one response.
-- | Throws on invalid cookie name/domain/path or `__Host-`/`__Secure-` constraint violations;
-- | use `tryWithCookieOptions` when cookie inputs are dynamic.
withCookieOptions :: String -> String -> CookieOptions -> ApiResponse -> ApiResponse
withCookieOptions name value opts =
  appendApiResponseHeader "set-cookie" (runFn3 serializeSetCookie_ name value (encodeCookieOptions opts))

-- | Total version of `withCookie` returning `Left` instead of throwing on invalid cookie inputs.
tryWithCookie :: String -> String -> ApiResponse -> Either String ApiResponse
tryWithCookie name value = tryWithCookieOptions name value defaultSecureCookieOptions

-- | Total version of `withCookieOptions` returning `Left` on invalid cookie name/domain/path,
-- | invalid `JSDate` expiry, or `__Host-`/`__Secure-` constraint violations.
tryWithCookieOptions :: String -> String -> CookieOptions -> ApiResponse -> Either String ApiResponse
tryWithCookieOptions name value opts res =
  map (\header -> appendApiResponseHeader "set-cookie" header res)
    (runFn5 trySerializeSetCookie_ Left Right name value (encodeCookieOptions opts))

-- | Append a `Set-Cookie` clearing header (`Max-Age=0`) using `defaultSecureCookieOptions`.
clearCookie :: String -> ApiResponse -> ApiResponse
clearCookie name = clearCookieWithOptions name defaultSecureCookieOptions

-- | Append a `Set-Cookie` clearing header (`Max-Age=0`, omitting `Expires`) with explicit `CookieOptions`.
clearCookieWithOptions :: String -> CookieOptions -> ApiResponse -> ApiResponse
clearCookieWithOptions name opts =
  withCookieOptions name "" (opts { maxAge = Just 0, expires = Nothing })

toWebResponse :: ApiResponse -> WebResponse
toWebResponse res = toWebResponse_
  { status: statusCode res.status
  , headers: map (\(Tuple k v) -> { name: k, value: v }) res.headers
  , body: case res.body of
      TextBody text -> unsafeCoerce text
      BytesBody bytes -> unsafeCoerce bytes
      StreamBody stream -> unsafeCoerce stream
      EmptyBody -> nullBody_
  }

foreign import nullBody_ :: Foreign
foreign import toWebResponse_ :: { status :: Int, headers :: Array { name :: String, value :: String }, body :: Foreign } -> WebResponse
foreign import jsonStringify_ :: forall a. a -> String
foreign import apiRequestMethod_ :: ApiRequest -> String
foreign import apiRequestUrl_ :: ApiRequest -> String
foreign import apiRequestHeader_ :: Fn2 String ApiRequest (Nullable String)
foreign import apiRequestHeaders_ :: ApiRequest -> Object String
foreign import parseCookieHeader_ :: String -> Object String
foreign import lookupCookieHeader_ :: Fn2 String String (Nullable String)
foreign import isSecureApiRequest_ :: Fn2 { xForwardedProto :: Boolean } ApiRequest Boolean
foreign import serializeSetCookie_ :: Fn3 String String RawCookieOptions String
foreign import trySerializeSetCookie_
  :: Fn5
       (String -> Either String String)
       (String -> Either String String)
       String
       String
       RawCookieOptions
       (Either String String)
foreign import apiRequestSignal_ :: ApiRequest -> AbortSignal
foreign import apiRequestSearchParam_ :: Fn2 String ApiRequest (Nullable String)
foreign import apiRequestSearchParams_ :: Fn2 String ApiRequest (Array String)
foreign import apiRequestBodyStream_ :: ApiRequest -> Nullable ByteStream
foreign import webResponseStatus_ :: WebResponse -> Int
foreign import webResponseOk_ :: WebResponse -> Boolean
foreign import webResponseHeader_ :: Fn2 String WebResponse (Nullable String)
foreign import webResponseHeaders_ :: WebResponse -> Object String
foreign import webResponseSetCookies_ :: WebResponse -> Array String
foreign import readWebResponseText_ :: EffectFn1 WebResponse (Promise String)
foreign import readWebResponseBytes_ :: EffectFn1 WebResponse (Promise Uint8Array)
foreign import webResponseBodyStream_ :: WebResponse -> Nullable ByteStream
