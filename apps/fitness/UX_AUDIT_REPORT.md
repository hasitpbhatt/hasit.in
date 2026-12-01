# UX Audit — fitness.hasit.in
**JIN Reductionist Review** · "Say no. One happy path. Invisible complexity."

---

## Executive Summary

This app has **feature bloat disguised as utility**. Every screen tries to do 3–5 things. The free tier feels broken instead of complete. AI features are exposed as parallel paths instead of progressive enhancement.

**Core problem**: You built a *toolbox* when users need a *habit*.

---

## 1. The ONE Happy Path Per Screen

| Screen | Current Reality | The 80% Happy Path | What Stays Visible |
|--------|----------------|-------------------|-------------------|
| **Dashboard** | Hero + 4 macro bars + focus goal + 3 stat cards + habit tracker (4 rows × 7 days × 2 chips) + log form | **"Log today"** — one tap to the single most likely action | Hero (streak + greeting), **one primary CTA: "Log meal/workout"**, macro rings (collapsed), habit rings (collapsed) |
| **Log** | 5 activity tabs + conditional fields + day toggle + scan button + entries list with edit/delete per row | **"Log food"** (60%) or **"Log workout"** (30%) — pre-filled, one screen | Type selector (horizontal scroll), **smart defaults per type**, submit. Entries list → `•••` menu |
| **Onboarding** | 5 steps, but defaults let users blast through | **2 taps: Goal → Done** (sex/age/height/weight/activity all pre-filled) | Language picker (if needed), Goal cards, **Finish** |
| **Foods** | DB search + AI search + portion scaling + manual entry = 4 parallel paths | **Search → Tap → Scale → Log** (DB first, AI as progressive "Didn't find it?") | Search bar, results list, portion slider, "Add" |
| **Coach** | Chat + 4 starters + clear + quota meter + preferences panel = 5 UI elements | **Ask one question** — starters as ghost text in composer | Composer (Enter to send), **quota as subtle ring**, preferences → `•••` |
| **MealPlan** | Diet tabs + day tabs (mobile) + day stack (desktop) + print + notes | **View today's meals** — diet auto-selected from profile | Today's meals (stacked), **swipe for other days**, diet changer in `•••` |
| **HabitTracker** | 4 habits × quick chips × 7-day bars × sleep link | **Tap "+250ml water" / "+20g protein" / "+10min stretch"** | 3 habit rings (water/protein/stretch), quick chips inline. Sleep → Log page |
| **MacroBars** | 4 macros + fiber/water/exercise chips + edit targets | **See calories + protein at a glance** | 2 rings (calories, protein), others collapsed. Targets → `•••` |

---

## 2. Mobile Reduction — Progressive Disclosure Map

### Dashboard → **Single Column, Priority Stack**
```
[Hero: Streak + Greeting + ONE CTA "Log now"]
[Macro Rings: Calories + Protein only (tap → expand all 4)]
[Habit Rings: Water + Protein + Stretch (tap → expand 7-day bars)]
[Focus Goal: Single progress bar]
[Stats Row: 3 cards → carousel or hide]
[Log Form: REMOVE from Dashboard entirely → Log page owns this]
```

### Log → **Smart Defaults, One Flow**
```
[Day: Today (default), Yesterday = swipe gesture or `•••`]
[Type: Horizontal pill scroll — Workout | Food | Sleep | Water | Custom]
[Fields: PRE-FILLED by type]
  - Workout: "Strength training" + 45 min + 300 kcal (editable)
  - Food: Opens Foods page (don't duplicate here)
  - Sleep: 7.5h
  - Water: 250ml chips
[Submit → Toast + auto-clear form]
[Entries List: Collapsed by default. "Show history" expands.]
```

### Foods → **Search-First, AI as Fallback**
```
[Search bar (DB) — instant results as you type]
[Result tap → Portion slider (default = common serving) → "Add to today"]
[Empty state: "Try AI search" button → opens AI search modal]
[Manual entry: `•••` menu → "Add custom food"]
```

