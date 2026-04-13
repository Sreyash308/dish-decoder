import {
  useCallback,
  useRef,
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from 'react'
import './App.css'

const GROQ_MODEL = 'llama-3.1-8b-instant'
const LOCAL_GROQ_API_KEY = import.meta.env.VITE_GROQ_API_KEY
const FEATURED_SEARCHES = ['chicken', 'pasta', 'beef', 'dessert', 'seafood', 'vegan']
const RECOMMENDED_DISHES = ['Biryani', 'Arrabiata', 'Tiramisu', 'Shawarma', 'Paella', 'Poutine']
const DEFAULT_RATE_LIMIT_MS = 8000

function normalizeBriefError(message = '') {
  const lowerMessage = message.toLowerCase()

  if (lowerMessage.includes('rate limit')) {
    return {
      tone: 'rate-limit',
      label: 'Groq is temporarily busy',
      detail: 'The AI lane hit a short quota window. Retry in a moment and the live brief should come back.',
    }
  }

  if (lowerMessage.includes('invalid api key')) {
    return {
      tone: 'auth',
      label: 'Groq secret needs attention',
      detail: 'The deployed server secret was rejected, so the app is using the local fallback summary for now.',
    }
  }

  if (!message) {
    return {
      tone: 'ready',
      label: 'AI lane ready',
      detail: 'Live Groq summaries are available when the request clears successfully.',
    }
  }

  return {
    tone: 'fallback',
    label: 'Fallback summary active',
    detail: message,
  }
}

function extractRetryDelayMs(message = '') {
  const secondMatch = message.match(/try again in ([\d.]+)s/i)
  if (secondMatch) {
    return Math.ceil(Number(secondMatch[1]) * 1000)
  }

  const millisecondMatch = message.match(/try again in ([\d.]+)ms/i)
  if (millisecondMatch) {
    return Math.ceil(Number(millisecondMatch[1]))
  }

  if (message.toLowerCase().includes('rate limit')) {
    return DEFAULT_RATE_LIMIT_MS
  }

  return 0
}

function extractIngredients(meal) {
  const ingredients = []

  for (let index = 1; index <= 20; index += 1) {
    const ingredient = meal[`strIngredient${index}`]?.trim()
    const measure = meal[`strMeasure${index}`]?.trim()

    if (ingredient) {
      ingredients.push({
        ingredient,
        measure: measure || 'As needed',
      })
    }
  }

  return ingredients
}

function getYoutubeEmbed(url) {
  if (!url) {
    return ''
  }

  try {
    const parsed = new URL(url)
    const videoId = parsed.searchParams.get('v')
    return videoId ? `https://www.youtube.com/embed/${videoId}` : ''
  } catch {
    return ''
  }
}

function buildMealPrompt(meal) {
  return {
    title: meal.strMeal,
    category: meal.strCategory,
    cuisine: meal.strArea,
    tags: meal.strTags?.split(',').map((tag) => tag.trim()) ?? [],
    ingredients: extractIngredients(meal),
    instructions: meal.strInstructions,
  }
}

function buildFallbackBrief(meal) {
  const ingredients = extractIngredients(meal)
    .slice(0, 4)
    .map((item) => item.ingredient.toLowerCase())
    .join(', ')

  return `${meal.strMeal} reads like a ${meal.strArea.toLowerCase()} ${meal.strCategory.toLowerCase()} flex built around ${ingredients}. The smart move is to keep the plating clean, let one bold garnish do the heavy lifting, and shorten the story to a one-line hook when you present it. If you cook this live, prep the sauce and aromatics first because the finish depends on momentum.`
}

function getMealStats(meal) {
  const ingredients = extractIngredients(meal)
  const instructionSteps = meal.strInstructions
    ? meal.strInstructions
        .split(/\r?\n|\./)
        .map((step) => step.trim())
        .filter(Boolean).length
    : 0

  return {
    ingredients: ingredients.length,
    steps: instructionSteps,
    tags: meal.strTags ? meal.strTags.split(',').filter(Boolean).length : 0,
    video: meal.strYoutube ? 'Available' : 'None',
  }
}

function formatCooldown(ms) {
  const seconds = Math.max(1, Math.ceil(ms / 1000))
  return `${seconds}s`
}

function getSpeechSupport() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window
}

