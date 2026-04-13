# Submission Copy

## Project Name

Dish Decoder

## Live Link

https://dish-decoder-vibecoding.vercel.app

## GitHub Repository Link

Add your GitHub repo URL here after push.

## Short Description

Dish Decoder is a frontend sprint project that uses TheMealDB to fetch live recipe data and Groq to generate short AI tasting briefs from raw meal metadata. Users can search dishes, browse categories, inspect ingredients and cooking instructions, and get a polished presentation-ready summary for each meal.

## Tech Stack

- React
- Vite
- Tailwind CSS v4
- TheMealDB API
- Groq API
- Vercel

## Key Features

- Live meal search and category filtering
- Random dish discovery
- AI-generated tasting brief with Groq
- Fallback summary when the Groq key is missing
- Ingredient breakdown and recipe instructions
- Embedded YouTube reference video when available
- Responsive UI with loading and error states

## Explainability Pitch

The app first fetches structured recipe data from TheMealDB, then converts the selected meal into a smaller JSON payload containing the title, cuisine, category, ingredients, and instructions. That payload is sent to Groq through a Vercel serverless function, which returns a concise tasting brief focused on sensory appeal and plating guidance. If the secret is missing or the AI request fails, the app falls back to a local rules-based summary so the experience still works end to end.