### Coach → **Composer-First**
```
[Chat transcript (scrollable)]
[Composer FIXED at bottom: Textarea + Send (Enter) + Quota ring]
[Starters: Ghost text placeholder rotating: "How much protein...", "Meal idea for...", "Recovery tip for..."]
[Clear chat: `•••` menu]
[Preferences: `•••` menu → Preferences modal]
```

### MealPlan → **Today-First, Swipe for Days**
```
[Today's meals expanded by default]
[Horizontal day chips at top: Mon | Tue | Wed... (swipe)]
[Diet badge: "Vegetarian" (tap → change diet modal)]
[Print: `•••` menu]
[Notes: Collapsed under today's meals]
```

### HabitTracker → **3 Rings + Quick Chips**
```
[Water ring + "+250 / +500" chips]
[Protein ring + "+20 / +30" chips]
[Stretch ring + "+10" chip]
[Sleep: "Log sleep" → navigates to Log page]
[7-day bars: Tap ring → expands inline]
```

### MacroBars → **2 Rings + Chips in `•••`**
```
[Calories ring (budget style: remaining)]
[Protein ring (progress style: toward target)]
[`•••` menu: Carbs, Fat, Fiber, Water, Exercise, Edit targets]
```

---

## 3. Web Enhancement — Keyboard & Power Features

| Screen | Shortcut | Hover Preview | Multi-Select | Drag-Drop |
|--------|----------|---------------|--------------|-----------|
| **Dashboard** | `L` → Log page, `G` → Goal detail | Hover macro ring → tooltip with exact numbers | — | — |
| **Log** | `1`–`5` → switch type, `Tab` → next field, `Enter` → submit | Hover entry → inline edit icons | Checkbox select → bulk delete (admin) | — |
| **Foods** | `/` → focus search, `↑↓` → navigate results, `Enter` → select | Hover food → macro preview tooltip | — | Drag food to "Today" zone (sidebar) |
| **Coach** | `⌘K` → focus composer, `⌘Enter` → send, `⌘L` → clear | Hover message → copy button | — | — |
| **MealPlan** | `←→` → prev/next day, `P` → print | Hover meal → macros | — | Drag meal between days (coach tier) |
| **Habits** | `W`/`P`/`S` → quick log water/protein/stretch | Hover day bar → exact value | — | — |
| **MacroBars** | `M` → edit targets | Hover ring → exact macro + % | — | — |

**Web-only additions**:
- **Dashboard sidebar** (lg+): Persistent mini-log form, today's entries, quick habits
- **Foods split view**: Search left, portion/detail right (no modal)
- **Coach split view**: Transcript left, preferences right (lg+)
- **MealPlan grid**: All 7 days visible, print-optimized CSS

---

## 4. Freellm Tier UX — "Plus Unlocks AI" Without Paywall Feel

### Principles
1. **Free tier feels complete** — manual logging, DB search, habits, meal plans, goals all work
2. **AI is progressive enhancement** — "Get AI estimate" button appears *after* manual fails
3. **No dead ends** — every blocked action has a manual alternative inline
4. **Quota is ambient** — subtle ring, never a modal blocker

### Implementation

#### Foods Page
```
FREE: [Search DB] → results → portion → log
      [No results?] → "Try AI search" (shows Plus badge) → modal explains Plus
PLUS: [Search DB] + [AI Search button always visible] → shared quota ring
```

#### Log Page (Scan Food)
```
FREE: Scan button shows tooltip "AI scan — Plus feature" on hover/tap
      → Opens modal: "Scan uses AI. Upgrade to Plus for 20 scans/day."
      → "Log manually instead" → opens nutrition fields pre-focused
PLUS: Scan button works → quota ring in header
```

#### Coach Page
```
FREE: Page shows: "Your AI coach is part of Plus. Ask your coach to enable."
      → "Back to dashboard" (primary), "Log manually" (secondary)
      → NO chat UI rendered at all
PLUS: Full chat + quota ring (20 shared with scan/search)
```

#### Quota Meter (AIUsageMeter) — Redesigned
```
FREE: Hidden entirely (no quota to show)
PLUS: Subtle ring in page header (top-right)
      • Green: <50% used
      • Amber: 50-80%
      • Red: >80% + "X left today"
      Tap ring → tooltip: "Resets midnight your time. Shared across scan, search, coach."
      On 402: Inline banner "Out of credits — add more at freellm.hasit.in"
      On 429: Inline banner "Daily limit reached — resets at midnight"
```

