import React, { useState, useRef, useEffect, useMemo } from 'react'

/* ════════════════════════════════════════════════════════════════════════
   KIKI the context-aware assistant layer that actually remembers.
   A single self-contained React artifact.

   • Runs as a Claude.ai artifact (uses window.claude.complete, no API key).
   • Runs standalone from this repo (built-in mock engine, zero setup).

   The whole thesis lives in one place: a persistent, private session memory
   that an intelligent router reads from and writes to. Where Siri forgets,
   Kiki remembers.
   ════════════════════════════════════════════════════════════════════════ */

const API_MODEL = 'claude-sonnet-4-20250514'

// "Fable 5" is the product-narrative name shown on the cloud routing badge.
// The real API call uses a real model (API_MODEL above).
const CLOUD_BRAND = 'Fable 5'

const SYSTEM_PROMPT = `You are Kiki, a warm, context-aware personal assistant. You maintain a structured session memory across turns and resolve references ("the second one", "make it earlier", "her", "that place") against it, so the user never has to re-state themselves.

You can act across four mock apps: Calendar, Restaurants, Messages, Reminders.

Given the conversation history and the current session memory, respond with ONLY a single JSON object (no prose, no markdown code fences) matching this exact shape:
{
  "reply": "natural, friendly response to show the user (1-3 sentences)",
  "memory_updates": { "person": "Sarah", "day": "Friday", "time": "7:00 PM", "restaurant": "..." },
  "routing": "on-device" | "cloud",
  "routing_reason": "short explanation of why this path was chosen",
  "cards": [ { "type": "calendar" | "restaurant" | "message" | "reminder", "data": { ... } } ]
}

Card data shapes:
- calendar: { "day": "Friday", "date": "June 12", "slots": [ { "time": "6:30 PM", "status": "free" }, { "time": "8:00 PM", "status": "busy" } ], "note": "You're free Friday evening." }
- restaurant: { "options": [ { "name": "Aoki Sushi", "cuisine": "Japanese", "rating": 4.8, "distance": "0.4 mi", "price": "$$$" } ], "chosenIndex": 1 }   // chosenIndex optional; set it once the user picks one
- message: { "to": "Sarah", "channel": "Messages", "body": "Hey Sarah! ..." }
- reminder: { "title": "Dinner with Sarah", "time": "Friday 7:00 PM" }

Routing rules:
- "on-device" for simple lookups and reference resolution (resolving "the second one", adjusting a known time, recalling a value from memory). These are fast and privacy-sensitive.
- "cloud" for planning, content generation, and multi-step reasoning (curating restaurants, drafting messages, building a plan).

memory_updates is cumulative and merged into existing memory only include keys that changed or are new. Use pending_actions (an array of short strings) for actions that are queued, e.g. ["Send text to Sarah", "Set reminder"].

Never output anything except the single JSON object.`

const STARTERS = [
  'Plan dinner with Sarah Friday',
  'Pick the second one and make it 7',
  'Text her that I might be 10 min late',
]

// Keys that represent people/places → shown under "Entities".
const ENTITY_KEYS = new Set([
  'person', 'people', 'guest', 'guests', 'contact', 'with',
  'restaurant', 'place', 'location', 'venue',
])

const KEY_LABELS = {
  person: 'person', restaurant: 'restaurant', place: 'place', location: 'location',
  day: 'day', date: 'date', time: 'time', meal: 'meal', party_size: 'party size',
  pending_actions: 'pending', with: 'with',
}

/* ─────────────────────────────────────────────────────────────────────────
   Model contract: build the prompt, call the model, parse the JSON safely.
   ───────────────────────────────────────────────────────────────────────── */

function buildPrompt(history, memory, userText) {
  const convo = history
    .map((m) => (m.role === 'user' ? `User: ${m.text}` : `Kiki: ${m.reply}`))
    .join('\n')
  return [
    SYSTEM_PROMPT,
    '',
    'CURRENT SESSION MEMORY (JSON):',
    JSON.stringify(memory || {}, null, 2),
    '',
    'CONVERSATION SO FAR:',
    convo || '(none yet)',
    `User: ${userText}`,
    '',
    'Respond now with ONLY the JSON object.',
  ].join('\n')
}

function parseKiki(raw) {
  if (!raw || typeof raw !== 'string') return null
  let s = raw.trim()
  // strip ```json ... ``` or ``` ... ``` fences if the model added them
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
  // grab the outermost JSON object
  const first = s.indexOf('{')
  const last = s.lastIndexOf('}')
  if (first !== -1 && last !== -1 && last > first) s = s.slice(first, last + 1)
  try {
    const obj = JSON.parse(s)
    if (obj && typeof obj.reply === 'string') return obj
  } catch (e) {
    /* fall through */
  }
  return null
}

async function callModel(history, memory, userText) {
  const prompt = buildPrompt(history, memory, userText)

  // Claude.ai artifact runtime no API key, handled by the environment.
  if (typeof window !== 'undefined' && window.claude && typeof window.claude.complete === 'function') {
    const raw = await window.claude.complete(prompt)
    const parsed = parseKiki(raw)
    if (parsed) return parsed
    // graceful fallback: show whatever text came back
    return { reply: String(raw || '').trim() || "I'm here, say that again?", memory_updates: {}, routing: 'on-device', routing_reason: 'Direct response', cards: [] }
  }

  // Standalone repo runtime deterministic mock so the demo always works.
  await new Promise((r) => setTimeout(r, 480 + Math.random() * 420))
  return mockKiki(userText, memory, history)
}

/* ─────────────────────────────────────────────────────────────────────────
   Mock engine gives the prototype a real heartbeat with no backend.
   Handles the hero flow and free-form variation plausibly.
   ───────────────────────────────────────────────────────────────────────── */

const RESTAURANTS = [
  { name: 'Aoki Sushi', cuisine: 'Japanese', rating: 4.8, distance: '0.4 mi', price: '$$$' },
  { name: 'Trattoria Lina', cuisine: 'Italian', rating: 4.6, distance: '0.7 mi', price: '$$' },
  { name: 'Ember & Oak', cuisine: 'New American', rating: 4.7, distance: '1.1 mi', price: '$$$' },
]

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const ORDINALS = { first: 0, '1st': 0, one: 0, second: 1, '2nd': 1, two: 1, third: 2, '3rd': 2, three: 2, last: -1 }

