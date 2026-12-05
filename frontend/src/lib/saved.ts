import { useSyncExternalStore } from 'react'

// Saved games are a browser-only list of product slugs (no account or API), newest first.

export const MAX_SAVED = 50
const STORAGE_KEY = 'kf-saved-v1'
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function toggleSaved(slugs: string[], slug: string): string[] {
  if (slugs.includes(slug)) return slugs.filter((s) => s !== slug)
  return [slug, ...slugs].slice(0, MAX_SAVED)
}

export function parseSaved(raw: string | null): string[] {
  let data: unknown
  try {
    data = JSON.parse(raw ?? '[]')
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  const out: string[] = []
  for (const s of data) {
    if (typeof s === 'string' && SLUG.test(s) && !out.includes(s)) out.push(s)
    if (out.length >= MAX_SAVED) break
  }
  return out
}

let cachedRaw: string | null | undefined
let cached: string[] = []
const listeners = new Set<() => void>()

function read(): string[] {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch {
    // storage blocked: nothing saved
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cached = parseSaved(raw)
  }
  return cached
}

export function writeSaved(slugs: string[]) {
  try {
    if (slugs.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(slugs))
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    cachedRaw = JSON.stringify(slugs)
    cached = slugs
  }
  listeners.forEach((l) => l())
}

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) onChange()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener('storage', onStorage)
  }
}

/** The saved list as stored right now (a click handler's render copy may be old). */
export function currentSaved(): string[] {
  return read()
}

export function useSaved(): string[] {
  return useSyncExternalStore(subscribe, read, () => [])
}
