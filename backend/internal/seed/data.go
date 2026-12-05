package seed

// Catalog seed data. Titles, developers and release dates are real; list prices are approximate
// regular retail prices in EUR used as the reference for discounts. Descriptions are written
// for this project. Sellers are fictional.

type platformRow struct{ Slug, Name string }
type regionRow struct{ Slug, Name string }

var platforms = []platformRow{
	{"steam", "Steam"},
	{"xbox", "Xbox"},
	{"playstation", "PlayStation"},
}

var regions = []regionRow{
	{"global", "Global"},
	{"europe", "Europe"},
}

type productRow struct {
	Title       string
	Platform    string // platform slug
	Region      string // region slug
	Developer   string
	Released    string // YYYY-MM-DD
	ListPrice   int    // cents
	SalesCount  int    // historic sales for "Best sellers" before real orders exist
	Description string
}

var products = []productRow{
	// Steam
	{"Elden Ring", "steam", "global", "FromSoftware", "2022-02-25", 5999, 9200,
		"An open-world action RPG set in the Lands Between. Explore freely, build your character your way and take on demanding bosses."},
	{"Cyberpunk 2077", "steam", "global", "CD PROJEKT RED", "2020-12-10", 5999, 8700,
		"A story-driven open-world RPG in Night City. Play as V, a mercenary chasing an implant that holds the key to immortality."},
	{"The Witcher 3: Wild Hunt Complete Edition", "steam", "global", "CD PROJEKT RED", "2015-05-19", 4999, 7900,
		"Geralt's search for his adopted daughter, with both expansions included: Hearts of Stone and Blood and Wine."},
	{"Red Dead Redemption 2", "steam", "global", "Rockstar Games", "2019-11-05", 5999, 8100,
		"An outlaw's story at the end of the Wild West era, told across a huge, detailed open world."},
	{"Baldur's Gate 3", "steam", "global", "Larian Studios", "2023-08-03", 5999, 9500,
		"A party-based RPG built on Dungeons & Dragons 5th edition rules, with turn-based combat and choices that reshape the story."},
	{"Hogwarts Legacy", "steam", "global", "Avalanche Software", "2023-02-10", 5999, 6400,
		"An open-world action RPG set in the 1800s wizarding world. Attend classes, learn spells and explore the castle and its surroundings."},
	{"Stardew Valley", "steam", "global", "ConcernedApe", "2016-02-26", 1399, 9900,
		"Inherit your grandfather's old farm, grow crops, raise animals and become part of a small valley community."},
	{"Hades", "steam", "global", "Supergiant Games", "2020-09-17", 2499, 5600,
		"A rogue-like dungeon crawler where the son of Hades fights his way out of the underworld, one escape attempt at a time."},
	{"Hollow Knight", "steam", "global", "Team Cherry", "2017-02-24", 1499, 6100,
		"A hand-drawn action adventure through a vast ruined kingdom of insects and heroes."},
	{"Terraria", "steam", "global", "Re-Logic", "2011-05-16", 999, 8800,
		"Dig, fight, explore and build in a 2D sandbox world that is different every time you start."},
	{"Sekiro: Shadows Die Twice", "steam", "global", "FromSoftware", "2019-03-22", 5999, 4700,
		"A one-armed shinobi sets out to rescue his lord in a reimagined late 1500s Sengoku Japan. Precise sword combat with no room for error."},
	{"Black Myth: Wukong", "steam", "global", "Game Science", "2024-08-20", 5999, 7300,
		"An action RPG rooted in Chinese mythology and Journey to the West, following the Destined One."},
	{"Lies of P", "steam", "global", "Round8 Studio", "2023-09-19", 5999, 3900,
		"A souls-like action game that retells the story of Pinocchio in a dark Belle Epoque city."},
	{"Resident Evil 4", "steam", "global", "Capcom", "2023-03-24", 3999, 5200,
		"A full remake of the survival horror classic. Leon S. Kennedy searches for the president's kidnapped daughter in rural Europe."},
	{"Monster Hunter Wilds", "steam", "global", "Capcom", "2025-02-28", 6999, 6800,
		"Hunt huge monsters across shifting open environments, alone or with up to three other hunters."},
	{"Palworld", "steam", "global", "Pocketpair", "2024-01-19", 2899, 7600,
		"A survival crafting game where you catch creatures called Pals and put them to work, fight and build together."},
	{"God of War Ragnarök", "steam", "global", "Santa Monica Studio", "2024-09-19", 5999, 4400,
		"Kratos and Atreus journey through the Nine Realms as Fimbulwinter brings Ragnarök closer."},
	{"Ghost of Tsushima Director's Cut", "steam", "global", "Sucker Punch Productions", "2024-05-16", 5999, 4100,
		"A samurai defends Tsushima Island from the 1274 Mongol invasion. Includes the Iki Island expansion."},
	{"Grand Theft Auto V", "steam", "europe", "Rockstar North", "2015-04-14", 2999, 9700,
		"Three criminals, one city. The story mode follows Michael, Franklin and Trevor through Los Santos; GTA Online is included."},
	{"It Takes Two", "steam", "europe", "Hazelight Studios", "2021-03-26", 3999, 5000,
		"A co-op only adventure for two players about a couple turned into dolls who must work together to get home."},

	// Xbox
	{"Forza Horizon 5", "xbox", "global", "Playground Games", "2021-11-09", 5999, 6900,
		"An open-world racing festival across Mexico with hundreds of cars, changing seasons and online events."},
	{"Starfield", "xbox", "global", "Bethesda Game Studios", "2023-09-06", 6999, 4800,
		"A space RPG where you build a character, explore planets and decide what kind of explorer you become."},
	{"Sea of Thieves", "xbox", "global", "Rare", "2018-03-20", 3999, 5300,
		"A shared-world pirate adventure. Crew a ship with friends, chase treasure and battle other players."},
	{"Elden Ring", "xbox", "europe", "FromSoftware", "2022-02-25", 5999, 3600,
		"An open-world action RPG set in the Lands Between. Explore freely, build your character your way and take on demanding bosses."},
	{"Cyberpunk 2077", "xbox", "global", "CD PROJEKT RED", "2020-12-10", 5999, 3300,
		"A story-driven open-world RPG in Night City. Play as V, a mercenary chasing an implant that holds the key to immortality."},

	// PlayStation
	{"Marvel's Spider-Man 2", "playstation", "europe", "Insomniac Games", "2023-10-20", 7999, 5900,
		"Peter Parker and Miles Morales team up in an expanded New York to face Kraven and the Venom symbiote."},
	{"Horizon Forbidden West", "playstation", "europe", "Guerrilla Games", "2022-02-18", 7999, 4500,
		"Aloy heads west into a dangerous frontier of machines and new tribes to find the source of a spreading blight."},
	{"Elden Ring", "playstation", "europe", "FromSoftware", "2022-02-25", 5999, 4200,
		"An open-world action RPG set in the Lands Between. Explore freely, build your character your way and take on demanding bosses."},
	{"Baldur's Gate 3", "playstation", "europe", "Larian Studios", "2023-09-06", 6999, 3800,
		"A party-based RPG built on Dungeons & Dragons 5th edition rules, with turn-based combat and choices that reshape the story."},
	{"Hogwarts Legacy", "playstation", "europe", "Avalanche Software", "2023-02-10", 7499, 3100,
		"An open-world action RPG set in the 1800s wizarding world. Attend classes, learn spells and explore the castle and its surroundings."},
}

type sellerRow struct {
	Slug, Name string
	Rating     float64
	Sales      int
	Verified   bool
	JoinedOn   string
}

var sellers = []sellerRow{
	{"pixelpeak-keys", "PixelPeak Keys", 4.9, 182400, true, "2019-04-02"},
	{"northgate-games", "NorthGate Games", 4.7, 96350, true, "2020-01-15"},
	{"keyharbor", "KeyHarbor", 4.5, 41200, true, "2021-06-30"},
	{"levelup-trading", "LevelUp Trading", 4.3, 18750, false, "2022-09-12"},
	{"arcade-lane", "Arcade Lane", 4.1, 6400, false, "2023-11-05"},
}

type sectionRow struct {
	ID, Kind, Title string
	Position        int
	Config          string // JSON
}

var homeSections = []sectionRow{
	{"featured", "featured", "Featured", 10, `{"product_slug": "baldurs-gate-3-steam-global"}`},
	{"best-sellers", "best_sellers", "Best sellers", 20, `{"limit": 8}`},
	{"deals", "deals", "Top deals", 30, `{"limit": 8}`},
}
