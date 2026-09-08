// vitest stand-in for the `server-only` package: the real one throws outside a React
// Server Components runtime, and the contract test imports lib/acorn-pos (which
// configures the server singleton) only to read its brand and paths.
export {}