#### Onboarding / Empty States
- Never mention "Plus" or "AI" during onboarding
- First AI encounter = contextual nudge: "Want faster logging? Plus adds photo scan & AI search."

---

## 5. Kill List — 10 Things to REMOVE or Move to `•••` Menu

| # | Element | File:Line | Action | Rationale |
|---|---------|-----------|--------|-----------|
| 1 | **Log form on Dashboard** | `Dashboard.tsx:383-385` | **REMOVE** — Log page owns logging. Dashboard = glanceable status. | Duplicate entry point confuses hierarchy. |
| 2 | **Stats row (3 cards: entries, badges, longest streak)** | `Dashboard.tsx:353-381` | **MOVE to `•••` menu** → "View stats" | Vanity metrics. Streak already in hero. |
| 3 | **Focus Goal card** | `Dashboard.tsx:295-349` | **COLLAPSE into macro rings** — protein goal = protein ring target | Redundant with macro targets. One progress visualization. |
| 4 | **Edit/Delete buttons per log entry** | `Log.tsx:464-471`, `DailyLogCard.tsx` | **MOVE to `•••` menu on entry** → swipe actions on mobile | 5×5 grid of edit buttons = visual noise. |
| 5 | **Scan Food button on Log page** | `Log.tsx:201-204`, `DailyLogCard.tsx:119-122` | **MOVE to Foods page** — "Scan" tab next to "Search" | Scanning IS food logging. Wrong context on Log page. |
| 6 | **Preferences Panel on Coach page** | `Coach.tsx:291` | **MOVE to `•••` menu** → "Coach preferences" modal | 90% never edit. Clutters chat. |
| 7 | **Clear Chat button** | `Coach.tsx:175-177` | **MOVE to `•••` menu** | Destructive action. Hidden by default. |
| 8 | **Starter buttons (4 cards)** | `Coach.tsx:210-222` | **REPLACE with ghost text rotation** in composer | Takes 40% of empty state. Ghost text = same discovery, zero pixels. |
| 9 | **Diet tabs on MealPlan (mobile)** | `MealPlan.tsx:316-338` | **REPLACE with single diet badge + tap to change** | 4 tabs = decision fatigue. Profile already knows diet. |
| 10 | **Print button on MealPlan** | `MealPlan.tsx:202-205` | **MOVE to `•••` menu** | Used <1%. `Ctrl+P` works natively. |
| 11 | **Sleep quick chip in HabitTracker** | `HabitTracker.tsx:194-201` | **REMOVE chip** — "Log sleep" link stays | Sleep requires hours field. Chip implies 1-tap. Misleading. |
| 12 | **Fiber/Water/Exercise chips in MacroBars** | `MacroBars.tsx:91-109` | **MOVE to `•••` menu** | Secondary targets. Calories + Protein = 80% value. |
| 13 | **Edit Targets button in MacroBars** | `MacroBars.tsx:45-47` | **MOVE to `•••` menu** | Set once. Not a daily action. |
| 14 | **Timezone button in Dashboard hero** | `Dashboard.tsx:188-195` | **MOVE to `•••` menu** | Set once during onboarding. Rarely changes. |
| 15 | **Badge toast on Dashboard** | `Dashboard.tsx:387-407` | **REMOVE** — use system notification / in-app bell | Toast stacks on mobile. Annoying. |

---

## 6. New Default Flows — Redesigned Happy Paths

### A. Log Meal (60% of all logs)
```
CURRENT: Dashboard → Log → Nutrition tab → Type food → Calories → Protein → Carbs → Fat → Submit
NEW:     Dashboard → "Log meal" (primary CTA) → Foods page
         1. Search "chicken rice" (DB instant)
         2. Tap result → Portion slider defaults to 150g
         3. "Add to today" → Toast "Added 340 kcal" → Auto-return to Dashboard
         
FALLBACK: No DB match → "Try AI search" (Plus) OR "Add custom" (manual) → Same flow
KEYBOARD: / → type → ↓ → Enter → Tab → grams → Enter
```

