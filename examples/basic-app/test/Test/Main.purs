module Test.Main (main, tests) where

import Prelude

import Control.Promise (Promise)
import Data.Foldable (traverse_)
import Effect (Effect)
import Effect.Aff (Aff, launchAff_)
import TanStack.Router.Promise (fromAff)
import Test.Codecs as Codecs
import Test.Http as Http

cases :: Array { name :: String, action :: Aff Unit }
cases =
  [ { name: "wire codecs and JSON", action: Codecs.wire }
  , { name: "search fields", action: Codecs.search }
  , { name: "localized links", action: Codecs.locales }
  , { name: "request and response helpers", action: Http.requests }
  , { name: "scoped server environment", action: Http.environment }
  , { name: "cookies and proxy settings", action: Http.cookies }
  , { name: "API dispatch and middleware", action: Http.dispatch }
  , { name: "streams and cancellation", action: Http.streams }
  ]

tests :: Array { name :: String, run :: Effect (Promise Unit) }
tests = map (\c -> { name: c.name, run: fromAff c.action }) cases

main :: Effect Unit
main = launchAff_ $ traverse_ _.action cases
