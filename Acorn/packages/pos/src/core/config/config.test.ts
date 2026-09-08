import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_CLIENT_CONFIG, getClientConfig, hasSecondaryCurrency, setClientConfig } from './index'

describe('client config', () => {
  afterEach(() => setClientConfig(DEFAULT_CLIENT_CONFIG))

  it('answers the documented default when no provider has set one', () => {
    expect(getClientConfig().brand.idbName).toBe('acorn-pos')
    expect(getClientConfig().timeZone).toBe('Asia/Beirut')
  })

  it('round-trips what the provider sets', () => {
    setClientConfig({ ...DEFAULT_CLIENT_CONFIG, brand: { name: 'X', idbName: 'x-pos' }, currencies: { primary: 'usd' } })
    expect(getClientConfig().brand.idbName).toBe('x-pos')
    expect(hasSecondaryCurrency(getClientConfig())).toBe(false)
  })

  it('reports the second currency when configured', () => {
    expect(hasSecondaryCurrency(DEFAULT_CLIENT_CONFIG)).toBe(true)
  })
})