### B. Log Workout (30% of all logs)
```
CURRENT: Dashboard → Log → Workout tab → Activity name → Duration → Calories → Submit
NEW:     Dashboard → "Log workout" (secondary CTA or long-press "Log meal")
         1. Type selector pre-selected to Workout
         2. Activity: "Strength training" (ghost text, tap to change)
         3. Duration: "45" (ghost text, number pad)
         4. Calories: "300" (ghost text, calculated from duration × MET)
         5. Enter → Done
         
PRESETS: Quick chips below: "Run 30m" | "Walk 45m" | "Yoga 20m" → One tap fills all
KEYBOARD: 1 → Tab → activity → Tab → duration → Enter
```

### C. Ask Coach (Plus only)
```
CURRENT: Coach page → Read starters → Tap one → Wait → Read reply → Type follow-up
NEW:     Dashboard/Log/Foods → Floating "Ask coach" (Plus only) OR Coach tab
         1. Composer focused, ghost text rotates: "Protein for vegetarian lunch?" "Recovery after leg day?" "Meal prep for 2000 kcal?"
         2. Type → Enter → Reply streams inline
         3. Quota ring: 18/20 → Tap → "Resets 11pm your time"
         4. Swipe down transcript → Dismiss
         
POWER:   ⌘K from anywhere → Coach composer overlay
```

### D. View Meal Plan
```
CURRENT: MealPlan → Diet tabs → Day tabs (mobile) → Scroll meals
NEW:     Dashboard → "Meal plan" card → Today's meals expanded
         1. Diet badge: "Vegetarian" (from profile) — tap → change diet modal
         2. Today: Breakfast / Lunch / Snack / Dinner — each collapsible
         3. Swipe left/right → Prev/Next day (mobile) | Tabs (desktop)
         4. Tap meal → Portion detail → "Log this meal" → Pre-fills Log page
         5. `•••` → Print / Save PDF / View week
         
EMPTY:   No plan generated → "Tell your coach your diet" → Coach deep link
```

---

## Implementation Priority (Ruthless Order)

| Phase | Changes | Files Touched | Effort |
|-------|---------|---------------|--------|
| **1. Kill** | Remove Dashboard log form, stats row, focus goal card, scan button from Log, sleep chip, fiber/water/exercise chips, edit targets button, timezone button, badge toast | `Dashboard.tsx`, `Log.tsx`, `DailyLogCard.tsx`, `HabitTracker.tsx`, `MacroBars.tsx`, `MealPlan.tsx`, `Coach.tsx` | 2 days |
| **2. Collapse** | MacroBars → 2 rings + `•••`, HabitTracker → 3 rings + chips, Dashboard hero → single CTA, Coach → composer-first + ghost starters | `Dashboard.tsx`, `MacroBars.tsx`, `HabitTracker.tsx`, `Coach.tsx` | 2 days |
| **3. Redirect** | Foods page owns scan + AI search, Log page → smart defaults + presets, MealPlan → today-first + swipe | `Foods.tsx`, `Log.tsx`, `DailyLogCard.tsx`, `MealPlan.tsx` | 3 days |
| **4. Tier UX** | Hide AIUsageMeter on Free, contextual Plus nudges, quota ring redesign, 402/429 inline banners | `AIUsageMeter.tsx`, `Foods.tsx`, `Log.tsx`, `Coach.tsx`, `ScanFoodModal.tsx` | 2 days |
| **5. Web Power** | Keyboard shortcuts, hover tooltips, split views (lg+), drag-drop meal plan | Global `useEffect` + CSS, `Foods.tsx`, `Coach.tsx`, `MealPlan.tsx` | 2 days |
| **6. Polish** | Micro-animations, haptics (PWA), empty state illustrations, onboarding → 2 taps | Cross-cutting | 2 days |

**Total: ~13 days** to a product that says "no" by default.

---

## Closing Thought

> *"People think focus means saying yes to the thing you've got to focus on. But that's not what it means at all. It means saying no to the hundred other good ideas."* — Steve Jobs

This codebase has 100 good ideas. Ship the **one** that makes someone healthier today.

**Next step**: Pick Phase 1. I'll write the diffs.