import { configureAcornPos, getAcornPos } from '@acorn/pos/server'

/**
 * DoubleJ's configuration of Acorn POS. Imported for its side effect by every mount
 * file under app/, so the config exists before any package server code runs.
 */
configureAcornPos({
  brand: { name: 'DoubleJ' },
  paths: { home: '/pos', login: '/login' },
})

export const acornPos = getAcornPos()
