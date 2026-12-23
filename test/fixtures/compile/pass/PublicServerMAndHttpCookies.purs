module PublicServerMAndHttpCookies where

import Prelude

import Data.Either (Either)
import Data.Maybe (Maybe)
import Data.Tuple (Tuple(..))
import Foreign.Object (Object)
import TanStack.Start (ApiRequest, ApiResponse, GET, HttpStatus(..), PublicServerM, ServerFn, ServerM, ServerRef, WebResponse, apiRequestCookie, apiRequestCookies, clearCookie, clearCookieWithOptions, createPublicGetFn, createServerRef, defaultSecureCookieOptions, devCookieOptions, emptyResponse, getRequestSignal, getServerEnv, isSecureApiRequest, liftPublicServerM, modifyServerRef, readServerRef, requireServerEnv, throwServerNotFound, webResponseSetCookies, withCookie, withCookieOptions, writeServerRef)
ref :: ServerRef Int
ref = createServerRef 0
pubHelper :: PublicServerM (Either String String)
pubHelper = do
  _ <- getRequestSignal
  _ <- readServerRef ref
  _ <- writeServerRef 1 ref
  _ <- modifyServerRef (_ + 1) ref
  _ <- getServerEnv "A"
  requireServerEnv "B"
inServerM :: ServerM (Either String String)
inServerM = liftPublicServerM pubHelper
pubFn = createPublicGetFn
  { cacheHeaders: \_ -> [ Tuple "Cache-Control" "public, s-maxage=60" ]
  , notFoundCacheHeaders: [ Tuple "Cache-Control" "public, s-maxage=10" ]
  , handler: \_ -> throwServerNotFound :: PublicServerM String
  }
pubDynFn :: ServerFn GET Unit { id :: String }
pubDynFn = createPublicGetFn
  { cacheHeaders: \rec ->
      [ Tuple "Cache-Control" "public, s-maxage=60"
      , Tuple "Vercel-Cache-Tag" ("product:" <> rec.id <> ",catalogue")
      ]
  , notFoundCacheHeaders:
      [ Tuple "Cache-Control" "public, s-maxage=60"
      , Tuple "Vercel-Cache-Tag" "catalogue"
      ]
  , handler: \_ -> pure { id: "rec-1" }
  }
cookieChecks :: ApiRequest -> { one :: Maybe String, all :: Object String, secure :: Boolean, res :: ApiResponse }
cookieChecks req =
  { one: apiRequestCookie "sid" req
  , all: apiRequestCookies req
  , secure: isSecureApiRequest { xForwardedProto: true } req
  , res: emptyResponse StatusNoContent
      # withCookie "a" "1"
      # withCookieOptions "b" "2" (devCookieOptions { path = "/api" })
      # clearCookie "a"
      # clearCookieWithOptions "b" (defaultSecureCookieOptions { path = "/api" })
  }
readSetCookies :: WebResponse -> Array String
readSetCookies = webResponseSetCookies
