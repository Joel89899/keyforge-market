import { createContext, useContext } from 'react'

export type AddFlow = {
  /** Opens the confirmation for a successful add. Focus returns to `trigger` on close, or, when
   *  that control is gone (the add filled the offer), to the element with `fallbackId`. */
  confirmAdded: (keysInCart: number, trigger: HTMLElement, fallbackId?: string) => void
  /** Speaks a refusal or error once, through the one shared live region. */
  announce: (text: string) => void
}

export const AddFlowContext = createContext<AddFlow | null>(null)

export function useAddFlow(): AddFlow {
  const v = useContext(AddFlowContext)
  if (!v) throw new Error('useAddFlow outside AddFlowProvider')
  return v
}
