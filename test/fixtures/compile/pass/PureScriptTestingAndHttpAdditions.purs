module PureScriptTestingAndHttpAdditions where

import Prelude

import Data.Either (Either)
import Effect.Aff (Aff)
import Foreign.Object as Object
import Generated.Routes as Routes
import TanStack.Router (RedirectTarget, redirectWith)
import TanStack.Start (ApiRequest, ApiResponse, HttpStatus(..), WebResponse, apiRequestSearchParams, defaultSecureCookieOptions, emptyResponse, tryWithCookie, tryWithCookieOptions)
import TanStack.Start.Testing (defaultTestRequest, mkTestRequest, runTestApiHandler, runTestPublicServerM, runTestServerMWithRequest, withTestServerEnv)
redirUpdate :: RedirectTarget
redirUpdate = redirectWith Routes.layoutPrivateHome {} { updateSearch: identity, statusCode: 302 }
cookieSafe :: ApiResponse -> Either String ApiResponse
cookieSafe r = tryWithCookie "sid" "abc" r >>= tryWithCookieOptions "other" "1" defaultSecureCookieOptions
multiQuery :: ApiRequest -> Array String
multiQuery = apiRequestSearchParams "tag"
testAction :: Aff WebResponse
testAction = withTestServerEnv Object.empty do
  let req = mkTestRequest defaultTestRequest
  _ <- runTestPublicServerM (pure unit)
  _ <- runTestServerMWithRequest req (pure unit)
  runTestApiHandler (\_ -> pure (emptyResponse StatusNoContent)) { params: {}, request: req, context: {} }
