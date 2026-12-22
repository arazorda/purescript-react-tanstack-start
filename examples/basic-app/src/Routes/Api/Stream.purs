-- | Demonstrates streaming SSE (`createSseStream` / `sseResponse`), binary payloads
-- | (`readApiRequestBytes` / `bytesResponse`), and multi-value headers (`appendApiResponseHeader`).
module Routes.Api.Stream (apiRoute) where

import Prelude

import Data.Maybe (Maybe(..))
import Effect.Class (liftEffect)
import Generated.Routes as Routes
import TanStack.Router (createSseStream)
import TanStack.Start (CompiledApiRouteSpec, HttpStatus(..), appendApiResponseHeader, bytesResponse, defaultApiRoute, defineApiRoute, readApiRequestBytes, sseResponse)

apiRoute :: CompiledApiRouteSpec
apiRoute = defineApiRoute Routes.apiStream defaultApiRoute
  { get = Just \_ -> do
      stream <- liftEffect $ createSseStream \{ send, close } -> do
        liftEffect $ send { event: Just "greeting", id: Just "1", data: "hello" }
        liftEffect $ send { event: Nothing, id: Just "2", data: "line1\nline2" }
        liftEffect close
      pure
        $ appendApiResponseHeader "x-tag" "second"
        $ appendApiResponseHeader "x-tag" "first"
        $ sseResponse stream
  , post = Just \{ request } -> do
      bytes <- readApiRequestBytes request
      pure $ bytesResponse StatusOK "application/octet-stream" bytes
  }
