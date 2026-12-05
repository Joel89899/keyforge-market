import { describe, expect, it } from 'vitest'
import { artworkFor, gameKey } from './artwork'

describe('artwork', () => {
  it('maps every edition of a game to the same art', () => {
    expect(gameKey('elden-ring-steam-global')).toBe('elden-ring')
    expect(gameKey('elden-ring-playstation-europe')).toBe('elden-ring')
    expect(artworkFor('elden-ring-xbox-europe')?.cover).toBe('/art/elden-ring-cover.webp')
  })

  it('has no art for an unknown game, so the generated cover is used', () => {
    expect(artworkFor('some-new-game-steam-global')).toBeNull()
  })
})