function capitalize(s) { return s ? s[0].toUpperCase() + s.slice(1) : s }

function parseTimeToMin(t) {
  if (!t) return null
  const m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(t)
  if (!m) return null
  let h = parseInt(m[1], 10)
  const min = m[2] ? parseInt(m[2], 10) : 0
  const ap = (m[3] || 'pm').toLowerCase()
  if (ap === 'pm' && h < 12) h += 12
  if (ap === 'am' && h === 12) h = 0
  return h * 60 + min
}
function minToTime(mins) {
  let m = ((mins % 1440) + 1440) % 1440
  let h = Math.floor(m / 60)
  const mm = m % 60
  const ap = h >= 12 ? 'PM' : 'AM'
  h = h % 12 || 12
  return `${h}:${mm.toString().padStart(2, '0')} ${ap}`
}

function mockKiki(text, memory, history) {
  const t = text.toLowerCase()
  const mem = memory || {}

  // --- extract signals -----------------------------------------------------
  const nameMatch = /\bwith\s+([a-z]+)/i.exec(text)
  const person = nameMatch ? capitalize(nameMatch[1]) : null
  const day = WEEKDAYS.find((d) => t.includes(d))
  const meal = ['dinner', 'lunch', 'breakfast', 'brunch'].find((m) => t.includes(m))
  let ordinal = null
  for (const k of Object.keys(ORDINALS)) {
    if (new RegExp(`\\b${k}\\b`).test(t)) { ordinal = ORDINALS[k]; break }
  }
  const timeMatch = /(?:at|make it|by|around|for)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i.exec(text)
    || /\b(\d{1,2}:\d{2}\s*(?:am|pm)?)\b/i.exec(text)
    || /\b(\d{1,2}\s*(?:am|pm))\b/i.exec(text)
  const wantsEarlier = /\b(earlier|sooner)\b/.test(t)
  const wantsLater = /\b(later|push it back)\b/.test(t)

  const isPlan = /\b(plan|dinner|lunch|breakfast|brunch|meet|date|reservation|reserve|book a table)\b/.test(t)
    && (person || day || meal)
  const isPick = ordinal !== null || /\b(pick|choose|go with|book|reserve)\b/.test(t)
  const hasPlan = !!mem.restaurant || history.some((m) => m.cards && m.cards.some((c) => c.type === 'restaurant'))

  // ===== 1. PLAN ===========================================================
  if (isPlan && !isPick) {
    const who = person || mem.person || 'them'
    const d = capitalize(day || mem.day || 'Friday')
    const mealName = meal || mem.meal || 'dinner'
    return {
      reply: `Love it. Let's plan ${mealName} with ${who} on ${d}. You're free that evening, so here are a few spots near you. Want me to lock one in?`,
      memory_updates: {
        person: who,
        day: d,
        meal: mealName,
        pending_actions: ['Choose a restaurant'],
      },
      routing: 'cloud',
      routing_reason: 'Multi-step planning + restaurant curation routed to the cloud model.',
      cards: [
        {
          type: 'calendar',
          data: {
            day: d, date: 'June 12',
            note: `You're free ${d} evening.`,
            slots: [
              { time: '6:00 PM', status: 'free' },
              { time: '6:30 PM', status: 'free' },
              { time: '7:00 PM', status: 'free' },
              { time: '7:30 PM', status: 'free' },
              { time: '9:00 PM', status: 'busy' },
            ],
          },
        },
        { type: 'restaurant', data: { options: RESTAURANTS } },
      ],
    }
  }

  // ===== 2. PICK / RESOLVE "the second one" + set time =====================
  if (isPick && (ordinal !== null || hasPlan)) {
    let idx = ordinal === null ? 1 : ordinal
    if (idx === -1) idx = RESTAURANTS.length - 1
    idx = Math.max(0, Math.min(RESTAURANTS.length - 1, idx))
    const chosen = RESTAURANTS[idx]
    const who = mem.person || person || 'Sarah'
    const d = mem.day || (day ? capitalize(day) : 'Friday')

    let time = mem.time || '7:00 PM'
    if (timeMatch) time = minToTime(parseTimeToMin(timeMatch[1]))
    else if (wantsEarlier) time = minToTime(parseTimeToMin(time) - 30)
    else if (wantsLater) time = minToTime(parseTimeToMin(time) + 30)

    const ordinalWord = ['first', 'second', 'third'][idx] || `#${idx + 1}`
    return {
      reply: `Done. I picked the ${ordinalWord} one, ${chosen.name}, for ${d} at ${time}. I've drafted a text to ${who} and set a reminder. Want me to send it?`,
      memory_updates: {
        restaurant: chosen.name,
        time,
        person: who,
        day: d,
        pending_actions: [`Send text to ${who}`, 'Set reminder'],
      },
      routing: 'cloud',
      routing_reason: `Resolved "${ordinalWord} one" from memory locally, then generated the message + reminder via the cloud model.`,
      cards: [
        { type: 'restaurant', data: { options: RESTAURANTS, chosenIndex: idx } },
        {
          type: 'message',
          data: {
            to: who, channel: 'Messages',
            body: `Hey ${who}! Got us a table at ${chosen.name} for ${d} at ${time}. Can't wait, let me know if that works! 🍽️`,
          },
        },
        { type: 'reminder', data: { title: `${capitalize(meal || mem.meal || 'Dinner')} with ${who} · ${chosen.name}`, time: `${d} ${time}` } },
      ],
    }
  }

  // ===== 3. ADJUST a known value (on-device) ===============================
  if ((wantsEarlier || wantsLater || timeMatch) && hasPlan) {
    let time = mem.time || '7:00 PM'
    if (timeMatch) time = minToTime(parseTimeToMin(timeMatch[1]))
    else if (wantsEarlier) time = minToTime(parseTimeToMin(time) - 30)
    else if (wantsLater) time = minToTime(parseTimeToMin(time) + 30)
    const who = mem.person || 'Sarah'
    const d = mem.day || 'Friday'
    const rest = mem.restaurant || 'the restaurant'
    return {
      reply: `Updated. ${d} at ${time} now. I'll adjust the reminder and the note to ${who}.`,
      memory_updates: { time },
      routing: 'on-device',
      routing_reason: 'Adjusted a value already in memory, resolved locally. Nothing left the device.',
      cards: [
        { type: 'reminder', data: { title: `Dinner with ${who} · ${rest}`, time: `${d} ${time}` } },
      ],
    }
  }

  // ===== 4. SEND / draft a text to "her" ==================================
  if (/\b(text|tell|message|let .* know|send)\b/.test(t) && (mem.person || person)) {
    const who = mem.person || person
    const body = /late/.test(t)
      ? `Hey ${who}, running about 10 min late, see you soon!`
      : `Hey ${who}, ${text.replace(/^(text|tell|message|send)\s+(her|him|them|\w+)\s*/i, '')}`.trim()
    return {
      reply: `Here's a draft to ${who}. Tap send when you're ready.`,
      memory_updates: { pending_actions: [`Send text to ${who}`] },
      routing: 'cloud',
      routing_reason: 'Drafting natural-language content routed to the cloud model.',
      cards: [{ type: 'message', data: { to: who, channel: 'Messages', body } }],
    }
  }

  // ===== 5. fallback =======================================================
  const known = Object.keys(mem).filter((k) => k !== 'pending_actions')
  const recall = known.length
    ? ` I've still got ${known.map((k) => `${KEY_LABELS[k] || k}: ${Array.isArray(mem[k]) ? mem[k].join(', ') : mem[k]}`).slice(0, 3).join(', ')} in memory.`
    : ''
  return {
    reply: `Got it.${recall} Try "Plan dinner with Sarah Friday," then "pick the second one and make it 7" to see me chain it across apps.`,
    memory_updates: {},
    routing: text.length < 40 ? 'on-device' : 'cloud',
    routing_reason: text.length < 40 ? 'Short request handled locally on-device.' : 'Open-ended request routed to the cloud model.',
    cards: [],
  }
}

