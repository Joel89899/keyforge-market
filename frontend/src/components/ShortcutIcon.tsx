import type { ShortcutIcon as Name } from '../lib/shortcuts'

// Simple line icons drawn for Keyforge (24px grid, 2px strokes). Generic shapes only: no
// platform trademarks.
const PATHS: Record<Name, string> = {
  all: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  pc: 'M3 5h18v11H3zM9 20h6M12 16v4',
  gamepad: 'M7 8h10a4 4 0 0 1 4 4.5l-.6 3.6a2.6 2.6 0 0 1-4.6 1.2L14.5 15h-5l-1.3 2.3a2.6 2.6 0 0 1-4.6-1.2L3 12.5A4 4 0 0 1 7 8zM8 11v3M6.5 12.5h3M15.5 12h.01M17.5 14h.01',
  console: 'M8 3h8v18H8zM8 8h8M12 16h.01M5 9v8M19 9v8',
  tag: 'M3 12V4h8l10 10-8 8L3 12zM7.5 7.5h.01',
  flame: 'M12 21c-4 0-7-2.8-7-6.6 0-3.1 2-5 3.4-6.8.4 1.9 1.4 3 2.6 3.5C11 7.6 12.4 4.8 15 3c-.3 2.8.8 4.6 2.2 6.3 1.2 1.5 1.8 3 1.8 5.1C19 18.2 16 21 12 21z',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM18.5 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z',
  pin: 'M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  coin: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15 8.5a4 4 0 1 0 0 7M8 11h5M8 13.5h5',
}

export function ShortcutIcon({ name, size = 22 }: { name: Name; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
