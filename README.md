# bonus · The Hive 🐝

A bee-themed page where employees create an account. **Only email addresses ending in `@mailbox366.com` are allowed.**

Accounts are stored securely in [Supabase](https://supabase.com) (free plan is enough):

- Passwords are hashed and stored by Supabase, never in the page.
- The `@mailbox366.com` rule is enforced **inside the database** (`supabase/setup.sql`), so it can't be bypassed by editing the web page.
- New accounts get a **6-digit confirmation code** in their `@mailbox366.com` inbox and type it on the page. That proves they own the mailbox.
- Forgot password works the same way: a code is emailed, then they choose a new password.
- Each employee can only see and edit their own profile.

## Files

| File | What it is |
|---|---|
| `index.html` | The page: create account, sign in, forgot password, edit name, sign out |
| `config.js` | Where you paste your Supabase project URL and public key |
| `supabase/setup.sql` | Database rules: email-domain lock, profiles table, security |
| `supabase/email-templates/` | Bee-themed emails that contain the confirmation code |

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
- **Confirm email:** on (keep this on: it's what sends the confirmation code)
- **Minimum password length:** 8 or more

### 4. Make the emails send a code (not a link)
In **Authentication → Emails → Templates**:
1. Open **Confirm signup**. Set the subject to `Your Hive confirmation code`, replace the body with the contents of `supabase/email-templates/confirm-signup.html`, and save.
2. Open **Reset password**. Set the subject to `Your Hive password reset code`, replace the body with `supabase/email-templates/reset-password.html`, and save.

The `{{ .Token }}` in those templates is where Supabase puts the code. Code length and expiry are under **Authentication → Sign In / Providers → Email** (defaults: 6 digits, 1 hour).

### 5. Tell Supabase where your page lives
In **Authentication → URL Configuration**:
- **Site URL:** the address of your page, e.g. `https://khusseynab-dev.github.io/bonus/`
- **Redirect URLs:** add the same address. While testing on your computer, also add e.g. `http://localhost:8000/**`

### 6. Connect the page
1. In Supabase open **Project Settings → API** (may be called **Data API** / **API Keys**).
2. Copy the **Project URL** and the **anon / public** key.
3. Paste them into `config.js` and commit.

> ⚠️ Only the **anon / public** key goes in `config.js`. Never put the **service_role** / secret key in this repo.

### 7. Put the page online
Any static host works: GitHub Pages (repo **Settings → Pages**, needs a public repo or a paid plan), Netlify, Vercel, or Cloudflare Pages.

### 8. Send the codes from an @mailbox366.com address (recommended)
Supabase's built-in email sender only allows a few emails per hour and sends from a Supabase address, so codes may land in spam. For real use, send them from your own mail server:

1. Get the **SMTP settings** for mailbox366.com from whoever runs your email (host, port, username, password). Ask them to create a sender such as `no-reply@mailbox366.com`.
2. In Supabase open **Authentication → Emails → SMTP Settings**, turn on **Custom SMTP**, and enter those details. Set **Sender email** to `no-reply@mailbox366.com` and **Sender name** to `The Hive`.

Emails from your own domain are far less likely to be marked as spam by the mailbox366.com inbox.

## Test it locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Seeing who signed up
In Supabase: **Authentication → Users**, or **Table Editor → profiles**.
