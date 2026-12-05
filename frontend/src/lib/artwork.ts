// Official key art, bundled in public/art (never loaded from another site). Source: each game's
// Steam library hero image, which Steam's asset rules keep free of text and logos; see the
// README's artwork note. One image per game, shared by its platform and region editions.
// A game without art keeps the generated cover.
// Each game's art and where its subject sits, as a percentage across the wide image (used to
// crop the covers and to frame the hero).
const FOCUS: Record<string, number> = {
  'baldurs-gate-3': 24,
  'black-myth-wukong': 60,
  'cyberpunk-2077': 62,
  'elden-ring': 50,
  'forza-horizon-5': 70,
  'ghost-of-tsushima-directors-cut': 42,
  'god-of-war-ragnar-k': 61,
  'grand-theft-auto-v': 66,
  'hades': 53,
  'hogwarts-legacy': 80,
  'hollow-knight': 42,
  'horizon-forbidden-west': 55,
  'it-takes-two': 45,
  'lies-of-p': 55,
  'marvels-spider-man-2': 79,
  'monster-hunter-wilds': 40,
  'palworld': 30,
  'red-dead-redemption-2': 72,
  'resident-evil-4': 33,
  'sea-of-thieves': 62,
  'sekiro-shadows-die-twice': 47,
  'stardew-valley': 13,
  'starfield': 36,
  'terraria': 50,
  'the-witcher-3-wild-hunt-complete-edition': 82,
}

export type Artwork = { cover: string; coverLarge: string; wide: string; focus: number }

/** The game a product slug belongs to: the slug without its platform and region ("hades-steam-europe" → "hades"). */
export function gameKey(slug: string): string {
  return slug.split('-').slice(0, -2).join('-')
}

export function artworkFor(slug: string): Artwork | null {
  const key = gameKey(slug)
  const focus = FOCUS[key]
  if (focus === undefined) return null
  return { cover: `/art/${key}-cover.webp`, coverLarge: `/art/${key}-cover-lg.webp`, wide: `/art/${key}-wide.webp`, focus }
}
