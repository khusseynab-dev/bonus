# bonus · The Hive 🐝

A bee-themed page where employees create an account. **Only email addresses ending in `@mailbox366.com` are allowed.**

Accounts are stored securely in [Supabase](https://supabase.com) (free plan is enough):

- Passwords are hashed and stored by Supabase, never in the page.
- The `@mailbox366.com` rule is enforced **inside the database** (`supabase/setup.sql`), so it can't be bypassed by editing the web page.
- New accounts must click a confirmation link sent to their email, which proves they own that `@mailbox366.com` mailbox.
- Each employee can only see and edit their own profile.

## Files

| File | What it is |
|---|---|
| `index.html` | The page: create account, sign in, forgot password, edit name, sign out |
| `config.js` | Where you paste your Supabase project URL and public key |
| `supabase/setup.sql` | Database rules: email-domain lock, profiles table, security |

## Setup (about 10 minutes)

### 1. Create a Supabase project
1. Sign up at https://supabase.com and click **New project**.
2. Pick a name (e.g. `hive`), set a database password (save it somewhere), choose a region, and create it.

### 2. Run the database setup
1. In your project, open **SQL Editor → New query**.
2. Paste the whole contents of `supabase/setup.sql` and click **Run**. It should say "Success".

### 3. Check the sign-in settings
In **Authentication → Sign In / Providers → Email**:
- **Enable email provider:** on
- **Confirm email:** on (keep this on, it's what proves people own their address)
- **Minimum password length:** 8 or more

### 4. Tell Supabase where your page lives
In **Authentication → URL Configuration**:
- **Site URL:** the address of your page, e.g. `https://khusseynab-dev.github.io/bonus/`
- **Redirect URLs:** add the same address. While testing on your computer, also add e.g. `http://localhost:8000/**`

The confirmation and password-reset emails link back to this address.

### 5. Connect the page
1. In Supabase open **Project Settings → API** (may be called **Data API** / **API Keys**).
2. Copy the **Project URL** and the **anon / public** key.
3. Paste them into `config.js` and commit.

> ⚠️ Only the **anon / public** key goes in `config.js`. Never put the **service_role** / secret key in this repo.

### 6. Put the page online
Any static host works: GitHub Pages (repo **Settings → Pages**, needs a public repo or a paid plan), Netlify, Vercel, or Cloudflare Pages.

### Optional: better emails
Supabase's built-in email sender is limited to a few emails per hour, which is fine for testing. For real use, connect your own email provider under **Authentication → Emails → SMTP Settings**.

## Test it locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Seeing who signed up
In Supabase: **Authentication → Users**, or **Table Editor → profiles**.