async function parseResponse(response, fallbackMessage) {
  const data = await response.json().catch(() => null)

  if (!response.ok) {
    throw new Error(data?.error || fallbackMessage)
  }

  return data
}

async function fetchRandomMeal() {
  const response = await fetch('https://www.themealdb.com/api/json/v1/1/random.php')
  const data = await parseResponse(response, 'Unable to fetch a random meal right now.')
  return data.meals?.[0] ?? null
}

async function fetchMealsBySearch(query) {
  const response = await fetch(
    `https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(query)}`
  )
  const data = await parseResponse(response, 'Search request failed.')
  return data.meals ?? []
}

async function fetchMealsByCategory(category) {
  const response = await fetch(
    `https://www.themealdb.com/api/json/v1/1/filter.php?c=${encodeURIComponent(category)}`
  )
  const data = await parseResponse(response, 'Category request failed.')
  return data.meals ?? []
}

async function fetchMealById(id) {
  const response = await fetch(`https://www.themealdb.com/api/json/v1/1/lookup.php?i=${id}`)
  const data = await parseResponse(response, 'Meal details could not be loaded.')
  return data.meals?.[0] ?? null
}

async function fetchCategories() {
  const response = await fetch('https://www.themealdb.com/api/json/v1/1/list.php?c=list')
  const data = await parseResponse(response, 'Could not fetch categories.')
  return data.meals?.map((entry) => entry.strCategory) ?? []
}

async function fetchRecommendedMeals() {
  const searches = await Promise.all(
    RECOMMENDED_DISHES.map(async (dish) => {
      const meals = await fetchMealsBySearch(dish)
      return meals[0] ?? null
    })
  )

  return searches.filter(Boolean)
}