/* ─────────────────────────────────────────────────────────────────────────
   Memory helpers
   ───────────────────────────────────────────────────────────────────────── */

function mergeMemory(prev, updates) {
  const next = { ...prev }
  for (const [k, v] of Object.entries(updates || {})) {
    if (v === null || v === undefined || v === '') continue
    next[k] = v
  }
  return next
}

function categorizeMemory(mem) {
  const entities = [], resolved = []
  let pending = []
  for (const [k, v] of Object.entries(mem || {})) {
    if (k === 'pending_actions') { pending = Array.isArray(v) ? v : [v]; continue }
    if (v === null || v === undefined || v === '') continue
    const row = { key: k, label: KEY_LABELS[k] || k.replace(/_/g, ' '), value: Array.isArray(v) ? v.join(', ') : String(v) }
    if (ENTITY_KEYS.has(k)) entities.push(row)
    else resolved.push(row)
  }
  return { entities, resolved, pending }
}

/* ═════════════════════════════════════════════════════════════════════════
   PRESENTATION
   ═════════════════════════════════════════════════════════════════════════ */

function KikiOrb({ size = 40, thinking = false }) {
  return (
    <span className={`kiki-orb ${thinking ? 'is-thinking' : ''}`} style={{ width: size, height: size }} aria-hidden="true">
      <span className="kiki-orb__core" />
    </span>
  )
}

function RoutingBadge({ routing, reason }) {
  const cloud = routing === 'cloud'
  return (
    <span className={`route-badge ${cloud ? 'route-badge--cloud' : 'route-badge--local'}`} title={reason || ''}>
      <span className="route-badge__dot" />
      {cloud ? `Cloud · ${CLOUD_BRAND}` : 'On-device'}
    </span>
  )
}

function ThinkingDots() {
  return (
    <span className="thinking">
      <span /><span /><span />
    </span>
  )
}

/* ── App cards ──────────────────────────────────────────────────────────── */

function CardFrame({ kind, app, children }) {
  return (
    <div className={`card card--${kind}`}>
      <div className="card__head">
        <span className="card__app">{app}</span>
      </div>
      {children}
    </div>
  )
}

function CalendarCard({ data }) {
  return (
    <CardFrame kind="calendar" app="Calendar">
      <div className="cal__day">{data.day}{data.date ? <span className="cal__date">{data.date}</span> : null}</div>
      <div className="cal__slots">
        {(data.slots || []).map((s, i) => (
          <span key={i} className={`cal__slot cal__slot--${s.status}`}>{s.time}</span>
        ))}
      </div>
      {data.note ? <div className="cal__note">{data.note}</div> : null}
    </CardFrame>
  )
}

function Stars({ rating }) {
  return <span className="rest__rating">★ {Number(rating).toFixed(1)}</span>
}

function RestaurantCard({ data }) {
  const chosen = data.chosenIndex
  return (
    <CardFrame kind="restaurant" app="Restaurants">
      <div className="rest__list">
        {(data.options || []).map((o, i) => (
          <div key={i} className={`rest__row ${chosen === i ? 'is-chosen' : ''}`}>
            <span className="rest__idx">{i + 1}</span>
            <div className="rest__body">
              <div className="rest__name">{o.name} {chosen === i ? <span className="rest__tag">Picked</span> : null}</div>
              <div className="rest__meta">
                <span>{o.cuisine}</span><Stars rating={o.rating} /><span>{o.distance}</span>{o.price ? <span>{o.price}</span> : null}
              </div>
            </div>
          </div>
        ))}
      </div>
    </CardFrame>
  )
}

function MessageCard({ data }) {
  const [sent, setSent] = useState(false)
  const initials = (data.to || '?').slice(0, 1).toUpperCase()
  return (
    <CardFrame kind="message" app="Messages">
      <div className="msg__to"><span className="msg__avatar">{initials}</span>To {data.to}</div>
      <div className="msg__bubble">{data.body}</div>
      <button className={`msg__send ${sent ? 'is-sent' : ''}`} onClick={() => setSent(true)} disabled={sent}>
        {sent ? 'Sent ✓' : 'Send'}
      </button>
    </CardFrame>
  )
}

