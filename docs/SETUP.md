# Setting up The Midnight Club

Everything here happens in a web browser. You do not need a terminal. Go in order.

Websites move their buttons and rename their menus. If a label here does not match, look for the closest thing with the same meaning.

## 0. What you need

Free accounts at:

- [GitHub](https://github.com), where the code lives
- [Supabase](https://supabase.com), for login and the database (free tier)
- [Vercel](https://vercel.com), which puts the app online (free Hobby plan)

Optional keys. The app works without them. Those features just show a friendly message.

- An [Anthropic Console](https://console.anthropic.com) API key with some prepaid credit, for the AI usher
- A free [TMDB](https://www.themoviedb.org) API key, for posters and film search. Create an account, then look for **API** in your account settings.

A password manager is very helpful too.

**Do this first: make the GitHub repository private.** Open the repository (currently named `midnight_club`, unless you renamed it). Go to **Settings > General**, scroll to **Danger Zone**, and change the visibility to **Private**.

## 1. Create the Supabase project

1. In Supabase, choose **New project**.
2. Give it any name.
3. Create a strong database password and **save it in your password manager**.
4. Pick the region closest to you.
5. Create it, then wait until it is ready.

## 2. Create the database

1. In GitHub, open `supabase/migrations/20261221000000_club.sql`. Use the copy button to copy the whole file.
2. In Supabase, open **SQL Editor** and start a new query.
3. Paste everything, then press **Run**.
4. Do the same with `supabase/migrations/20261221000001_invite.sql`, then `supabase/migrations/20261221000002_reco.sql`.

You should see a success message each time. Run each file only once.

## 3. Close the door to strangers

Go to **Authentication > Sign In / Providers**. Turn **off** "Allow new users to sign up". Save.

Do not skip this.

## 4. Make your private invite link

Nobody signs up and nobody needs an email or password. One private link lets each of you choose a seat, and it stops working once both seats are taken.

Make up a long random code of letters and numbers (a password manager can generate one, 30 characters or more). In the **SQL Editor**, run this with your code in place of `YOUR_CODE`. Only a fingerprint of the code is stored.

```sql
insert into public.invite (code_hash)
values (encode(sha256(convert_to('YOUR_CODE', 'UTF8')), 'hex'));
```

Your link is your app address followed by `/#join=YOUR_CODE`. Send it only to the other person, and never put it in the code or the repository.

## 5. Add the three helper functions

`club-join` opens the door for your invite link. `club-reco` suggests films for both of you, for free. `club-ai` handles film search, and the AI features if you turn them on.

1. In Supabase, go to **Edge Functions**.
2. Choose **Deploy a new function > Via Editor**.
3. Name it exactly `club-ai`.
4. Delete the sample code. In GitHub, copy all of `supabase/functions/club-ai/index.ts` and paste it in.
5. Turn off **Verify JWT** for the function (it checks who you are by itself), then press **Deploy**.
6. Do the same for `club-join` and `club-reco`, using the `index.ts` file in each folder of `supabase/functions`.

Then open **Edge Functions > Secrets** and add the ones you want:

| Name | What it is |
| --- | --- |
| `ANTHROPIC_API_KEY` | For the AI features. They stay hidden until you also set `VITE_CLUB_AI` to `on` in Vercel and redeploy. |
| `TMDB_API_KEY` | Posters, film search and suggestions. The short key or the long token both work. |
| `CLUB_AI_DAILY_LIMIT` | Optional. AI requests per day for the whole club. Default is 40. |
| `CLUB_AI_MODEL` | Optional. Use a different Claude model. |

You will also see names starting with `SUPABASE_`. Those exist automatically. Leave them alone.

Good to know:

- The default model needs 30-day data retention to be allowed on your Anthropic account.
- It is a good idea to set a spend limit in the Anthropic Console.
- **What Claude receives:** your first names (as typed when you joined), film titles and details, ratings and moods. Not your email addresses.

## 6. Put the app online with Vercel

First, find your two values in Supabase. Look under **Project Settings > API Keys**, or press the **Connect** button at the top.

- The **Project URL**, which looks like `https://something.supabase.co`
- The **publishable** key (or the older **anon** key)

**Never use the secret key or the `service_role` key here.** It bypasses every rule in the app.

Then:

1. In Vercel, choose **Add New > Project** and import your GitHub repository. Allow Vercel to access it if asked.
2. Check that the framework is **Vite**.
3. Add two environment variables:
   - `VITE_SUPABASE_URL`: your Project URL
   - `VITE_SUPABASE_KEY`: your publishable or anon key
4. Press **Deploy**.

If you connected Supabase to this project through Vercel's Storage or Integrations page, the values may already be there as `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (or `..._PUBLISHABLE_KEY`). The app reads those too, so you can skip step 3.

Vercel publishes the `main` branch. Every later change that reaches `main` goes live by itself.

## 7. Tell Supabase your web address

Copy your Vercel address (it ends in `.vercel.app`). In Supabase, go to **Authentication > URL Configuration**, set **Site URL** to that address, and save.

Then switch on Face ID and fingerprint sign-in. In Supabase, open the **Authentication** settings and look for **Passkeys**. Turn it on and enter:

- **Relying party name:** The Midnight Club
- **Relying party ID:** your address without `https://`, for example `your-app.vercel.app`
- **Origins:** your full address, for example `https://your-app.vercel.app`

Passkeys only work on the address they were created for. Choose the address before you both join: changing it later means setting up Face ID again.

## 8. Take your seats and install

Each of you, on your own phone:

1. Open the private invite link in **Safari** (iPhone, iPad) or **Chrome** (Android).
2. Choose your seat, type your name, then turn on Face ID or fingerprint. You stay signed in after that.
3. Add the app to your home screen:
   - **iPhone or iPad:** in Safari, tap **Share > Add to Home Screen**
   - **Android:** in Chrome, open the menu and tap **Install app**

The home screen app may ask for Face ID once, the first time you open it.

## 9. The five minute secret test

Take two phones, one for each of you. Sit apart.

1. Phone A: on **Tonight**, press **Start the match**.
2. Phone A: pick up to 3 films and press **Lock in**.
3. Phone B: it should say the other person has locked in. It must **not** show their films.
4. Phone B: close the app, open it again, and look around. Their films should still be hidden.
5. Phone B: pick and lock in.
6. Both phones should now show the same winner and both sets of picks.

If all of that happens, the club is open.

## Import your Notion movie tracker (optional)

1. In Notion, open your tracker. Use the **...** menu, then **Export**, and choose **Markdown & CSV**.
2. Unzip the download if needed.
3. In the app, go to **Diary > Settings**, press **Choose CSV**, check the count, then import.

Watched films and ratings are saved for the **signed-in person only**. The other person can import their own file. The file is read by the app and never uploaded to GitHub. Do not add it to the repository yourself.

After importing, **Find posters** in Settings can fill in missing posters (needs the TMDB key).

## Troubleshooting

| What you see | What to try |
| --- | --- |
| A blank page, or login cannot reach the club | Check both variables in Vercel for typos and spaces. Then redeploy. Changes only apply to new deployments. |
| Vercel build fails or shows almost nothing | Check that the project publishes the `main` branch, and that `main` contains the `src` folder. |
| "This invite link is no longer valid" | Both seats are taken, or the link was cut off when copied. If you are already a member, open the app address and use Face ID. |
| "Your partner's seat is still empty" | They have not opened the invite link yet. |
| "The usher has not been hired yet" | Add `ANTHROPIC_API_KEY` in step 5. |
| "Film search is not set up" | Add `TMDB_API_KEY` in step 5. You can also type films in by hand. |
| "The AI key was refused" | Paste the Anthropic key again. |
| "The usher has gone home for today" | You hit the daily limit. Wait, or raise `CLUB_AI_DAILY_LIMIT`. |
| "The usher is not answering" | Check the function is named exactly `club-ai` and is deployed. Read its **Logs** in Supabase. If the logs show a token (JWT) error, turn off the function's **Verify JWT** setting. The function checks who you are by itself. |
| "Something went wrong backstage" from the usher | Check your Anthropic credit, data retention setting and the function's **Logs**. |
| Everything stopped after a long break | The Supabase project may be paused. See below. |

## Updating the app

- **The app:** when new code lands on your production branch in GitHub, Vercel publishes it automatically.
- **The functions:** if a file in `supabase/functions` changed, paste the new version into the Supabase editor and deploy again.
- **The database:** if a **new** file appears in `supabase/migrations`, run only that new file in the SQL Editor. Do not rerun old ones.

## About the free tiers

Free Supabase projects that sit unused for a while get paused. Open the Supabase dashboard and restore the project. Do not leave it paused for very long, because restore options can be limited. Check Supabase's current rules.

## Rotating a leaked key

If a key shows up somewhere it should not, replace it right away. Deleting the message or file is not enough.

- **Anthropic:** in the Console, create a new key and disable the old one. Update `ANTHROPIC_API_KEY` in Supabase.
- **TMDB:** reset the key in your TMDB API settings. Update `TMDB_API_KEY` in Supabase.
- **Supabase secret or `service_role` key:** this is the serious one. In the API key settings, rotate or revoke it, following Supabase's instructions. Then check that the app and the usher still work.
- **Publishable or anon key:** this one is meant to be public. No panic. If you do change it, update `VITE_SUPABASE_KEY` in Vercel and redeploy.
- **Invite link:** if it leaks before both seats are taken, run `delete from public.invite;` and make a new one (step 4).
- **Database password:** change it in Supabase.
