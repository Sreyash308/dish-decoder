# Dish Decoder

Dish Decoder is a sprint-ready frontend project built for the Frontend Sprint brief. It pulls live recipe data from TheMealDB, lets users search or browse dishes by category, and turns raw meal metadata into a short AI tasting brief using Groq.

## Why This Fits The Sprint

- Uses an approved keyless public API: TheMealDB
- Adds a GenAI layer with Groq
- Includes loading states, search, category filters, and rich detail views
- Is structured for Vercel deployment with a server-side function for the Groq secret

## Stack

- React 19
- Vite
- Tailwind CSS v4
- TheMealDB API
- Groq Chat Completions API
- Vercel serverless function

## Environment Variables

Create a `.env` file in `VibeCoding/`.

```bash
GROQ_API_KEY=your_vercel_server_secret_here
VITE_GROQ_API_KEY=optional_local_browser_key_for_non_vercel_dev
```

Notes:

- `GROQ_API_KEY` is used by `api/meal-brief.js` on Vercel.
- `VITE_GROQ_API_KEY` is optional and only exists as a local fallback for quick browser-side testing.
- If neither is present, the app still works and shows a rules-based fallback brief.

## Local Development

```bash
npm install
npm run dev
```

For full local serverless behavior, use Vercel Dev after installing the CLI:

```bash
vercel dev
```

## Production Build

```bash
npm run build
```

## Deploy To Vercel

```bash
vercel
```

Then add the production secret:

```bash
vercel env add GROQ_API_KEY production
```

Redeploy after the secret is set:

```bash
vercel --prod
```