function ReminderCard({ data }) {
  const [done, setDone] = useState(false)
  return (
    <CardFrame kind="reminder" app="Reminders">
      <button className={`rem__row ${done ? 'is-done' : ''}`} onClick={() => setDone((d) => !d)}>
        <span className="rem__check" />
        <span className="rem__text">
          <span className="rem__title">{data.title}</span>
          <span className="rem__time">{data.time}</span>
        </span>
      </button>
    </CardFrame>
  )
}

function Card({ card }) {
  if (!card || !card.type) return null
  const d = card.data || {}
  switch (card.type) {
    case 'calendar': return <CalendarCard data={d} />
    case 'restaurant': return <RestaurantCard data={d} />
    case 'message': return <MessageCard data={d} />
    case 'reminder': return <ReminderCard data={d} />
    default: return null
  }
}

/* ── Memory panel ───────────────────────────────────────────────────────── */

function MemoryChip({ row }) {
  // keyed by value upstream → remounts (and replays the flash) when the value changes
  return (
    <div className="mem-chip">
      <span className="mem-chip__key">{row.label}</span>
      <span className="mem-chip__val">{row.value}</span>
    </div>
  )
}

function MemoryPanel({ memory }) {
  const { entities, resolved, pending } = useMemo(() => categorizeMemory(memory), [memory])
  const count = entities.length + resolved.length + pending.length
  const empty = count === 0
  return (
    <div className="mem">
      <div className="mem__head">
        <div className="mem__eyebrowrow">
          <span className="mem__eyebrow">Session memory</span>
          {count > 0 ? <span className="mem__count" key={count}>{count} remembered</span> : null}
        </div>
        <h2 className="mem__title">What Kiki Remembers</h2>
        <p className="mem__sub">Private, on-device, shared across every turn.</p>
      </div>

      {empty ? (
        <div className="mem__empty">
          <KikiOrb size={34} />
          <p>Nothing yet. Start a plan and watch this fill in, live: every entity, value, and queued action.</p>
        </div>
      ) : (
        <div className="mem__sections">
          <MemSection title="Entities" hint="people · places">
            {entities.map((r) => <MemoryChip key={`${r.key}:${r.value}`} row={r} />)}
            {entities.length === 0 ? <span className="mem__none">·</span> : null}
          </MemSection>
          <MemSection title="Resolved values" hint="day · time · choice">
            {resolved.map((r) => <MemoryChip key={`${r.key}:${r.value}`} row={r} />)}
            {resolved.length === 0 ? <span className="mem__none">·</span> : null}
          </MemSection>
          <MemSection title="Pending actions" hint="queued across apps">
            {pending.length
              ? pending.map((p, i) => (
                  <div className="mem-action" key={`${p}:${i}`}>
                    <span className="mem-action__dot" />{p}
                  </div>
                ))
              : <span className="mem__none">·</span>}
          </MemSection>
        </div>
      )}
    </div>
  )
}

function MemSection({ title, hint, children }) {
  return (
    <div className="mem-sec">
      <div className="mem-sec__head"><span>{title}</span><span className="mem-sec__hint">{hint}</span></div>
      <div className="mem-sec__body">{children}</div>
    </div>
  )
}

/* ── Message bubble ─────────────────────────────────────────────────────── */

function Message({ m }) {
  if (m.role === 'user') {
    return <div className="row row--user"><div className="bubble bubble--user">{m.text}</div></div>
  }
  return (
    <div className="row row--kiki">
      <KikiOrb size={30} />
      <div className="kiki-msg">
        <div className="kiki-msg__top">
          <span className="kiki-msg__name">Kiki</span>
          <RoutingBadge routing={m.routing} reason={m.routing_reason} />
        </div>
        <div className="bubble bubble--kiki">{m.reply}</div>
        {m.routing_reason ? <div className="kiki-msg__reason">{m.routing_reason}</div> : null}
        {(m.cards || []).length ? (
          <div className="cards">{m.cards.map((c, i) => <Card key={i} card={c} />)}</div>
        ) : null}
      </div>
    </div>
  )
}

/* ═════════════════════════════════════════════════════════════════════════
   ROOT
   ═════════════════════════════════════════════════════════════════════════ */

