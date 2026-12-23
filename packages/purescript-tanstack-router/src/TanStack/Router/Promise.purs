-- | Lightweight `Aff <-> Promise` bridge without `Foreign` / `ExceptT` overhead.
-- | Keeps `Control.Promise.Promise` as the type so all public signatures remain compatible.
module TanStack.Router.Promise
  ( fromAff
  , toAff
  , toAff'
  , toAffE
  ) where

import Prelude

import Control.Promise (Promise)
import Data.Either (Either(..))
import Effect (Effect)
import Effect.Aff (Aff, makeAff, nonCanceler, runAff)
import Effect.Class (liftEffect)
import Effect.Exception (Error)
import Foreign (Foreign)

fromAff :: forall a. Aff a -> Effect (Promise a)
fromAff aff = promise_ \succ err ->
  void $ runAff
    ( case _ of
        Left e -> err e
        Right a -> succ a
    )
    aff

toAff' :: forall a. (Foreign -> Error) -> Promise a -> Aff a
toAff' coerceErr p = makeAff \cb -> do
  then_ p (\err -> cb (Left (coerceErr err))) (\val -> cb (Right val))
  pure nonCanceler

toAff :: forall a. Promise a -> Aff a
toAff = toAff' coerceError_

toAffE :: forall a. Effect (Promise a) -> Aff a
toAffE f = liftEffect f >>= toAff

foreign import promise_
  :: forall a b
   . ((a -> Effect Unit) -> (b -> Effect Unit) -> Effect Unit)
  -> Effect (Promise a)

foreign import then_
  :: forall a b
   . Promise a
  -> (b -> Effect Unit)
  -> (a -> Effect Unit)
  -> Effect Unit

foreign import coerceError_ :: Foreign -> Error
