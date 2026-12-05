import { storeSearch } from './storeQuery'

export type ShortcutIcon = 'all' | 'pc' | 'gamepad' | 'console' | 'tag' | 'flame' | 'spark' | 'globe' | 'pin' | 'coin'
export type Shortcut = { label: string; to: string; icon: ShortcutIcon }

// Every category link is a real store route or filter the API supports: platforms and regions
// from /api/catalog/filters, sorts from its list, and a price ceiling. No dead links.
export const SHORTCUTS: Shortcut[] = [
  { label: 'All games', to: '/store', icon: 'all' },
  { label: 'Steam', to: `/store${storeSearch({ platforms: ['steam'] })}`, icon: 'pc' },
  { label: 'Xbox', to: `/store${storeSearch({ platforms: ['xbox'] })}`, icon: 'gamepad' },
  { label: 'PlayStation', to: `/store${storeSearch({ platforms: ['playstation'] })}`, icon: 'console' },
  { label: 'Top deals', to: `/store${storeSearch({ sort: 'discount' })}`, icon: 'tag' },
  { label: 'Best sellers', to: `/store${storeSearch({ sort: 'popular' })}`, icon: 'flame' },
  { label: 'New releases', to: `/store${storeSearch({ sort: 'newest' })}`, icon: 'spark' },
  { label: 'Global keys', to: `/store${storeSearch({ regions: ['global'] })}`, icon: 'globe' },
  { label: 'Europe keys', to: `/store${storeSearch({ regions: ['europe'] })}`, icon: 'pin' },
  { label: 'Under €15', to: `/store${storeSearch({ priceTo: 1500 })}`, icon: 'coin' },
]
