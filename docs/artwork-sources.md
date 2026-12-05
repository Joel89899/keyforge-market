# Artwork sources

Every image in `frontend/public/art` is a game's official key art from its Steam store listing:
the "library hero" image, which Steam's asset guidelines keep free of text and logos. Each was
downloaded once on 5 December 2026 from
`https://cdn.akamai.steamstatic.com/steam/apps/<app id>/library_hero.jpg` (1920 x 620) and
converted with ImageMagick:

- `<game>-wide.webp`: the whole image at 1280 x 413 (homepage hero).
- `<game>-cover-lg.webp`: a 465 x 620 crop centred on the subject (product page).
- `<game>-cover.webp`: the same crop at 300 x 400 (cards, cart).

The artwork belongs to each game's publisher and is used here only to show the games in this
non-commercial demo. No image from Eneba (artwork, screenshots or banners) is used. An image
generator was not available for original artwork (the only connected one, Canva, was ruled out),
so official art was the agreed fallback.

| Game (file prefix) | Steam app id | Crop centre (% across) |
|---|---|---|
| `elden-ring` | [1245620](https://store.steampowered.com/app/1245620/) | 50 |
| `cyberpunk-2077` | [1091500](https://store.steampowered.com/app/1091500/) | 62 |
| `the-witcher-3-wild-hunt-complete-edition` | [292030](https://store.steampowered.com/app/292030/) | 82 |
| `red-dead-redemption-2` | [1174180](https://store.steampowered.com/app/1174180/) | 72 |
| `baldurs-gate-3` | [1086940](https://store.steampowered.com/app/1086940/) | 24 |
| `hogwarts-legacy` | [990080](https://store.steampowered.com/app/990080/) | 80 |
| `stardew-valley` | [413150](https://store.steampowered.com/app/413150/) | 13 |
| `hades` | [1145360](https://store.steampowered.com/app/1145360/) | 53 |
| `hollow-knight` | [367520](https://store.steampowered.com/app/367520/) | 42 |
| `terraria` | [105600](https://store.steampowered.com/app/105600/) | 50 |
| `sekiro-shadows-die-twice` | [814380](https://store.steampowered.com/app/814380/) | 47 |
| `black-myth-wukong` | [2358720](https://store.steampowered.com/app/2358720/) | 60 |
| `lies-of-p` | [1627720](https://store.steampowered.com/app/1627720/) | 55 |
| `resident-evil-4` | [2050650](https://store.steampowered.com/app/2050650/) | 33 |
| `monster-hunter-wilds` | [2246340](https://store.steampowered.com/app/2246340/) | 40 |
| `palworld` | [1623730](https://store.steampowered.com/app/1623730/) | 30 |
| `god-of-war-ragnar-k` | [2322010](https://store.steampowered.com/app/2322010/) | 61 |
| `ghost-of-tsushima-directors-cut` | [2215430](https://store.steampowered.com/app/2215430/) | 42 |
| `grand-theft-auto-v` | [271590](https://store.steampowered.com/app/271590/) | 66 |
| `it-takes-two` | [1426210](https://store.steampowered.com/app/1426210/) | 45 |
| `forza-horizon-5` | [1551360](https://store.steampowered.com/app/1551360/) | 70 |
| `starfield` | [1716740](https://store.steampowered.com/app/1716740/) | 36 |
| `sea-of-thieves` | [1172620](https://store.steampowered.com/app/1172620/) | 62 |
| `marvels-spider-man-2` | [2651280](https://store.steampowered.com/app/2651280/) | 79 |
| `horizon-forbidden-west` | [2420110](https://store.steampowered.com/app/2420110/) | 55 |

Grand Theft Auto V's art shows a street sign ("Vinewood") as part of the scene; no other image
contains lettering.
