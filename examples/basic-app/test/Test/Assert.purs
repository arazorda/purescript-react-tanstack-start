module Test.Assert (check, equal, rejects) where

import Prelude

import Data.Either (Either(..))
import Data.String (Pattern(..), contains)
import Effect.Aff (Aff, attempt, throwError)
import Effect.Exception (error, message)

check :: String -> Boolean -> Aff Unit
check label ok = unless ok $ throwError (error label)

equal :: forall a. Eq a => Show a => String -> a -> a -> Aff Unit
equal label expected actual = unless (actual == expected) $
  throwError (error (label <> " expected " <> show expected <> ", received " <> show actual))

rejects :: forall a. String -> Aff a -> Aff Unit
rejects text action = attempt action >>= case _ of
  Left e -> check ("Unexpected error " <> message e) (contains (Pattern text) (message e))
  Right _ -> throwError (error ("Expected rejection " <> text))