async function fetchDirectGroqBrief(meal) {
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${LOCAL_GROQ_API_KEY}`,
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
          content: JSON.stringify(buildMealPrompt(meal)),
        },
      ],
    }),
  })

  const data = await parseResponse(response, 'Local Groq call failed.')
  return data.choices?.[0]?.message?.content?.trim() || buildFallbackBrief(meal)
}

async function fetchAiBrief(meal) {
  try {
    const response = await fetch('/api/meal-brief', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        meal: buildMealPrompt(meal),
      }),
    })

    const data = await parseResponse(response, 'Server-side meal brief failed.')
    return {
      source: data.source || 'vercel',
      brief: data.brief || buildFallbackBrief(meal),
    }
  } catch (error) {
    if (!LOCAL_GROQ_API_KEY) {
      return {
        source: 'fallback',
        brief: buildFallbackBrief(meal),
        error,
      }
    }

    const brief = await fetchDirectGroqBrief(meal)
    return {
      source: 'browser',
      brief,
    }
  }
}

function App() {
  const [searchQuery, setSearchQuery] = useState('')
  const [meals, setMeals] = useState([])
  const [selectedMealId, setSelectedMealId] = useState('')
  const [selectedMeal, setSelectedMeal] = useState(null)
  const [categories, setCategories] = useState([])
  const [activeCategory, setActiveCategory] = useState('Random')
  const [mealStatus, setMealStatus] = useState('loading')
  const [mealError, setMealError] = useState('')
  const [detailStatus, setDetailStatus] = useState('idle')
  const [briefStatus, setBriefStatus] = useState('idle')
  const [brief, setBrief] = useState('')
  const [briefError, setBriefError] = useState('')
  const [briefSource, setBriefSource] = useState('')
  const [lastAction, setLastAction] = useState('Loading a random meal.')
  const [briefRetryAt, setBriefRetryAt] = useState(0)
  const [cooldownRemaining, setCooldownRemaining] = useState(0)
  const [speakingMode, setSpeakingMode] = useState('')

  const selectedMealRef = useRef(null)
  const utteranceRef = useRef(null)
  const mobileCookModeRef = useRef(null)

  const deferredQuery = useDeferredValue(searchQuery)
  const speechSupported = getSpeechSupport()

  useEffect(() => {
    selectedMealRef.current = selectedMeal
  }, [selectedMeal])

  useEffect(() => {
    return () => {
      if (speechSupported) {
        window.speechSynthesis.cancel()
      }
    }
  }, [speechSupported])

  useEffect(() => {
    if (!briefRetryAt) {
      setCooldownRemaining(0)
      return
    }

    const updateRemaining = () => {
      const remaining = Math.max(0, briefRetryAt - Date.now())
      setCooldownRemaining(remaining)
      if (remaining === 0) {
        setBriefRetryAt(0)
      }
    }

    updateRemaining()
    const intervalId = window.setInterval(updateRemaining, 250)

    return () => {
      window.clearInterval(intervalId)
    }
  }, [briefRetryAt])

  const loadMealDetail = useCallback(async (mealId) => {
    if (!mealId) {
      return
    }

    setDetailStatus('loading')
    setBrief('')
    setBriefStatus('loading')
    setBriefError('')
    setBriefSource('')
    setBriefRetryAt(0)

    try {
      const meal = await fetchMealById(mealId)
      setSelectedMeal(meal)
      setDetailStatus('success')

      if (!meal) {
        throw new Error('Meal detail is missing.')
      }

      const aiResponse = await fetchAiBrief(meal)
      setBrief(aiResponse.brief)
      setBriefStatus(aiResponse.source === 'fallback' ? 'fallback' : 'success')
      setBriefSource(aiResponse.source)
      setBriefRetryAt(0)
      if (aiResponse.error) {
        setBriefError(aiResponse.error.message)
        const retryDelay = extractRetryDelayMs(aiResponse.error.message)
        if (retryDelay) {
          setBriefRetryAt(Date.now() + retryDelay)
        }
      }
    } catch (error) {
      setDetailStatus('error')
      setBriefStatus('fallback')
      setBriefError(error.message)
      const retryDelay = extractRetryDelayMs(error.message)
      if (retryDelay) {
        setBriefRetryAt(Date.now() + retryDelay)
      }
      if (selectedMealRef.current) {
        setBrief(buildFallbackBrief(selectedMealRef.current))
      }
    }
  }, [])

  const loadRandomMeal = useCallback(async () => {
    setMealStatus('loading')
    setMealError('')
    setLastAction('Loading a random meal.')
    setActiveCategory('Random')
    setBriefRetryAt(0)

    try {
      const meal = await fetchRandomMeal()

      if (!meal) {
        throw new Error('No random meal came back from the API.')
      }

      setMeals([meal])
      setSelectedMealId(meal.idMeal)
      setSelectedMeal(meal)
      setMealStatus('success')
      setDetailStatus('success')

      const aiResponse = await fetchAiBrief(meal)
      setBrief(aiResponse.brief)
      setBriefStatus(aiResponse.source === 'fallback' ? 'fallback' : 'success')
      setBriefSource(aiResponse.source)
      setBriefRetryAt(0)
      setBriefError(aiResponse.error?.message || '')
      if (aiResponse.error?.message) {
        const retryDelay = extractRetryDelayMs(aiResponse.error.message)
        if (retryDelay) {
          setBriefRetryAt(Date.now() + retryDelay)
        }
      }
    } catch (error) {
      setMealStatus('error')
      setMealError(error.message)
    }
  }, [])

  const loadRecommendedMeals = useCallback(async () => {
    setMealStatus('loading')
    setMealError('')
    setLastAction('Showing recommended dishes to start strong.')
    setActiveCategory('Recommended')
    setBriefRetryAt(0)

    try {
      const nextMeals = await fetchRecommendedMeals()

      if (!nextMeals.length) {
        throw new Error('Recommended dishes could not be loaded.')
      }

      const firstMeal = nextMeals[0]
      setMeals(nextMeals)
      setSelectedMealId(firstMeal.idMeal)
      setSelectedMeal(firstMeal)
      setMealStatus('success')
      setDetailStatus('success')

      const aiResponse = await fetchAiBrief(firstMeal)
      setBrief(aiResponse.brief)
      setBriefStatus(aiResponse.source === 'fallback' ? 'fallback' : 'success')
      setBriefSource(aiResponse.source)
      setBriefRetryAt(0)
      setBriefError(aiResponse.error?.message || '')
      if (aiResponse.error?.message) {
        const retryDelay = extractRetryDelayMs(aiResponse.error.message)
        if (retryDelay) {
          setBriefRetryAt(Date.now() + retryDelay)
        }
      }
    } catch {
      await loadRandomMeal()
    }
  }, [loadRandomMeal])

  useEffect(() => {
    let isCancelled = false

    async function bootstrap() {
      try {
        const nextCategories = await fetchCategories()
        if (!isCancelled) {
          setCategories(nextCategories.slice(0, 8))
        }
      } catch {
        if (!isCancelled) {
          setCategories(['Seafood', 'Dessert', 'Chicken', 'Vegetarian'])
        }
      }

      if (!isCancelled) {
        await loadRecommendedMeals()
      }
    }

    bootstrap()

    return () => {
      isCancelled = true
    }
  }, [loadRecommendedMeals])

  useEffect(() => {
    if (selectedMealId && meals.every((meal) => meal.idMeal !== selectedMealId)) {
      setSelectedMealId(meals[0]?.idMeal || '')
    }
  }, [meals, selectedMealId])

  useEffect(() => {
    if (!selectedMealId) {
      return
    }

    const existingMeal = meals.find((meal) => meal.idMeal === selectedMealId)

    if (existingMeal?.strInstructions) {
      setSelectedMeal(existingMeal)
      setDetailStatus('success')
      return
    }

    loadMealDetail(selectedMealId)
  }, [loadMealDetail, meals, selectedMealId])

  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth > 780 || !selectedMealId) {
      return
    }

    const frameId = window.requestAnimationFrame(() => {
      mobileCookModeRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      })
    })

    return () => {
      window.cancelAnimationFrame(frameId)
    }
  }, [selectedMealId])

  const ingredientList = useMemo(
    () => (selectedMeal ? extractIngredients(selectedMeal) : []),
    [selectedMeal]
  )
  const briefMeta = normalizeBriefError(
    cooldownRemaining
      ? `${briefError} Retry window: ${formatCooldown(cooldownRemaining)}`
      : briefError
  )
  const selectedMealStats = selectedMeal ? getMealStats(selectedMeal) : null
  const isBriefCoolingDown = cooldownRemaining > 0
  const filteredSearches = FEATURED_SEARCHES.filter((term) =>
    term.includes(deferredQuery.trim().toLowerCase())
  )

  const handleSearch = async (query) => {
    const cleanQuery = query.trim()

    if (!cleanQuery) {
      await loadRandomMeal()
      return
    }

    setMealStatus('loading')
    setMealError('')
    setLastAction(`Searching for ${cleanQuery}.`)
    setActiveCategory('Search')

    try {
      const nextMeals = await fetchMealsBySearch(cleanQuery)

      if (!nextMeals.length) {
        throw new Error(`No meals matched "${cleanQuery}".`)
      }

      setMeals(nextMeals)
      setSelectedMealId(nextMeals[0].idMeal)
      setMealStatus('success')
    } catch (error) {
      setMealStatus('error')
      setMealError(error.message)
    }
  }

  const handleCategorySelect = async (category) => {
    setMealStatus('loading')
    setMealError('')
    setActiveCategory(category)
    setLastAction(`Loading ${category.toLowerCase()} dishes.`)

    try {
      const nextMeals = await fetchMealsByCategory(category)

      if (!nextMeals.length) {
        throw new Error(`No meals found in ${category}.`)
      }

      setMeals(nextMeals.slice(0, 12))
      setSelectedMealId(nextMeals[0].idMeal)
      setMealStatus('success')
    } catch (error) {
      setMealStatus('error')
      setMealError(error.message)
    }
  }

  const embeddedVideo = getYoutubeEmbed(selectedMeal?.strYoutube)
  const mobileMessage = briefError || isBriefCoolingDown || !speechSupported

  const stopAudio = useCallback(() => {
    if (!speechSupported) {
      return
    }

    window.speechSynthesis.cancel()
    utteranceRef.current = null
    setSpeakingMode('')
  }, [speechSupported])

  const playAudio = useCallback(
    (mode, text) => {
      if (!speechSupported || !text) {
        return
      }

      if (speakingMode === mode) {
        stopAudio()
        return
      }

      window.speechSynthesis.cancel()
      const utterance = new window.SpeechSynthesisUtterance(text)
      utterance.rate = 1
      utterance.pitch = 1.02
      utterance.lang = 'en-US'
      utterance.onend = () => {
        if (utteranceRef.current === utterance) {
          utteranceRef.current = null
          setSpeakingMode('')
        }
      }
      utterance.onerror = () => {
        if (utteranceRef.current === utterance) {
          utteranceRef.current = null
          setSpeakingMode('')
        }
      }

      utteranceRef.current = utterance
      setSpeakingMode(mode)
      window.speechSynthesis.speak(utterance)
    },
    [speakingMode, speechSupported, stopAudio]
  )

  return (
    <main className="app-shell">
      <section className="hero-panel">
        <div className="hero-copy">
          <p className="eyebrow">TheMealDB x Groq x Vercel</p>
          <h1>Dish Decoder</h1>
          <p className="hero-text">
            Search live recipes, pull a random dish, and turn raw meal metadata into a polished
            AI tasting brief built for sprint demos and fast storytelling.
          </p>

          <div className="hero-stat-row">
            <div className="hero-stat">
              <span>Source</span>
              <strong>TheMealDB</strong>
            </div>
            <div className="hero-stat">
              <span>AI model</span>
              <strong>{GROQ_MODEL}</strong>
            </div>
            <div className="hero-stat">
              <span>Mode</span>
              <strong>{briefSource === 'vercel' ? 'Live AI' : 'Resilient fallback'}</strong>
            </div>
          </div>

          <form
            className="hero-search"
            onSubmit={(event) => {
              event.preventDefault()
              handleSearch(searchQuery)
            }}
          >
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search biryani, ramen, tart, taco..."
            />
            <button className="primary-button" type="submit">
              Search Meals
            </button>
          </form>

          <div className="hero-actions">
            <button className="ghost-button" type="button" onClick={loadRandomMeal}>
              Surprise Me
            </button>
            <button
              className="ghost-button"
              type="button"
              disabled={!selectedMeal}
              onClick={() => selectedMeal && loadMealDetail(selectedMeal.idMeal)}
            >
              Refresh AI Brief
            </button>
          </div>

          <div className="chip-row">
            {filteredSearches.map((term) => (
              <button
                key={term}
                type="button"
                className="chip-button"
                onClick={() => {
                  startTransition(() => {
                    setSearchQuery(term)
                  })
                  handleSearch(term)
                }}
              >
                {term}
              </button>
            ))}
          </div>

          <div className="micro-copy">
            <span>{lastAction}</span>
            <span>
              {briefSource === 'vercel'
                ? `AI running through Vercel with ${GROQ_MODEL}.`
                : briefSource === 'browser'
                  ? `AI running from local browser env with ${GROQ_MODEL}.`
                  : 'Fallback mode is available when no Groq secret is configured.'}
            </span>
          </div>

          <div className="recommend-row">
            {RECOMMENDED_DISHES.map((dish) => (
              <button
                key={dish}
                type="button"
                className="recommend-chip"
                onClick={() => {
                  startTransition(() => {
                    setSearchQuery(dish)
                  })
                  handleSearch(dish)
                }}
              >
                {dish}
              </button>
            ))}
          </div>
        </div>

        <aside className="signal-card">
          <p className="signal-label">Browse by category</p>
          <h2>{activeCategory}</h2>
          <p className="signal-tag">Fast filters for sprint judging demos.</p>

          <div className="category-grid">
            {categories.map((category) => (
              <button
                key={category}
                type="button"
                className={category === activeCategory ? 'city-pill active' : 'city-pill'}
                onClick={() => handleCategorySelect(category)}
              >
                <span>{category}</span>
                <small>Tap to load dishes</small>
              </button>
            ))}
          </div>
        </aside>
      </section>

      {mealStatus === 'loading' ? (
        <section className="content-grid loading-grid">
          <div className="skeleton-panel large" />
          <div className="skeleton-panel" />
          <div className="skeleton-panel large" />
        </section>
      ) : null}

      {mealStatus === 'error' ? (
        <section className="content-grid">
          <article className="panel error-panel">
            <p className="eyebrow">Meal feed unavailable</p>
            <h2>The live recipe request didn’t land.</h2>
            <p className="lead-copy">{mealError}</p>
          </article>
        </section>
      ) : null}

      {mealStatus === 'success' ? (
        <>
          <section className="mobile-stage">
            <article className="mobile-control-card">
              <div className="mobile-topbar">
                <div>
                  <p className="eyebrow">Dish Decoder</p>
                  <h2>Cook on the go</h2>
                </div>
                <div className="mobile-badge">{meals.length}</div>
              </div>

              <form
                className="mobile-search-form"
                onSubmit={(event) => {
                  event.preventDefault()
                  handleSearch(searchQuery)
                }}
              >
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search dishes..."
                />
                <button className="primary-button" type="submit">
                  Search
                </button>
              </form>
              <div className="mobile-quick-actions">
                <button className="ghost-button mobile-ghost" type="button" onClick={loadRandomMeal}>
                  Surprise
                </button>
                <button
                  className="ghost-button mobile-ghost"
                  type="button"
                  disabled={!selectedMeal || briefStatus === 'loading' || isBriefCoolingDown}
                  onClick={() => selectedMeal && loadMealDetail(selectedMeal.idMeal)}
                >
                  {isBriefCoolingDown ? `Retry ${formatCooldown(cooldownRemaining)}` : 'Refresh Brief'}
                </button>
              </div>

              <div className="mobile-category-block">
                <div className="mobile-section-head">
                  <span>Browse by category</span>
                  <small>{activeCategory}</small>
                </div>
                <div className="mobile-category-grid">
                  {categories.map((category) => (
                    <button
                      key={category}
                      type="button"
                      className={category === activeCategory ? 'mobile-category-pill active' : 'mobile-category-pill'}
                      onClick={() => handleCategorySelect(category)}
                    >
                      {category}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mobile-recommend-block">
                <div className="mobile-section-head">
                  <span>Recommended</span>
                  <small>Start here</small>
                </div>
                <div className="mobile-recommend-grid">
                  {RECOMMENDED_DISHES.map((dish) => (
                    <button
                      key={dish}
                      type="button"
                      className="mobile-recommend-pill"
                      onClick={() => {
                        startTransition(() => {
                          setSearchQuery(dish)
                        })
                        handleSearch(dish)
                      }}
                    >
                      {dish}
                    </button>
                  ))}
                </div>
              </div>
            </article>

            <article className="mobile-strip-card">
              <div className="mobile-section-head">
                <span>Recipe rail</span>
                <small>Tap to switch</small>
              </div>
              <div className="mobile-scroll-list">
                {meals.map((meal) => (
                  <button
                    key={meal.idMeal}
                    type="button"
                    className={meal.idMeal === selectedMealId ? 'mobile-meal-card active' : 'mobile-meal-card'}
                    onClick={() => setSelectedMealId(meal.idMeal)}
                  >
                    <img src={meal.strMealThumb} alt={meal.strMeal} />
                    <strong>{meal.strMeal}</strong>
                    <small>{meal.strArea || 'Global'}</small>
                  </button>
                ))}
              </div>
            </article>

            <article className="mobile-hero-card" ref={mobileCookModeRef}>
              <div className="mobile-photo-wrap">
                <img src={selectedMeal?.strMealThumb} alt={selectedMeal?.strMeal || 'Meal preview'} />
              </div>
              <div className="mobile-hero-copy">
                <p className="eyebrow">Cook mode</p>
                <h2>{selectedMeal?.strMeal || 'Waiting for dish'}</h2>
                <p className="mobile-subtitle">
                  {selectedMeal?.strArea || 'Global'} cuisine • {selectedMeal?.strCategory || 'Meal'}
                </p>
                <div className="mobile-action-stack">
                  <button
                    className="primary-button"
                    type="button"
                    disabled={!selectedMeal || briefStatus === 'loading'}
                    onClick={() => selectedMeal && playAudio('brief', brief || briefMeta.detail)}
                  >
                    {speakingMode === 'brief' ? 'Stop Brief Audio' : 'Play Brief Audio'}
                  </button>
                  <button
                    className="ghost-button mobile-ghost"
                    type="button"
                    disabled={!selectedMeal}
                    onClick={() => selectedMeal && playAudio('instructions', selectedMeal.strInstructions)}
                  >
                    {speakingMode === 'instructions' ? 'Stop Cooking Audio' : 'Play Cooking Audio'}
                  </button>
                </div>
              </div>
            </article>

            <article className="mobile-ai-card">
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">Groq tasting note</p>
                  <h2>{briefStatus === 'loading' ? 'Thinking...' : briefMeta.label}</h2>
                </div>
                <div className={`status-badge ${briefMeta.tone}`}>
                  {isBriefCoolingDown ? `Retry ${formatCooldown(cooldownRemaining)}` : briefStatus === 'success' ? 'Live AI' : briefMeta.label}
                </div>
              </div>
              <p className="lead-copy">{briefStatus === 'loading' ? 'Generating a short listening-friendly food brief.' : brief || briefMeta.detail}</p>
              {mobileMessage ? (
                <div className="brief-callout mobile-callout compact-callout">
                  <strong>{speechSupported ? briefMeta.label : 'Audio playback unavailable'}</strong>
                  <p>
                    {speechSupported
                      ? briefMeta.detail
                      : 'This browser does not expose speech synthesis, so playback controls will stay inactive on this device.'}
                  </p>
                </div>
              ) : null}
            </article>

            <article className="mobile-recipe-card">
              <div className="mini-stat-grid mobile-mini-grid">
                <div className="mini-stat">
                  <span>Ingredients</span>
                  <strong>{selectedMealStats?.ingredients}</strong>
                </div>
                <div className="mini-stat">
                  <span>Steps</span>
                  <strong>{selectedMealStats?.steps}</strong>
                </div>
                <div className="mini-stat">
                  <span>Tags</span>
                  <strong>{selectedMealStats?.tags}</strong>
                </div>
                <div className="mini-stat">
                  <span>Video</span>
                  <strong>{selectedMealStats?.video}</strong>
                </div>
              </div>

              <div className="instruction-card mobile-instructions">
                <div className="instruction-header">
                  <h3>Cooker's Description</h3>
                  <button
                    className="chip-button audio-chip"
                    type="button"
                    disabled={!selectedMeal}
                    onClick={() => selectedMeal && playAudio('instructions', selectedMeal.strInstructions)}
                  >
                    {speakingMode === 'instructions' ? 'Stop' : 'Listen'}
                  </button>
                </div>
                <p>{selectedMeal?.strInstructions}</p>
              </div>
            </article>
          </section>

          <section className="content-grid desktop-grid">
          <article className="panel library-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Live API results</p>
                <h2>Recipe library</h2>
              </div>
              <div className="count-badge">{meals.length}</div>
            </div>

            <div className="meal-grid">
              {meals.map((meal) => (
                <button
                  key={meal.idMeal}
                  type="button"
                  className={meal.idMeal === selectedMealId ? 'meal-card active' : 'meal-card'}
                  onClick={() => setSelectedMealId(meal.idMeal)}
                >
                  <img src={meal.strMealThumb} alt={meal.strMeal} />
                  <div>
                    <strong>{meal.strMeal}</strong>
                    <small>{meal.strArea || 'Global'} cuisine</small>
                  </div>
                </button>
              ))}
            </div>
          </article>

          <article className="panel insight-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Groq tasting note</p>
                <h2>{selectedMeal?.strMeal || 'Waiting for dish'}</h2>
              </div>
              <div className={`status-badge ${briefMeta.tone}`}>
                {briefStatus === 'loading'
                  ? 'Thinking'
                  : briefStatus === 'success'
                    ? 'Live AI'
                    : briefMeta.label}
              </div>
            </div>

            <p className="lead-copy bright-copy">
              {briefStatus === 'loading'
                ? 'Building a fast presentation brief from the meal metadata.'
                : brief || 'Pick a dish to generate the briefing.'}
            </p>

            <div className="brief-callout">
              <strong>{briefMeta.label}</strong>
              <p>{briefMeta.detail}</p>
            </div>

            <div className="audio-row">
              <button
                className="ghost-button insight-button"
                type="button"
                disabled={!selectedMeal || briefStatus === 'loading'}
                onClick={() => selectedMeal && playAudio('brief', brief || briefMeta.detail)}
              >
                {speakingMode === 'brief' ? 'Stop Brief Audio' : 'Play Brief Audio'}
              </button>
              {speakingMode ? (
                <button className="ghost-button insight-button" type="button" onClick={stopAudio}>
                  Stop All Audio
                </button>
              ) : null}
            </div>

            <div className="insight-footnote">
              <span>
                {briefSource === 'vercel'
                  ? 'Server-side Groq via Vercel function.'
                  : briefSource === 'browser'
                    ? 'Browser-side Groq for local sprint testing.'
                    : 'Rules-based fallback summary active.'}
              </span>
              <span>
                {isBriefCoolingDown
                  ? `Cooldown active for ${formatCooldown(cooldownRemaining)} before the next Groq retry.`
                  : briefError
                    ? 'The app stayed usable by dropping to a local summary instead of failing hard.'
                    : 'Use this card as your explainability + GenAI showcase.'}
              </span>
            </div>

            <button
              className="ghost-button insight-button"
              type="button"
              disabled={!selectedMeal || briefStatus === 'loading' || isBriefCoolingDown}
              onClick={() => selectedMeal && loadMealDetail(selectedMeal.idMeal)}
            >
              {isBriefCoolingDown ? `Retry in ${formatCooldown(cooldownRemaining)}` : 'Retry AI Brief'}
            </button>
          </article>

          <article className="panel detail-panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Dish breakdown</p>
                <h2>
                  {selectedMeal?.strArea || 'Cuisine'} {selectedMeal?.strCategory || 'Meal'}
                </h2>
              </div>
              <div className="count-badge subtle">
                {detailStatus === 'loading' ? 'Loading' : ingredientList.length} items
              </div>
            </div>

            {selectedMeal ? (
              <>
                <div className="detail-summary-row">
                  <div className="detail-summary-card">
                    <span>Cuisine</span>
                    <strong>{selectedMeal.strArea}</strong>
                  </div>
                  <div className="detail-summary-card">
                    <span>Category</span>
                    <strong>{selectedMeal.strCategory}</strong>
                  </div>
                  <div className="detail-summary-card">
                    <span>Tags</span>
                    <strong>{selectedMeal.strTags || 'Classic build'}</strong>
                  </div>
                </div>

                <div className="detail-grid">
                  <div className="photo-card">
                    <img src={selectedMeal.strMealThumb} alt={selectedMeal.strMeal} />
                  </div>
                  <div className="ingredient-card">
                    <div className="mini-stat-grid">
                      <div className="mini-stat">
                        <span>Ingredients</span>
                        <strong>{selectedMealStats?.ingredients}</strong>
                      </div>
                      <div className="mini-stat">
                        <span>Steps</span>
                        <strong>{selectedMealStats?.steps}</strong>
                      </div>
                      <div className="mini-stat">
                        <span>Tags</span>
                        <strong>{selectedMealStats?.tags}</strong>
                      </div>
                      <div className="mini-stat">
                        <span>Video</span>
                        <strong>{selectedMealStats?.video}</strong>
                      </div>
                    </div>

                    <h3>Ingredients</h3>
                    <div className="ingredient-list">
                      {ingredientList.map((item) => (
                        <div key={`${item.ingredient}-${item.measure}`} className="ingredient-pill">
                          <span>{item.ingredient}</span>
                          <small>{item.measure}</small>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="instruction-card">
                  <div className="instruction-header">
                    <h3>Instructions</h3>
                    <button
                      className="chip-button audio-chip"
                      type="button"
                      disabled={!selectedMeal}
                      onClick={() => selectedMeal && playAudio('instructions', selectedMeal.strInstructions)}
                    >
                      {speakingMode === 'instructions' ? 'Stop Audio' : 'Listen While Cooking'}
                    </button>
                  </div>
                  <p>{selectedMeal.strInstructions}</p>
                </div>

                {embeddedVideo ? (
                  <div className="video-card">
                    <h3>Video Reference</h3>
                    <div className="video-frame">
                      <iframe
                        src={embeddedVideo}
                        title={`${selectedMeal.strMeal} video guide`}
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                      />
                    </div>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="lead-copy">Pick a meal card to inspect the full recipe.</p>
            )}
          </article>
          </section>
        </>
      ) : null}
    </main>
  )
}

export default App
