# Dukaan Dost

A mobile-first helper for kirana shops. Confirmed entries can be saved privately to the signed-in owner's Supabase account or locally in demo mode.

## Run locally

Serve this folder from localhost, then open `http://localhost:8000`:

```sh
python3 -m http.server 8000
```

Voice input and spoken replies use the browser's Web Speech APIs. Speech recognition is not supported consistently in every browser; try the latest Chrome over the HTTPS site and allow microphone access if voice does not start. Some browsers also need internet access for recognition. Availability, recognition quality, accent handling, and language coverage vary by browser, device, and operating system. Typed entry is always available. Browser speech does not provide a guaranteed service level for any listed language.

Choose the voice language to match the language you speak; the assistant defaults to Tamil for new browser sessions and shows the active choice beside the microphone. After tapping the mic, speak within the 15-second listening window; brief silence will no longer end the session immediately.

The assistant uses built-in phrase matching to identify common shop updates (sales, stock, udhaar and payments, supplier payments, expenses, and daily-summary questions) in English and several Indian languages. It extracts amounts and common quantities, then shows the interpreted entry for review and asks before saving. This is a lightweight rules-based helper, not a machine-learning model trained on shop conversations. It does not learn from user records, and it may misunderstand unfamiliar phrases; check the read-back before confirming. No AI service or external model is called.

## Language settings

Voice language and interface language are separate settings saved in this browser. The voice selector offers English and all 22 languages in the Constitution of India's Eighth Schedule. The interface selector offers those same choices and sets RTL direction for Urdu, Kashmiri, and Sindhi. Navigation and several common action labels are translated in the included dictionaries. Other screen copy falls back to English where a translation is not yet available; contributions to complete the remaining copy are welcome.

## Google sign-in and private cloud records

The app uses the Supabase project already configured in `config.js`. Its browser publishable key is meant for client-side use. Never add a Supabase service-role key, Google client secret, or other private credential to this repository.

1. In Supabase, open **Authentication → Providers → Google** and enable the provider.
2. In Google Cloud Console, create an OAuth client with application type **Web application**. Add `http://localhost:8000` and `https://roshan-859.github.io` as **Authorized JavaScript origins**. Add this exact **Authorized redirect URI** from the Supabase project as a redirect URI:

   `https://bjsrdolbmfuhlyqhaisw.supabase.co/auth/v1/callback`

3. Copy the OAuth client ID and secret into the Google provider settings in Supabase. Set the Google consent screen's audience to **External** and publish it when you want any Google account to sign in. While the app is in testing mode, only listed test users can sign in. Google may require additional app verification for public access. Do not put the Google secret in `config.js` or Git.
4. In Supabase **Authentication → URL Configuration**, set the deployed app URL as the **Site URL**. Add the exact local and deployed app URLs to **Redirect URLs**:

   - `http://localhost:8000/`
   - `https://roshan-859.github.io/first-voice/`

   Keep the trailing slash. The app returns to this full path after Google sign-in.
5. Run `supabase-schema.sql` in the Supabase SQL Editor. It creates or upgrades `shop_entries`, enables row-level security, and restricts every read and write to the authenticated user's own rows.
6. Reload the site and choose **Continue with Google**. The app returns to the current origin after OAuth.

The Google provider setup guide is in [Supabase's Google sign-in documentation](https://supabase.com/docs/guides/auth/social-sign-in/auth-google).

## Records and demo mode

The app supports sales, customer credit and payments, stock updates, supplier payments, expenses, and daily summaries. Voice or typed entries are shown for review first; missing amounts prompt a clarification, and saving requires an explicit confirmation. Signed-in records use Supabase RLS. Demo entries are stored in this browser's local storage and do not sync across devices.

The dashboard's demo records are examples, not actual shop activity. This prototype does not connect to payment rails, an inventory service, or accounting software.

## Publish with GitHub Pages

The repository includes a GitHub Actions workflow that publishes the static site on pushes to `main`. In the repository, open **Settings → Pages** and set the build and deployment source to **GitHub Actions**. The expected public address is `https://roshan-859.github.io/first-voice/`. Confirm that address is live after the workflow completes, then use it in the Supabase and Google OAuth URL settings above.
