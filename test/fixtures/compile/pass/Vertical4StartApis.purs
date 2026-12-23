module Vertical4StartApis where

import Prelude

import Data.Either (Either)
import Data.Maybe (Maybe(..))
import Effect.Aff (Aff)
import Foreign.Object (Object)
import Foreign.Object as Object
import React.Basic.Hooks (Hook)
import TanStack.Router (CompiledRouteSpec, CompiledRouterOptions, defaultRouterOptions, defineRouterOptionsPerRequest)
import TanStack.Start (ApiRequest, FunctionMiddleware, GET(..), HandlerType(..), RawServerFn, RequestMiddleware, ServerFn, ServerFnError, StartContext, UseServerFn, WebResponse, appendNextResultHeader, callServerFnWith, composeMiddleware, continue, createFunctionMiddleware, createRequestMiddleware, createServerFn, defaultStartOptions, defineStart, defineStartWith, devCookieOptions, getGlobalRequestContext, getRequestHost, getRequestIP, getRequestProtocol, getResponseHeader, getResponseStatus, globalFunctionMiddleware, liftRequestMiddleware, nextResultHeader, nextResultStatus, readApiRequestJsonAs, removeResponseHeader, serverFnUrl, setNextResultHeader, singleRequestMiddleware, useRawServerFn, useRawServerFnWith, withServerMiddleware)
reqMw :: RequestMiddleware () ( reqId :: String )
reqMw = createRequestMiddleware
  { server: \{ pathname, handlerType, next } -> do
      let _ = pathname <> case handlerType of
            ServerFnHandler -> "fn"
            RouterHandler -> "router"
      res <- next { reqId: "r-1" }
      let _ = nextResultStatus res
      _ <- nextResultHeader "x-test" res
      setNextResultHeader "x-after" "1" res
      appendNextResultHeader "vary" "Accept" res
      continue (pure res)
  }
started :: { options :: _, context :: StartContext ( reqId :: String ) ( reqId :: String ) }
started = defineStart (defaultStartOptions { requestMiddleware = singleRequestMiddleware reqMw })
fnMw :: FunctionMiddleware ( reqId :: String ) ( m :: String )
fnMw = createFunctionMiddleware { server: \{ method, context, next } -> continue (next { m: method <> context.reqId }) }
startedWith :: { options :: _, context :: StartContext ( reqId :: String ) ( reqId :: String, m :: String ) }
startedWith = defineStartWith
  (defaultStartOptions { requestMiddleware = singleRequestMiddleware reqMw })
  (\reqOnly -> composeMiddleware (globalFunctionMiddleware reqOnly) fnMw)
fnWithGlobal :: ServerFn GET Unit String
fnWithGlobal = createServerFn GET
  { middleware: composeMiddleware (globalFunctionMiddleware started.context) fnMw
  , handler: \{ context } -> do
      g <- getGlobalRequestContext started.context
      _ <- getRequestIP { xForwardedFor: false }
      _ <- getRequestHost { xForwardedHost: false }
      _ <- getRequestProtocol { xForwardedProto: false }
      _ <- getResponseHeader "x-test"
      _ <- getResponseStatus
      removeResponseHeader "x-unused"
      pure (context.m <> g.reqId)
  }
fnWithGlobalChained :: ServerFn GET Unit String
fnWithGlobalChained = createServerFn GET
  { middleware: globalFunctionMiddleware startedWith.context
  , handler: \{ context } -> pure (context.reqId <> context.m)
  }
perRequestRouter :: CompiledRouterOptions
perRequestRouter = defineRouterOptionsPerRequest (pure (defaultRouterOptions { ssrNonce = Just (pure "req-nonce") }))
callWithHeaders :: Aff (Either ServerFnError String)
callWithHeaders = callServerFnWith { headers: Object.singleton "x-custom" "1" } fnWithGlobal unit
fnEndpoint :: String
fnEndpoint = serverFnUrl fnWithGlobal
lifted = liftRequestMiddleware reqMw
routeWithMw :: CompiledRouteSpec -> CompiledRouteSpec
routeWithMw = withServerMiddleware (singleRequestMiddleware reqMw)
jsonBody :: ApiRequest -> _
jsonBody = readApiRequestJsonAs :: ApiRequest -> _ (Either String { ok :: Boolean })
devCookies = devCookieOptions
rawHook :: RawServerFn GET Unit -> Hook UseServerFn (Unit -> Aff (Either ServerFnError WebResponse))
rawHook = useRawServerFn
rawHookWith :: RawServerFn GET Unit -> Hook UseServerFn ({ headers :: Object String } -> Unit -> Aff (Either ServerFnError WebResponse))
rawHookWith = useRawServerFnWith
