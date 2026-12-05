import { useEffect, useState } from 'react'

type Health = { status: string; db: string }

// Stage 0 placeholder: proves the frontend can reach the Go API through the dev proxy.
// Replaced by the real app shell in Stage 5.
export default function App() {
  const [health, setHealth] = useState<Health | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json() as Promise<Health>)
      .then(setHealth)
      .catch(() => setError('API unreachable'))
  }, [])

  return (
    <main>
      <h1>Keyforge Market</h1>
      <p data-testid="api-status">
        {error ?? (health ? `API ${health.status}, database ${health.db}` : 'Checking API…')}
      </p>
    </main>
  )
}
