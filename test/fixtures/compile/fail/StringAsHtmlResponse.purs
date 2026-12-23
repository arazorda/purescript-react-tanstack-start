module StringAsHtmlResponse where

import Prelude

import TanStack.Start (ApiResponse, HttpStatus(..), htmlResponse)
bad :: String -> ApiResponse
bad s = htmlResponse StatusOK s
