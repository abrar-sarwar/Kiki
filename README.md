# Kiki 🟠

**The assistant that actually remembers.**

Kiki is an interactive prototype of a context-aware assistant layer that fixes the three things Siri famously gets wrong: it forgets what you just said, it can't chain actions across apps, and it can't reason without shipping everything to the cloud.

> Where Siri forgets, **Kiki remembers.**

---

## The thesis

Every mainstream assistant treats each request as an isolated event. Ask it to "find a sushi place," then say "book the second one for Friday," and it has no idea what *the second one* or *Friday* mean.

Those look like three separate failures — **context amnesia**, **no cross-app chaining**, and the **privacy/cloud tradeoff** — but they're really *one* missing thing: a **persistent, private, shared working memory** that an intelligent router can read from and write to. Solve that, and all three collapse.

## The architecture

Kiki is a **hybrid on-device / cloud** assistant built around a shared **session memory**:

- **On-device (fast path)** — intent parsing, reference resolution ("the second one"), and anything privacy-sensitive. Simple requests never leave the device.
- **Cloud (deep path)** — multi-step planning, curation, and generation. Branded in-product as **Claude · Fable 5**.
- **Session memory (the spine)** — a structured store of entities, resolved values, and pending actions that *both* layers share. It's what makes references resolve across turns *and* across apps.
- **Router** — picks fast vs. deep per request and shows you the decision.

> **A note on "Fable 5":** there is no real Anthropic model called *Fable* — it's the product-narrative name shown on the cloud routing badge. The actual API calls use a real model (`claude-sonnet-4-20250514`).

## The hero demo

1. **"Plan dinner with Sarah Friday."** → Kiki checks the calendar (free Friday evening) and suggests 3 restaurants.
2. **"Pick the second one and make it 7."** → Kiki resolves *the second one* from memory, sets the time, drafts a text to Sarah, and creates a reminder — no re-stating.
3. Watch **What Kiki Remembers** fill in live: `person: Sarah`, `day: Friday`, `time: 7:00 PM`, `restaurant: …`, pending actions queued across all four apps.

You can also go fully off-script — type anything and Kiki responds, updates memory, and routes appropriately.

---

## Run it

```bash
npm install
npm run dev
```

Then open the local URL. **No API key required.**

### Two runtimes, one file

The whole app is a single self-contained component: [`src/Kiki.jsx`](src/Kiki.jsx).

- **Standalone (this repo):** ships with a built-in deterministic **mock engine**, so the full hero demo works with zero setup.
- **As a Claude.ai artifact:** paste `src/Kiki.jsx` into a Claude artifact. It automatically detects `window.claude.complete` and routes responses through a live model — no key handling, the environment provides it.

The model is asked to return a strict JSON contract (`reply`, `memory_updates`, `routing`, `routing_reason`, `cards`), which is parsed safely and drives the UI. If parsing fails, Kiki falls back to the raw reply text.

## Tech

React 18 · Vite · zero runtime dependencies beyond React. All CSS and logic live in one file. No browser storage — everything is React state for the session.

## Design

Warm, alive, premium — the opposite of Siri's cold orb. Fraunces + Hanken Grotesk + JetBrains Mono, a confident ember accent, a breathing gradient mark, and memory fields that pulse the moment Kiki remembers something.

---

🤖 Built with [Claude Code](https://claude.com/claude-code)