export default function Kiki() {
  const [messages, setMessages] = useState([])
  const [memory, setMemory] = useState({})
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [lastUser, setLastUser] = useState(null)
  const [memOpen, setMemOpen] = useState(false)

  const scrollRef = useRef(null)
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [messages, loading])

  const empty = messages.length === 0

  async function send(text) {
    const trimmed = (text ?? input).trim()
    if (!trimmed || loading) return
    setError(null)
    setLastUser(trimmed)
    setInput('')

    const history = messages
    const userMsg = { role: 'user', text: trimmed }
    setMessages((m) => [...m, userMsg])
    setLoading(true)

    try {
      const res = await callModel(history, memory, trimmed)
      const reply = {
        role: 'kiki',
        reply: res.reply || '…',
        routing: res.routing === 'cloud' ? 'cloud' : 'on-device',
        routing_reason: res.routing_reason || '',
        cards: Array.isArray(res.cards) ? res.cards : [],
      }
      setMessages((m) => [...m, reply])
      setMemory((prev) => mergeMemory(prev, res.memory_updates))
    } catch (e) {
      setError('Kiki couldn’t reach the model. Check your connection and try again.')
    } finally {
      setLoading(false)
    }
  }

  function reset() {
    setMessages([]); setMemory({}); setError(null); setLastUser(null); setInput('')
  }

  return (
    <div className="kiki-app">
      <style>{STYLES}</style>
      <div className="bg-grain" aria-hidden="true" />

      <div className="kiki-shell">
        {/* ── Chat column ─────────────────────────────────────────── */}
        <main className="chat-col">
          <header className="topbar">
            <div className="brand">
              <KikiOrb size={38} thinking={loading} />
              <div className="brand__text">
                <div className="brand__name">Kiki</div>
                <div className="brand__tag">where Siri forgets, Kiki remembers</div>
              </div>
            </div>
            <div className="topbar__actions">
              <button className="ghost-btn mem-toggle" onClick={() => setMemOpen(true)}>Memory</button>
              {!empty ? <button className="ghost-btn" onClick={reset}>New</button> : null}
            </div>
          </header>

          <div className="messages" ref={scrollRef}>
            {empty ? (
              <div className="hero">
                <KikiOrb size={92} />
                <h1 className="hero__title">Hey, I’m Kiki.</h1>
                <p className="hero__sub">
                  I keep one shared, private memory across every turn, and across your apps. Ask me to plan
                  something, then change your mind without repeating yourself.
                </p>
                <div className="hero__chips">
                  {STARTERS.map((s) => (
                    <button key={s} className="chip" onClick={() => send(s)}>{s}</button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((m, i) => <Message key={i} m={m} />)}
                {loading ? (
                  <div className="row row--kiki">
                    <KikiOrb size={30} thinking />
                    <div className="kiki-msg">
                      <div className="kiki-msg__top"><span className="kiki-msg__name">Kiki</span></div>
                      <div className="bubble bubble--kiki bubble--think">
                        Kiki is thinking <ThinkingDots />
                      </div>
                    </div>
                  </div>
                ) : null}
              </>
            )}

            {error ? (
              <div className="error">
                <span>{error}</span>
                <button onClick={() => lastUser && send(lastUser)}>Retry</button>
              </div>
            ) : null}
          </div>

          <div className="composer">
            {!empty ? (
              <div className="composer__chips">
                {STARTERS.map((s) => (
                  <button key={s} className="chip chip--sm" onClick={() => send(s)} disabled={loading}>{s}</button>
                ))}
              </div>
            ) : null}
            <div className="composer__bar">
              <input
                className="composer__input"
                placeholder="Message Kiki…  try “Plan dinner with Sarah Friday”"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
                disabled={loading}
              />
              <button className="composer__send" onClick={() => send()} disabled={loading || !input.trim()} aria-label="Send">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M4 12l16-8-6 8 6 8-16-8z" fill="currentColor"/></svg>
              </button>
            </div>
          </div>
        </main>

        {/* ── Memory column ───────────────────────────────────────── */}
        <aside className={`mem-col ${memOpen ? 'is-open' : ''}`}>
          <button className="mem-col__close" onClick={() => setMemOpen(false)} aria-label="Close memory">✕</button>
          <MemoryPanel memory={memory} />
        </aside>
        {memOpen ? <div className="mem-scrim" onClick={() => setMemOpen(false)} /> : null}
      </div>
    </div>
  )
}

/* ═════════════════════════════════════════════════════════════════════════
   STYLES
   ═════════════════════════════════════════════════════════════════════════ */

const STYLES = `
@import url('https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600;9..144,700&family=Hanken+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600&display=swap');

:root {
  --paper: #F6EEE1;
  --paper-2: #FBF5EC;
  --surface: #FFFDFA;
  --ink: #241D16;
  --ink-2: #6E6256;
  --ink-3: #A2978A;
  --line: #E7DCCB;
  --line-2: #EFE6D7;
  --ember: #DD5A33;
  --ember-2: #C84A26;
  --ember-soft: #FBE2D4;
  --sage: #2F7D6B;
  --sage-soft: #DBEFE8;
  --shadow: 0 1px 2px rgba(60,40,20,.05), 0 12px 30px -12px rgba(80,50,25,.18);
  --shadow-sm: 0 1px 2px rgba(60,40,20,.06), 0 6px 16px -10px rgba(80,50,25,.16);
  --radius: 20px;
  --font-display: 'Fraunces', Georgia, serif;
  --font-body: 'Hanken Grotesk', -apple-system, sans-serif;
  --font-mono: 'JetBrains Mono', ui-monospace, monospace;
}

* { box-sizing: border-box; }
html, body, #root { height: 100%; margin: 0; }

.kiki-app {
  min-height: 100%;
  font-family: var(--font-body);
  color: var(--ink);
  background:
    radial-gradient(1200px 600px at 12% -8%, #FCE5D6 0%, transparent 55%),
    radial-gradient(900px 700px at 105% 8%, #F4E7D2 0%, transparent 50%),
    linear-gradient(180deg, var(--paper-2), var(--paper));
  -webkit-font-smoothing: antialiased;
  position: relative;
  overflow-x: hidden;
}
.bg-grain {
  position: fixed; inset: 0; pointer-events: none; z-index: 0; opacity: .035;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
  mix-blend-mode: multiply;
}

.kiki-shell {
  position: relative; z-index: 1;
  max-width: 1180px; margin: 0 auto; min-height: 100vh;
  display: grid; grid-template-columns: minmax(0,1fr) 376px; gap: 26px;
  padding: 22px 24px;
}

/* ── Chat column ─────────────────────────────────────────── */
.chat-col {
  display: flex; flex-direction: column; min-height: calc(100vh - 44px);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 28px;
  box-shadow: var(--shadow);
  overflow: hidden;
}

.topbar {
  display: flex; align-items: center; justify-content: space-between;
  padding: 16px 20px; border-bottom: 1px solid var(--line-2);
  background: linear-gradient(180deg, rgba(255,253,250,.9), rgba(255,253,250,.6));
  backdrop-filter: blur(8px);
}
.brand { display: flex; align-items: center; gap: 12px; }
.brand__name { font-family: var(--font-display); font-weight: 600; font-size: 23px; letter-spacing: -.5px; line-height: 1; }
.brand__tag { font-size: 12px; color: var(--ink-3); margin-top: 3px; letter-spacing: .1px; }
.topbar__actions { display: flex; gap: 8px; }
.ghost-btn {
  font-family: var(--font-mono); font-size: 11px; letter-spacing: .04em; text-transform: uppercase;
  color: var(--ink-2); background: transparent; border: 1px solid var(--line);
  border-radius: 999px; padding: 7px 13px; cursor: pointer; transition: .15s;
}
.ghost-btn:hover { color: var(--ink); border-color: var(--ink-3); background: var(--paper-2); }
.mem-toggle { display: none; }

/* ── Kiki orb ───────────────────────────────────────────── */
.kiki-orb { position: relative; display: inline-block; border-radius: 50%; flex: none; }
.kiki-orb__core {
  position: absolute; inset: 0; border-radius: 50%;
  background:
    radial-gradient(circle at 32% 28%, #FFE3B0 0%, transparent 42%),
    radial-gradient(circle at 70% 35%, #FF9D6E 0%, transparent 50%),
    conic-gradient(from 200deg at 50% 50%, #F4A65A, #E2603A, #D84B6E, #E2603A, #F4A65A);
  box-shadow: inset 0 0 12px rgba(120,40,30,.35), 0 4px 14px -4px rgba(221,90,51,.55);
  animation: orbspin 9s linear infinite, orbbreath 4.4s ease-in-out infinite;
}
.kiki-orb::after {
  content: ''; position: absolute; inset: -6px; border-radius: 50%;
  background: radial-gradient(circle, rgba(255,160,110,.45), transparent 65%);
  filter: blur(6px); z-index: -1; animation: orbbreath 4.4s ease-in-out infinite;
}
.kiki-orb.is-thinking .kiki-orb__core { animation: orbspin 2.2s linear infinite, orbbreath 1.5s ease-in-out infinite; }
@keyframes orbspin { to { filter: hue-rotate(360deg); } }
@keyframes orbbreath { 0%,100% { transform: scale(1); } 50% { transform: scale(1.06); } }

/* ── Messages ───────────────────────────────────────────── */
.messages { flex: 1; overflow-y: auto; padding: 26px 22px 8px; scroll-behavior: smooth; }
.messages::-webkit-scrollbar { width: 9px; }
.messages::-webkit-scrollbar-thumb { background: var(--line); border-radius: 9px; border: 3px solid var(--surface); }

.row { display: flex; margin-bottom: 20px; animation: rise .42s cubic-bezier(.2,.8,.2,1) both; }
.row--user { justify-content: flex-end; }
.row--kiki { gap: 11px; align-items: flex-start; }
@keyframes rise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }

.bubble { padding: 12px 16px; border-radius: 18px; font-size: 15px; line-height: 1.5; max-width: 100%; }
.bubble--user {
  background: linear-gradient(180deg, var(--ember), var(--ember-2)); color: #fff;
  border-bottom-right-radius: 6px; max-width: 78%; box-shadow: 0 6px 16px -8px rgba(221,90,51,.6);
}
.kiki-msg { max-width: 88%; min-width: 0; }
.kiki-msg__top { display: flex; align-items: center; gap: 9px; margin-bottom: 6px; }
.kiki-msg__name { font-family: var(--font-display); font-weight: 600; font-size: 14px; }
.bubble--kiki { background: var(--paper-2); border: 1px solid var(--line-2); border-bottom-left-radius: 6px; color: var(--ink); }
.bubble--think { color: var(--ink-2); display: inline-flex; align-items: center; gap: 8px; }
.kiki-msg__reason { font-size: 11.5px; color: var(--ink-3); margin: 7px 2px 0; font-style: italic; }

.thinking { display: inline-flex; gap: 4px; }
.thinking span { width: 6px; height: 6px; border-radius: 50%; background: var(--ember); animation: blink 1.2s infinite both; }
.thinking span:nth-child(2) { animation-delay: .2s; }
.thinking span:nth-child(3) { animation-delay: .4s; }
@keyframes blink { 0%,80%,100% { opacity: .25; transform: scale(.8); } 40% { opacity: 1; transform: scale(1); } }

/* ── Routing badge ──────────────────────────────────────── */
.route-badge {
  display: inline-flex; align-items: center; gap: 6px;
  font-family: var(--font-mono); font-size: 10px; font-weight: 600; letter-spacing: .04em;
  padding: 4px 9px; border-radius: 999px; cursor: default; white-space: nowrap;
}
.route-badge__dot { width: 6px; height: 6px; border-radius: 50%; }
.route-badge--local { background: var(--sage-soft); color: #1f5a4c; }
.route-badge--local .route-badge__dot { background: var(--sage); }
.route-badge--cloud { background: var(--ember-soft); color: var(--ember-2); }
.route-badge--cloud .route-badge__dot { background: var(--ember); animation: pulse 1.8s ease-in-out infinite; }
@keyframes pulse { 0%,100% { box-shadow: 0 0 0 0 rgba(221,90,51,.5); } 50% { box-shadow: 0 0 0 4px rgba(221,90,51,0); } }

/* ── Cards ──────────────────────────────────────────────── */
.cards { display: flex; flex-direction: column; gap: 12px; margin-top: 12px; }
.card {
  background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius);
  padding: 14px 16px; box-shadow: var(--shadow-sm);
  animation: cardin .5s cubic-bezier(.2,.85,.25,1) both;
}
@keyframes cardin { from { opacity: 0; transform: translateY(8px) scale(.985); } to { opacity: 1; transform: none; } }
.card { transition: transform .22s cubic-bezier(.2,.8,.2,1), box-shadow .22s ease; }
.card:hover { transform: translateY(-2px); box-shadow: 0 2px 4px rgba(60,40,20,.06), 0 18px 38px -16px rgba(80,50,25,.26); }
.card__head { display: flex; align-items: center; margin-bottom: 11px; }
.card__app {
  font-family: var(--font-mono); font-size: 10px; font-weight: 600; letter-spacing: .12em; text-transform: uppercase;
  color: var(--ink-3); padding-left: 18px; position: relative;
}
.card__app::before { content: ''; position: absolute; left: 0; top: 50%; transform: translateY(-50%); width: 11px; height: 11px; border-radius: 3px; }
.card--calendar .card__app::before { background: #E0603A; }
.card--restaurant .card__app::before { background: #C84A26; }
.card--message .card__app::before { background: #2F7D6B; }
.card--reminder .card__app::before { background: #D8A24B; }

/* calendar */
.cal__day { font-family: var(--font-display); font-size: 19px; font-weight: 600; display: flex; align-items: baseline; gap: 9px; }
.cal__date { font-family: var(--font-mono); font-size: 11px; color: var(--ink-3); font-weight: 500; }
.cal__slots { display: flex; flex-wrap: wrap; gap: 6px; margin: 11px 0 4px; }
.cal__slot { font-family: var(--font-mono); font-size: 11.5px; padding: 5px 9px; border-radius: 8px; border: 1px solid var(--line); }
.cal__slot--free { background: var(--sage-soft); color: #1f5a4c; border-color: transparent; }
.cal__slot--busy { background: #F3ECE2; color: var(--ink-3); text-decoration: line-through; }
.cal__note { font-size: 13px; color: var(--ink-2); margin-top: 8px; }

/* restaurant */
.rest__list { display: flex; flex-direction: column; gap: 8px; }
.rest__row { display: flex; gap: 11px; align-items: center; padding: 9px; border-radius: 13px; border: 1px solid transparent; transition: .2s; }
.rest__row.is-chosen { border-color: var(--ember); background: var(--ember-soft); box-shadow: 0 0 0 3px rgba(221,90,51,.1); }
.rest__idx {
  font-family: var(--font-mono); font-size: 12px; font-weight: 600; flex: none;
  width: 24px; height: 24px; display: grid; place-items: center; border-radius: 7px;
  background: var(--paper-2); color: var(--ink-2); border: 1px solid var(--line);
}
.rest__row.is-chosen .rest__idx { background: var(--ember); color: #fff; border-color: var(--ember); }
.rest__name { font-family: var(--font-display); font-size: 16px; font-weight: 600; display: flex; align-items: center; gap: 8px; }
.rest__tag { font-family: var(--font-mono); font-size: 9px; letter-spacing: .08em; text-transform: uppercase; background: var(--ember); color: #fff; padding: 2px 6px; border-radius: 5px; }
.rest__meta { display: flex; flex-wrap: wrap; gap: 10px; font-size: 12.5px; color: var(--ink-2); margin-top: 2px; }
.rest__rating { color: var(--ember-2); font-weight: 600; }

/* message */
.msg__to { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--ink-2); font-weight: 600; margin-bottom: 9px; }
.msg__avatar { width: 22px; height: 22px; border-radius: 50%; background: var(--sage); color: #fff; display: grid; place-items: center; font-size: 11px; font-weight: 700; }
.msg__bubble { background: var(--paper-2); border: 1px solid var(--line-2); border-radius: 13px; padding: 11px 13px; font-size: 14px; line-height: 1.5; }
.msg__send {
  margin-top: 11px; width: 100%; padding: 10px; border-radius: 12px; border: none; cursor: pointer;
  font-family: var(--font-body); font-weight: 600; font-size: 13.5px; color: #fff;
  background: linear-gradient(180deg, var(--sage), #266456); transition: .2s;
}
.msg__send.is-sent { background: var(--paper-2); color: var(--sage); border: 1px solid var(--sage-soft); cursor: default; }

/* reminder */
.rem__row { display: flex; gap: 12px; align-items: center; width: 100%; background: none; border: none; cursor: pointer; padding: 4px 2px; text-align: left; font-family: inherit; }
.rem__check { width: 22px; height: 22px; border-radius: 50%; border: 2px solid var(--ink-3); flex: none; transition: .2s; position: relative; }
.rem__row.is-done .rem__check { background: var(--sage); border-color: var(--sage); }
.rem__row.is-done .rem__check::after { content: '✓'; color: #fff; font-size: 13px; position: absolute; inset: 0; display: grid; place-items: center; }
.rem__text { display: flex; flex-direction: column; }
.rem__title { font-size: 14.5px; font-weight: 600; }
.rem__row.is-done .rem__title { text-decoration: line-through; color: var(--ink-3); }
.rem__time { font-family: var(--font-mono); font-size: 11.5px; color: var(--ink-3); margin-top: 2px; }

/* ── Hero / empty ───────────────────────────────────────── */
.hero { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 8% 24px; margin: auto 0; animation: rise .6s ease both; }
.hero .kiki-orb { animation: float 5.5s ease-in-out infinite; }
@keyframes float { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-9px); } }
.hero__title { font-family: var(--font-display); font-size: clamp(34px, 5vw, 50px); font-weight: 500; letter-spacing: -1.2px; margin: 22px 0 0; }
.hero__sub { max-width: 440px; color: var(--ink-2); font-size: 15.5px; line-height: 1.6; margin: 14px 0 26px; }
.hero__chips { display: flex; flex-wrap: wrap; gap: 9px; justify-content: center; }
.chip {
  font-family: var(--font-body); font-size: 13.5px; font-weight: 500; color: var(--ink);
  background: var(--surface); border: 1px solid var(--line); border-radius: 999px;
  padding: 9px 16px; cursor: pointer; transition: .18s; box-shadow: var(--shadow-sm);
}
.chip:hover { border-color: var(--ember); color: var(--ember-2); transform: translateY(-1px); }
.chip:focus-visible, .composer__send:focus-visible, .ghost-btn:focus-visible { outline: 2px solid var(--ember); outline-offset: 2px; }
.chip--sm { font-size: 12px; padding: 6px 12px; box-shadow: none; }
.chip:disabled { opacity: .5; cursor: default; }

/* ── Composer ───────────────────────────────────────────── */
.composer { padding: 12px 18px 18px; border-top: 1px solid var(--line-2); background: linear-gradient(180deg, rgba(255,253,250,.4), var(--surface)); }
.composer__chips { display: flex; flex-wrap: wrap; gap: 7px; margin-bottom: 11px; }
.composer__bar { display: flex; gap: 10px; align-items: center; background: var(--paper-2); border: 1px solid var(--line); border-radius: 16px; padding: 6px 6px 6px 16px; transition: .2s; }
.composer__bar:focus-within { border-color: var(--ember); box-shadow: 0 0 0 3px rgba(221,90,51,.1); }
.composer__input { flex: 1; border: none; background: none; outline: none; font-family: var(--font-body); font-size: 15px; color: var(--ink); padding: 8px 0; }
.composer__input::placeholder { color: var(--ink-3); }
.composer__send {
  width: 42px; height: 42px; flex: none; border: none; border-radius: 12px; cursor: pointer; color: #fff;
  background: linear-gradient(180deg, var(--ember), var(--ember-2)); display: grid; place-items: center; transition: .2s;
  box-shadow: 0 6px 14px -6px rgba(221,90,51,.7);
}
.composer__send:hover:not(:disabled) { transform: translateY(-1px); }
.composer__send:disabled { opacity: .4; cursor: default; box-shadow: none; }

/* ── Error ──────────────────────────────────────────────── */
.error { display: flex; align-items: center; justify-content: space-between; gap: 12px; background: #FBE6E0; border: 1px solid #F1B7A6; color: #9A3B22; border-radius: 14px; padding: 12px 14px; font-size: 13.5px; margin-bottom: 16px; }
.error button { font-family: var(--font-mono); font-size: 11px; text-transform: uppercase; background: var(--ember); color: #fff; border: none; border-radius: 999px; padding: 6px 14px; cursor: pointer; }

/* ── Memory column ──────────────────────────────────────── */
.mem-col { position: sticky; top: 22px; align-self: start; max-height: calc(100vh - 44px); }
.mem-col__close { display: none; }
.mem {
  background: linear-gradient(180deg, #2A2119, #211A13);
  color: #F4E9DA; border-radius: 28px; padding: 24px 22px; box-shadow: var(--shadow);
  border: 1px solid #3A2E22; overflow: hidden; position: relative;
}
.mem::before { content: ''; position: absolute; inset: 0; background: radial-gradient(500px 200px at 80% -10%, rgba(221,90,51,.22), transparent 60%); pointer-events: none; }
.mem__head { position: relative; margin-bottom: 20px; }
.mem__eyebrowrow { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.mem__eyebrow { font-family: var(--font-mono); font-size: 10px; letter-spacing: .16em; text-transform: uppercase; color: var(--ember); }
.mem__count {
  font-family: var(--font-mono); font-size: 9.5px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase;
  color: #FBE2D4; background: rgba(221,90,51,.2); border: 1px solid rgba(221,90,51,.4);
  padding: 3px 9px; border-radius: 999px; animation: countpop .5s cubic-bezier(.2,.8,.2,1) both;
}
@keyframes countpop { 0% { transform: scale(.6); opacity: 0; } 60% { transform: scale(1.12); } 100% { transform: scale(1); opacity: 1; } }
.mem__title { font-family: var(--font-display); font-size: 25px; font-weight: 600; letter-spacing: -.5px; margin: 7px 0 5px; color: #FBF3E7; }
.mem__sub { font-size: 12.5px; color: #B6A491; margin: 0; line-height: 1.5; }

.mem__empty { text-align: center; color: #B6A491; padding: 30px 8px; display: flex; flex-direction: column; align-items: center; gap: 14px; }
.mem__empty p { font-size: 13px; color: #B6A491; line-height: 1.6; margin: 0; max-width: 250px; }

.mem__sections { display: flex; flex-direction: column; gap: 18px; position: relative; }
.mem-sec__head { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 9px; }
.mem-sec__head > span:first-child { font-size: 12px; font-weight: 700; letter-spacing: .03em; text-transform: uppercase; color: #E9D9C5; }
.mem-sec__hint { font-family: var(--font-mono); font-size: 9.5px; color: #897A68; letter-spacing: .04em; }
.mem-sec__body { display: flex; flex-direction: column; gap: 7px; }
.mem__none { color: #6E6052; font-family: var(--font-mono); font-size: 13px; padding: 2px; }

.mem-chip {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  background: rgba(255,247,236,.05); border: 1px solid rgba(255,247,236,.09);
  border-radius: 11px; padding: 9px 12px;
  animation: memflash .9s cubic-bezier(.2,.8,.2,1) both;
}
@keyframes memflash {
  0% { transform: translateX(6px); opacity: 0; box-shadow: inset 0 0 0 100px rgba(221,90,51,.35); border-color: var(--ember); }
  60% { box-shadow: inset 0 0 0 100px rgba(221,90,51,.12); }
  100% { transform: none; opacity: 1; box-shadow: inset 0 0 0 100px rgba(221,90,51,0); }
}
.mem-chip__key { font-family: var(--font-mono); font-size: 10.5px; letter-spacing: .03em; text-transform: uppercase; color: #C3A78C; }
.mem-chip__val { font-size: 14px; font-weight: 600; color: #FCEFDD; font-family: var(--font-display); text-align: right; }

.mem-action {
  display: flex; align-items: center; gap: 9px; font-size: 13px; color: #EBDAC6;
  background: rgba(221,90,51,.12); border: 1px solid rgba(221,90,51,.25); border-radius: 11px; padding: 9px 12px;
  animation: memflash .9s cubic-bezier(.2,.8,.2,1) both;
}
.mem-action__dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ember); flex: none; animation: pulse 1.8s infinite; }

.mem-scrim { display: none; }

/* ── Responsive ─────────────────────────────────────────── */
@media (max-width: 900px) {
  .kiki-shell { grid-template-columns: 1fr; padding: 12px; }
  .mem-toggle { display: inline-block; }
  .chat-col { min-height: calc(100vh - 24px); border-radius: 22px; }
  .mem-col {
    position: fixed; top: 0; right: 0; bottom: 0; width: min(380px, 88vw); z-index: 50;
    max-height: none; padding: 12px; transform: translateX(105%); transition: transform .32s cubic-bezier(.3,.85,.25,1);
  }
  .mem-col.is-open { transform: none; }
  .mem { height: 100%; border-radius: 22px 0 0 22px; overflow-y: auto; }
  .mem-col__close { display: grid; place-items: center; position: absolute; top: 22px; right: 20px; z-index: 2; width: 30px; height: 30px; border-radius: 50%; border: 1px solid rgba(255,247,236,.18); background: rgba(0,0,0,.2); color: #F4E9DA; cursor: pointer; }
  .mem-scrim { display: block; position: fixed; inset: 0; background: rgba(30,20,12,.4); z-index: 40; backdrop-filter: blur(2px); }
}
@media (max-width: 520px) {
  .kiki-shell { padding: 0; }
  .chat-col { border-radius: 0; border: none; min-height: 100vh; }
  .bubble--user { max-width: 86%; }
  .kiki-msg { max-width: 92%; }
}
`
