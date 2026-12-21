module Router (routerOptions) where

import TanStack.Router (CompiledRouterOptions, NotFoundMode(..), PreloadStrategy(..), defaultRouterOptions, defineRouterOptions)

routerOptions :: CompiledRouterOptions
routerOptions = defineRouterOptions
  ( defaultRouterOptions
      { defaultPreload = PreloadIntent
      , scrollRestoration = true
      , notFoundMode = NotFoundFuzzy
      }
  )
