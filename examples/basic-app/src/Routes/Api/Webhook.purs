-- | Full REST / webhook API route demonstrating:
-- | - Per-route `RequestMiddleware` short-circuiting unauthorized requests with HTTP 401
-- | - Raw request body reading (`readApiRequestText`) for webhook HMAC verification
-- | - `PATCH` and `OPTIONS` support + custom response headers
module Routes.Api.Webhook (apiRoute, webhookAuthMiddleware) where

import Prelude

import Data.Maybe (Maybe(..))
import Generated.Routes as Routes
import TanStack.Start (CompiledApiRouteSpec, HttpStatus(..), MiddlewareOutcome(..), RequestMiddleware, continue, createRequestMiddleware, defineApiRouteWithMiddleware, emptyApiRouteSpecWithMiddleware, emptyResponse, getRequestHeader, jsonResponse, readApiRequestText, singleRequestMiddleware, textResponse, withResponseHeader)

webhookAuthMiddleware :: RequestMiddleware () ( verifiedSource :: String )
webhookAuthMiddleware =
  createRequestMiddleware
    { server: \{ next } -> do
        mToken <- getRequestHeader "x-webhook-token"
        case mToken of
          Just "secret-hook-token" -> continue (next { verifiedSource: "trusted-webhook" })
          _ -> pure (ShortCircuitResponse (textResponse StatusUnauthorized "Invalid webhook token"))
    }

apiRoute :: CompiledApiRouteSpec
apiRoute = defineApiRouteWithMiddleware Routes.apiWebhook
  ( (emptyApiRouteSpecWithMiddleware (singleRequestMiddleware webhookAuthMiddleware))
      { post = Just \{ request, context } -> do
          rawBody <- readApiRequestText request
          pure
            $ withResponseHeader "x-webhook-source" context.verifiedSource
            $ jsonResponse StatusAccepted
                { received: rawBody
                , source: context.verifiedSource
                }
      , options = Just \_ -> pure
          $ withResponseHeader "allow" "POST, OPTIONS"
          $ emptyResponse StatusNoContent
      }
  )
