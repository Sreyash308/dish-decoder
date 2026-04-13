/* global process */

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions'
const GROQ_MODEL = 'llama-3.1-8b-instant'

export default async function handler(request, response) {
  if (request.method !== 'POST') {
    response.status(405).json({ error: 'Method not allowed.' })
    return
  }

  const groqApiKey = process.env.GROQ_API_KEY

  if (!groqApiKey) {
    response.status(500).json({ error: 'Missing GROQ_API_KEY on the server.' })
    return
  }

  try {
    const body =
      typeof request.body === 'string' ? JSON.parse(request.body) : request.body

    const meal = body?.meal

    if (!meal) {
      response.status(400).json({ error: 'Meal payload is required.' })
      return
    }

    const groqResponse = await fetch(GROQ_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${groqApiKey}`,
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        temperature: 0.8,
        messages: [
          {
            role: 'system',
            content:
              'You are a witty food critic inside a frontend sprint demo. In under 95 words, give a vivid summary of the dish, point out its strongest sensory angle, and offer one plating or presentation tip. Sound sharp but still useful.',
          },
          {
            role: 'user',
            content: JSON.stringify(meal),
          },
        ],
      }),
    })

    const data = await groqResponse.json()

    if (!groqResponse.ok) {
      response.status(groqResponse.status).json({
        error: data?.error?.message || 'Groq request failed.',
      })
      return
    }

    response.status(200).json({
      source: 'vercel',
      brief: data.choices?.[0]?.message?.content?.trim() || '',
    })
  } catch (error) {
    response.status(500).json({
      error: error instanceof Error ? error.message : 'Unexpected server error.',
    })
  }
}
