import { useCallback, useEffect, useState } from 'react'
import { ApiError, getJSON } from './api'

export type ApiState<T> =
  | { status: 'loading'; data?: undefined; error?: undefined }
  | { status: 'ok'; data: T; error?: undefined }
  | { status: 'error'; data?: undefined; error: ApiError }

/**
 * Fetches path whenever it changes; a newer request aborts the older one. `previous` is the last
 * successful result for any path, so a page can keep showing it (and keep keyboard focus inside
 * it) while the next result loads.
 */
export function useApi<T>(path: string | null): ApiState<T> & { retry: () => void; previous?: T } {
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  // Results are tagged with the request they answer; anything else reads as loading. This avoids
  // resetting state inside the effect and never shows one path's data under another path.
  const key = `${path}#${attempt}`
  const [result, setResult] = useState<{ key: string; state: ApiState<T> } | null>(null)
  const [previous, setPrevious] = useState<T | undefined>(undefined)

  useEffect(() => {
    if (path === null) return
    const ctrl = new AbortController()
    getJSON<T>(path, ctrl.signal).then(
      (data) => {
        setResult({ key, state: { status: 'ok', data } })
        setPrevious(data)
      },
      (err: unknown) => {
        if (ctrl.signal.aborted) return
        const error = err instanceof ApiError ? err : new ApiError(0, 'unknown', 'Something went wrong.')
        setResult({ key, state: { status: 'error', error } })
      },
    )
    return () => ctrl.abort()
  }, [path, key])

  const state: ApiState<T> = result?.key === key ? result.state : { status: 'loading' }
  return { ...state, retry, previous }
}

export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} | Keyforge Market` : 'Keyforge Market'
  }, [title])
}
