import { describe, expect, it } from 'vitest'
import { MAX_SAVED, parseSaved, toggleSaved } from './saved'

describe('saved games', () => {
  it('adds a slug to the front, and removes it when toggled again', () => {
    expect(toggleSaved(['hades-steam-global'], 'celeste-steam-global')).toEqual(['celeste-steam-global', 'hades-steam-global'])
    expect(toggleSaved(['celeste-steam-global', 'hades-steam-global'], 'celeste-steam-global')).toEqual(['hades-steam-global'])
  })

  it('keeps at most MAX_SAVED, dropping the oldest', () => {
    const many = Array.from({ length: MAX_SAVED }, (_, i) => `game-${i}`)
    const next = toggleSaved(many, 'new-game')
    expect(next).toHaveLength(MAX_SAVED)
    expect(next[0]).toBe('new-game')
    expect(next).not.toContain(`game-${MAX_SAVED - 1}`)
  })

  it('reads only well-formed, unique slugs from storage', () => {
    expect(parseSaved(null)).toEqual([])
    expect(parseSaved('not json')).toEqual([])
    expect(parseSaved('{"a":1}')).toEqual([])
    expect(parseSaved('["ok-slug", 3, "Bad Slug", "ok-slug", "../etc", "other-1"]')).toEqual(['ok-slug', 'other-1'])
  })
})
