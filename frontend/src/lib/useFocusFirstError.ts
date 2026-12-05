import { useCallback, useEffect, useState, type RefObject } from 'react'

/**
 * After a failed submit, moves focus to the first invalid field or the form's error message.
 * Focus happens in an effect, after React has rendered the message, not on a timer that can
 * run before it exists.
 */
export function useFocusFirstError(form: RefObject<HTMLFormElement | null>) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (tick === 0) return
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"], .form-error')?.focus()
  }, [tick, form])
  return useCallback(() => setTick((t) => t + 1), [])
}
