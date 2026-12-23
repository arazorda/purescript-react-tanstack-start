module Hoisted where

import Prelude

import Data.Tuple (Tuple(..))
import TanStack.Start (GET(..), ServerFn, createPublicGetFn, createServerFn)
a :: ServerFn GET Unit String
a = createServerFn GET { handler: \_ -> pure "a" }
b :: ServerFn GET Unit String
b = createServerFn GET { handler: \_ -> pure "b" }
c :: ServerFn GET Unit Int
c = createServerFn GET { handler: \_ -> pure 1 }
d :: ServerFn GET Unit Int
d = createServerFn GET { handler: \_ -> pure 2 }
p1 :: ServerFn GET Unit String
p1 = createPublicGetFn { cacheHeaders: \_ -> [ Tuple "Cache-Control" "public, s-maxage=60" ], handler: \_ -> pure "p1" }
p2 :: ServerFn GET Unit String
p2 = createPublicGetFn { cacheHeaders: \_ -> [ Tuple "Cache-Control" "public, s-maxage=60" ], handler: \_ -> pure "p2" }
