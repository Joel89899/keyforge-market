import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { getJSON, type Suggestion, type Suggestions } from '../lib/api'
import { formatEUR } from '../lib/money'
import { storeSearch } from '../lib/storeQuery'

const MIN_CHARS = 2
const DEBOUNCE_MS = 150

// Header search: an ARIA 1.2 combobox with a listbox of suggestions from /api/search/suggest.
// Arrow keys move through suggestions, Enter opens the highlighted product or, with nothing
// highlighted, searches the whole store; Escape closes the list, then clears the text.
export function SearchBox() {
  const navigate = useNavigate()
  const location = useLocation()
  const id = useId()
  const listId = `${id}-list`
  const inputRef = useRef<HTMLInputElement>(null)

  const [text, setText] = useState('')
  const [items, setItems] = useState<Suggestion[]>([])
  const [fetchedFor, setFetchedFor] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)

  // Show the store's current query in the box, so it is clear what the results are for.
  // Adjusted during render when the URL changes (React's pattern for state derived from props).
  const where = location.pathname + location.search
  const [seenWhere, setSeenWhere] = useState('')
  if (where !== seenWhere) {
    setSeenWhere(where)
    if (location.pathname === '/store') setText(new URLSearchParams(location.search).get('q') ?? '')
  }

  const query = text.trim()
  useEffect(() => {
    if (query.length < MIN_CHARS) return // the list only shows results fetched for the current text
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      getJSON<Suggestions>(`/api/search/suggest?q=${encodeURIComponent(query)}`, ctrl.signal).then(
        (res) => {
          setItems(res.items)
          setFetchedFor(query)
          setActive(-1)
        },
        () => {
          if (!ctrl.signal.aborted) {
            setItems([])
            setFetchedFor('')
          }
        },
      )
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [query])

  const showList = open && query.length >= MIN_CHARS && fetchedFor === query
  const optionId = (i: number) => `${id}-opt-${i}`

  function goToProduct(s: Suggestion) {
    setOpen(false)
    inputRef.current?.blur()
    navigate(`/product/${s.slug}`)
  }

  function searchStore() {
    setOpen(false)
    inputRef.current?.blur()
    navigate(`/store${storeSearch({ q: query })}`)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return // let input methods confirm text with Enter
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        setOpen(true)
        if (items.length) setActive((a) => (a + 1) % items.length)
        break
      case 'ArrowUp':
        e.preventDefault()
        setOpen(true)
        if (items.length) setActive((a) => (a <= 0 ? items.length - 1 : a - 1))
        break
      case 'Enter':
        e.preventDefault()
        if (showList && active >= 0 && items[active]) goToProduct(items[active])
        else searchStore()
        break
      case 'Escape':
        if (showList) setOpen(false)
        else setText('')
        setActive(-1)
        break
    }
  }

  return (
    <form
      role="search"
      className="search"
      onSubmit={(e) => {
        e.preventDefault()
        searchStore()
      }}
    >
      <label htmlFor={`${id}-input`} className="visually-hidden">
        Search games
      </label>
      <input
        ref={inputRef}
        id={`${id}-input`}
        className="search-input"
        type="text"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        placeholder="Search games, for example elden ring"
        maxLength={100}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
          setActive(-1)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      <button type="submit" className="search-button">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
          <circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
          <path d="M15.5 15.5 21 21" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
        <span className="visually-hidden">Search</span>
      </button>

      <ul id={listId} role="listbox" aria-label="Suggestions" className="search-list" hidden={!showList}>
        {items.map((s, i) => (
          <li
            key={s.slug}
            id={optionId(i)}
            role="option"
            aria-selected={i === active}
            className="search-option"
            // mousedown, not click: keeps focus in the input until we navigate
            onMouseDown={(e) => {
              e.preventDefault()
              goToProduct(s)
            }}
            onMouseMove={() => setActive(i)}
          >
            <span className="search-option-title">{s.title}</span>
            <span className="search-option-meta">
              {s.platform.name}, {s.region.name}
            </span>
            <span className="search-option-price">{s.from_price_cents === null ? 'Sold out' : formatEUR(s.from_price_cents)}</span>
          </li>
        ))}
      </ul>
      {showList && items.length === 0 && (
        <p className="search-empty">No close matches. Press Enter to search the whole store.</p>
      )}
      <p className="visually-hidden" role="status">
        {showList ? (items.length ? `${items.length} suggestions, use the arrow keys to choose` : 'No suggestions') : ''}
      </p>
    </form>
  )
}
