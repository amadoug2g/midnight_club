# The Midnight Club

A private movie night app for exactly two people. It installs on your phone like any other app.

**To set it up, follow [docs/SETUP.md](docs/SETUP.md).** No terminal needed.

## Features

- **Secret Match:** you each pick up to 3 films. Nothing shows until you have both locked in.
- **One phone mode:** pass it around if only one phone is handy.
- **Shelf:** your shared film list, with posters and search.
- **Usher:** ideas for tonight based on both moods, and a tie breaker.
- **After the credits:** talk prompts and a short quiz once you have both seen a film.
- **Diary:** what you watched, ratings, badges and a taste portrait.
- **Notion import:** bring in your old movie tracker from a CSV file.

## How the secret is protected

The database keeps your picks secret, not just the screen.

- The app has no permission to write to the picks table. Picks go in through a database function, and they are final.
- You can read your partner's picks for a round only after yours are locked in.
- Picks are not sent over live updates. Your phone only hears that someone has locked in.
- The database draws the winner.

One honest limit: whoever owns the Supabase dashboard is an admin. They could technically look. In one phone mode, the picks stay in that phone's memory and rely on you not peeking.

## Stack

- Vite, React and TypeScript, as a static site on Vercel
- Supabase for login, database and live updates
- Three Supabase Edge Functions: `club-reco`, which suggests films that suit both people using TMDB and Supabase's built-in `gte-small` model (free, no extra key), `club-ai`, which calls the Claude API and TMDB, and `club-join`, which seats the two members from a private invite link. AI features are hidden unless `VITE_CLUB_AI=on`

## Local development

You need Node.js and Docker.

```sh
npm install
npx supabase start
cp .env.example .env.local   # then paste in the local URL and key printed by "supabase start"
npm run dev
```

Tests:

```sh
npm run test:rules   # the secrecy and permission rules
npm run test:e2e     # the app from end to end
```

## Project map

| Path | What is in it |
| --- | --- |
| `src/` | The app. `lib.ts` holds data loading and import. |
| `public/` | Icons |
| `supabase/migrations/` | The whole database: tables, rules and starter films |
| `supabase/functions/club-ai/` | The only code that talks to Claude and TMDB |
| `supabase/functions/club-reco/` | Suggestions, the "Seen it?" quiz and poster matching |
| `supabase/functions/club-join/` | Seats the two members, then closes the door |
| `tests/` | Rule tests and end to end tests |
| `docs/SETUP.md` | Step by step deployment |

## Credits

This product uses the TMDB API but is not endorsed or certified by TMDB. Posters come from TMDB. Music previews are streamed from Apple Music/iTunes.
