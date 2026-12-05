# Coach Nutri — configuration

The floating assistant is part of the React application. It does not use AI Engine because Nutri-Local is hosted on GitHub Pages and there is no WordPress installation. The secure relay is a Supabase Edge Function.

## What the assistant receives

For each message, the browser calculates a small summary from the signed-in user's local IndexedDB database and sends only:
- the local date;
- the number of logged entries for today;
- today's total kcal, protein, carbohydrates, fat and fibre (a missing value stays null);
- today's goals for those same metrics, if configured;
- the current message and up to eight recent chat messages.

Food names, individual meal rows, e-mail addresses, account IDs, passwords, friends and profile details are not sent. Chat history is held in React state only and is cleared when the application is closed or signed out. The function calls the OpenAI Responses API with `store: false`.

## One-time setup in Supabase

1. Open your Supabase project dashboard.
2. Go to **Project Settings → Edge Functions → Secrets** (the exact menu label can vary).
3. Add a secret named `OPENAI_API_KEY` with an API key created in the OpenAI API platform. Do not put this key in GitHub, a `VITE_*` environment variable or frontend code.
4. Optionally add `OPENAI_MODEL` with value `gpt-4.1-mini`. This is also the default if the secret is omitted.
5. Apply the migration `supabase/migrations/20261205120000_nutri_ai_rate_limit.sql` using the Supabase SQL Editor.
6. Deploy the Edge Function named `nutri-assistant` from `supabase/functions/nutri-assistant/index.ts`.

### Deploy using the Supabase CLI (recommended)

From the repository root:

```bash
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
npx supabase functions deploy nutri-assistant
```

The project reference is the subdomain at the start of your Supabase project URL. The function must keep JWT verification enabled (the Supabase default). Do not deploy it with `--no-verify-jwt`.

If you apply the migration manually in the SQL Editor instead of `supabase db push`, skip the database push command and run only the function deploy command after linking.

### Configure the OpenAI secret

In Supabase Dashboard, open **Edge Functions → Secrets**, add `OPENAI_API_KEY`, and save. Secrets are read only by the Edge Function runtime. Never add the OpenAI key to GitHub Actions variables or to a `VITE_*` variable.

## Model and response settings

- Default model: `gpt-4.1-mini` (change with the private `OPENAI_MODEL` secret if desired).
- Temperature: `0.35` for concise, consistent coaching.
- Maximum output: `450` tokens per response.
- Recent context: up to eight prior user/assistant messages.
- Conversation storage: disabled on the OpenAI Responses request (`store: false`).
- Application rate limit: 20 messages per signed-in account per 10-minute window.

## Privacy and safety

The assistant is not a medical professional. It does not diagnose or prescribe treatment. Do not send e-mail, passwords, account IDs, friend information or identifiable medical details. The OpenAI API key stays in Supabase Edge Function secrets. Supabase JWT verification and the per-user SQL rate limit protect the relay. The rate-limit table is not readable by application clients.

The request is processed by OpenAI to produce the answer. `store: false` disables Responses API storage, but it does not by itself mean Zero Data Retention: API abuse-monitoring retention and any account-specific data controls remain governed by the OpenAI API data controls. Review your OpenAI organization's data controls and privacy notice before making the assistant available to other users.

The assistant does not currently have access to full historical charts. It can comment on today's summary; for weekly or monthly analysis, the user must provide the relevant values until an explicitly selected statistics summary is added.

## Troubleshooting

- **"service IA is not ready"**: deploy the Edge Function, configure the OpenAI secret and apply the SQL migration.
- **401**: confirm the function is deployed with JWT verification enabled and the user is signed in.
- **429**: the account reached the 20-message / 10-minute limit.
- **502**: check Supabase Edge Function logs and confirm that the OpenAI key is valid and the API project has billing enabled.
