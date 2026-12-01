# Trust Audit: fitness.hasit.in

> **Persona**: Priya — Naval Ravikant-style trust architect  
> **Core Mission**: Leverage, credibility, compounding trust, honest uncertainty. The moat is TRUST.  
> **Date**: 2026-11-02

---

## Executive Summary

This codebase has **genuine trust infrastructure** — per-member freellm tokens, quota refunds on failure, preferences extracted from coach chats, and honest "defaults warning" on meal plans. That's rare. Most fitness apps fake precision and hide costs.

But the **UI layer doesn't consistently surface that infrastructure**. The trust is built in the backend; the frontend often presents point estimates as truth, buries the "your token, your credits" model, and misses opportunities to make honesty visible.

This audit identifies **where trust is built, where it erodes, and 10 surgical fixes** that compound credibility.

---

## 1. Trust-Building Moments 🟢

*Where the UI admits uncertainty, shows ranges, cites sources, or empowers the member.*

| File:Line | Moment | Why It Builds Trust |
|-----------|--------|---------------------|
| `ScanFoodModal.tsx:56-62` | **Calorie ranges (±20%)** on every AI item via `withCalorieRange()` | Admits estimation error instead of fake precision |
| `ScanFoodModal.tsx:442-446` | **Likely range banner**: "Likely 240–360 kcal" in review | Makes uncertainty visible *before* logging |
| `ScanFoodModal.tsx:478-493` | **Clarification questions** from AI ("How many rotis?") | Shows AI knows what it doesn't know |
| `ScanFoodModal.tsx:549-551` | **Low confidence badge** on items (`confidence < 0.6`) | Flags unreliable estimates explicitly |
| `ScanFoodModal.tsx:56-62` | **Editable everything** — description, items, quantities, calories | Member owns the number before it saves |
| `ScanFoodModal.tsx:245-262` | **Re-estimate button** after editing description | Correction is a first-class action, not a hack |
| `MealPlan.tsx:77-79` | **Protein gap honesty**: red warning when gap > 10g | Admits the plan can't hit the target |
| `MealPlan.tsx:306-310` | **Defaults warning**: "Using default targets — set yours for accuracy" | Explicit about assumption quality |
| `MealPlan.tsx:290-304` | **Adjustments list**: "Reduced rice for lower carb target" | Shows *why* the plan looks different |
| `Coach.tsx:130-144` | **Preferences extraction** after every coach reply | Learns from conversation, never asks twice |
| `Coach.tsx:175-177` | **Clear chat button** — member controls history | No lock-in, no hidden context |
| `Coach.tsx:210-221` | **Starter prompts** grounded in member's actual data | Reduces blank-page anxiety, shows personalization |
| `Log.tsx:140-158` | **Undo meal toast** with "Undo" action after scan log | Reversible by default, no data loss fear |
| `Log.tsx:119-128` | **Already-logged handling** with edit deep-link | Respects existing data, guides to correction |
| `Foods.tsx:306-310` | **AI estimate banner**: "AI estimate" label on results | Source attribution — member knows it's AI |
| `Dashboard.tsx:197-209` | **Streak at risk warning** — admits "you haven't logged today" | Honest about streak mechanics |
| `Dashboard.tsx:260-278` | **Timezone confirmation** — "We detected IST, use this?" | Asks before mutating history |
| `AIUsageMeter.tsx:41-43` | **Usage bar** with "X/Y used" + "N left today" | Quota transparency, no surprise blocks |
| `AIUsageMeter.tsx:60-67` | **Exhausted/unavailable copy** — explains *why* and *what next* | Human error messages, not codes |
| `PreferencesPanel.tsx:40-44` | **Explicit subtitle**: "Whatever is listed here is applied to every scan..." | Member knows exactly where prefs flow |
| `PreferencesPanel.tsx:131-148` | **Removable tags** with edit mode — member curates learned prefs | Control over what the system "knows" |
| `Dashboard.tsx:312-329` | **Calorie goal as budget** (ceiling, not fill-up) | Semantic honesty: don't reward eating more |

---

## 2. Trust-Eroding Moments 🔴

*Where point estimates masquerade as precision, hidden dependencies lurk, or honesty is buried.*

| File:Line | Moment | Why It Erodes Trust | Fix Direction |
|-----------|--------|---------------------|---------------|
| `ScanFoodModal.tsx:439` | `~{Math.round(totals.calories)}` — **tilde + rounded integer** | "~347 kcal" looks precise; hides ±20% range computed at line 56-62 | Show range prominently: "≈347 kcal (likely 278–416)" |
| `ScanFoodModal.tsx:447-450` | Macros shown as **exact integers** (P 24g · F 12g · C 38g) | No ranges on protein/carbs/fat — false precision on derived values | Show macro ranges or "±" indicators |
| `MacroBars.tsx:64-77` | **Progress bars** with exact % (e.g., "87%") | Implies 87% is truth; no confidence interval on targets | Add subtle "±" or fade bar ends |
| `MacroBars.tsx:52-62` | **Target vs actual** as single numbers | No indication that targets are estimates too | Show target as range if derived from TDEE calc |
| `Foods.tsx:192-199` | **Portion math** shows exact calories/protein/carbs/fat | `Math.round()` on scaled per-100g — ignores natural variance | Add "≈" prefix or "estimated" label |
| `Foods.tsx:328-346` | **AI results** mixed with DB results — no visual distinction | Member can't tell seeded vs AI-generated food | Badge AI results: "🤖 AI estimate" |
| `Foods.tsx:343-345` | Per-100g calories as **exact integer** | `Math.round(food.per_100g_calories)` — no source confidence | Show confidence or source badge |
| `MealPlan.tsx:76-79` | Daily totals as **exact integers** | 7-day plan solved to targets — implies precision | Show daily ranges or "target ±5%" |
| `MealPlan.tsx:106-108` | Item macros as **exact grams** | "120 g · 245 kcal · 18 g P" — no portion variance | Add "≈" or portion range |
| `Dashboard.tsx:140-151` | **Macro totals** summed from logs as exact | Logged values may be AI estimates — no propagation of uncertainty | Track uncertainty through to totals |
| `Dashboard.tsx:154-157` | **Focus progress %** as exact integer | `Math.round((progress/target)*100)` — no confidence | Subtle "~" on percentage |
| `HabitTracker.tsx:160-162` | **7-day strip %** as exact | `Math.min(100, (value/target)*100)` — targets may be defaults | Indicate when targets are defaults |
| `Coach.tsx:225-235` | **Coach replies** rendered as plain text — no citations | No way to know what data grounded the answer | Add "Based on your logs from Mon–Sun" footer |
| `Coach.tsx:188-191` | **Messages left** as exact count | "17/20 left" — but quota may refund on failure | Show "≈17" or explain refund policy |
| `AIUsageMeter.tsx:41-43` | **Usage bar** shows used/limit as exact | Doesn't show refunds happened | Add subtle "refunded" indicator |
| `Log.tsx:439-447` | **Entry summaries** show exact calories | "347 kcal" — if from scan, hides range | Show range badge on AI-logged entries |
| `Dashboard.tsx:364-366` | **Badges count** as exact fraction | "5/8" — but some badges may be auto-granted | No fix needed — this is fine |
| `ScanFoodModal.tsx:175-178` | **Scan request** sends image to freellm — no UI indicator of *which model* | Member doesn't know if vision or text model used | Show "Analyzing with Nemotron 3.5 VL" |
| `Foods.tsx:157-164` | **AI food search** spends quota — no preview of cost | Member clicks not knowing it costs a scan | Show "Uses 1 of 20 daily estimates" |
| `PreferencesPanel.tsx:54-57` | **Preferences** loaded but no "last updated" or "learned from coach on..." | Member can't audit *when/why* a pref was added | Add source + timestamp on each tag |

---

## 3. Freellm Token as Trust Lever 🔑

*Current state: Member owns their token, encrypted at rest, credits pay for their scans, 402 = "buy at freellm.hasit.in", quota refunded on failure. **This is excellent infrastructure. But it's invisible.***

### What's Missing from the UI

| Missing Signal | Where to Surface | Why It Compounds Trust |
|----------------|------------------|------------------------|
| **"Your token, your credits"** | `AIUsageMeter` header, ScanFoodModal capture, Foods AI search, Coach | Changes mental model from "app pays" to "I own this" |
| **Token status** (minted/active/expired) | Settings page, AIUsageMeter tooltip | Visibility into the mechanism |
| **Credit balance** (from freellm) | AIUsageMeter, scan modal, coach | Removes surprise 402 |
| **Refund notification** | Toast when quota refunded after upstream failure | Proves "you never pay for broken AI" |
| **402 → freellm.hasit.in link** | Error states in all AI features | Not our billing, not our problem — honest boundary |
| **Encryption notice** | Settings → Privacy | "Encrypted at rest, never leaves browser except to freellm" |

### Surgical Fixes

1. **`AIUsageMeter.tsx:39-43`** — Change label from "AI estimates" to **"Your AI estimates (your freellm token)"** with tooltip explaining the model.

2. **`ScanFoodModal.tsx:336`** — Add subtitle under meter: **"Paid from your freellm credits · Refunded if estimate fails"**

3. **`Foods.tsx:294-303`** — On AI Search button: show `"Uses 1 estimate"` badge; on click, toast `"Charged to your freellm token"`

4. **`Coach.tsx:188-191`** — Change "17/20 left" to **"~17 of 20 today (refunds on failure)"**

5. **Create `src/components/ai/FreellmTokenStatus.tsx`** — Small component showing token state, credit balance (fetched from freellm), "Manage at freellm.hasit.in" link. Embed in Settings and AIUsageMeter.

6. **`src/lib/aiUsage.ts`** — Add `refunded` field to quota response; surface in `AIUsageMeter` as subtle ✓ "1 refunded today"

---

## 4. Honest AI UX 🤖

*Ranges on scan results, confidence on AI food search, citations in coach.*

### Scan Results — Add Ranges Everywhere

**Current**: `ScanFoodModal.tsx:439` shows `~{Math.round(totals.calories)}` with range only in small text at line 443-445.

**Fix**: Make the range the primary display.

```tsx
// ScanFoodModal.tsx:438-446 — REPLACE
<div className="flex items-baseline gap-2">
  <span className="num text-2xl font-semibold">
    {hasRange ? `≈${Math.round(totals.calories)}` : `~${Math.round(totals.calories)}`}
  </span>
  <span className="text-[12px] text-muted">{t('scan.kcalEstimated')}</span>
</div>
{hasRange && (
  <p className="num text-[14px] text-muted font-medium">
    {t('scan.likelyRange', { low: rangeLow, high: rangeHigh })}
  </p>
)}
```

### Macro Ranges on Scan Items

**Current**: Lines 536-546 show calories input with auto-calculated low/high but **protein/carbs/fat have no ranges**.

**Fix**: Apply same ±20% to macros when confidence < 0.8, show as "24g (19–29)".

### AI Food Search — Confidence Badges

**Current**: `Foods.tsx:328-346` renders AI results identically to DB results.

**Fix**: Add confidence from `FoodOption` (need to pass through `optionToFood`):

```tsx
// Foods.tsx:39-54 — MODIFY optionToFood to preserve confidence
confidence: option.confidence ?? 0.7,

// Foods.tsx:337-346 — ADD badge
<div className="min-w-0 flex-1">
  <p className="truncate text-[13px] font-medium flex items-center gap-1">
    {food.name}
    {food.confidence !== undefined && food.confidence < 0.8 && (
      <span className="rounded bg-warn/10 px-1.5 py-0.5 text-[10px] font-medium text-warn">
        {Math.round(food.confidence * 100)}% confident
      </span>
    )}
  </p>
  ...
</div>
```

### Coach — Citations & Grounding Footer

**Current**: `Coach.tsx:225-235` renders raw reply text.

**Fix**: Append grounding footer to each assistant message:

```tsx
// Coach.tsx:225-235 — MODIFY assistant message rendering
{message.role === 'assistant' && (
  <>
    <div className="whitespace-pre-wrap">{message.content}</div>
    <p className="mt-1.5 text-[10px] text-muted flex items-center gap-1">
      <Icon name="sparkles" size={10} />
      Grounded in your targets, {goals?.length > 0 ? 'active goal' : 'no goal'}, {streak?.current_streak > 0 ? `${streak.current_streak}-day streak` : 'no streak'}, last 7 days of logs
    </p>
  </>
)}
```

---

## 5. Compounding Trust Loops 🔄

*Preferences learned → better estimates → more trust → more data → better preferences.*

### Current Loop (Backend ✅, Frontend ❌)

```
Coach chat → preferences/extract → stored prefs → injected into scan/search/coach → better results
```

**The loop works in the backend but the member can't see it.**

### Make the Loop Visible

| Touchpoint | What to Show | File:Line |
|------------|--------------|-----------|
| After coach extracts pref | Toast: "Learned: vegetarian — applied to future scans" | `Coach.tsx:134-141` |
| ScanFoodModal capture | "Using your preferences: vegetarian, no dairy" | `ScanFoodModal.tsx:332-336` |
| Foods AI search | "Searching with your prefs: vegetarian, avoids peanuts" | `Foods.tsx:156-164` |
| MealPlan | "Plan respects your preferences: vegan, no soy" | `MealPlan.tsx:269-287` |
| PreferencesPanel | "Learned from coach on Oct 15" timestamp on each tag | `PreferencesPanel.tsx:139-145` |

### Implementation: Preference Source Metadata

**Backend** (`0017_preferences.sql`): Add `source` and `source_date` to `fitness_preference_updates`.

**Frontend** (`PreferencesPanel.tsx`): Display source badge on each tag.

```tsx
// PreferencesPanel.tsx:139-145 — MODIFY Tag to show source
{values.map((value) => (
  <Tag
    key={value}
    label={value}
    removeLabel={(label) => t('prefs.remove', { label })}
    onRemove={editing ? () => void removeTag(group.key, value) : undefined}
    source={preferenceUpdates?.find(u => u.value === value && u.group === group.key)?.source}
    sourceDate={preferenceUpdates?.find(u => u.value === value && u.group === group.key)?.created_at}
  />
))}
```

---

## 6. Meal Plan Honesty 🍽️

*Protein gap note is great; extend to portion ranges, macro ranges.*

### Current Honesty (Good)
- `MealPlan.tsx:77-79` — Red warning when protein gap > 10g
- `MealPlan.tsx:306-310` — "Using default targets" warning
- `MealPlan.tsx:290-304` — Adjustments list explaining modifications

### Missing Honesty

| What | Where | Fix |
|------|-------|-----|
| **Portion ranges** | `MealCard.tsx:106-108` — "120 g" exact | Show "100–140 g" based on solver tolerance |
| **Daily macro ranges** | `MealCard.tsx:76-79` — exact totals | Show "≈1,850 kcal (1,750–1,950)" |
| **Solver confidence** | `MealPlan.tsx:270-287` — plan average as exact | Add "Plan confidence: High/Medium/Low" based on gap size |
| **Booster transparency** | `MealCard.tsx:100-104` — "protein top-up" badge | Explain: "Added 30g tofu to close 12g protein gap" |
| **Default target source** | `MealPlan.tsx:306-310` — only warns if uses_defaults | Show *what* defaults: "2,000 kcal / 150g protein (TDEE × 1.2)" |

### Surgical Fixes

1. **`MealPlan.tsx:276-279`** — Show plan average as range:
   ```tsx
   <p className="num mt-0.5 text-xl font-semibold">
     ≈{plan.average_totals.calories} kcal ({plan.average_totals.calories - 100}–{plan.average_totals.calories + 100})
   </p>
   ```

2. **`MealCard.tsx:106-108`** — Portion with range:
   ```tsx
   <span className="num text-[11px] text-muted">
     {item.grams}g (±15%) · {item.calories} kcal · {item.protein_g}g P
   </span>
   ```

3. **`MealPlan.tsx:281-286`** — Add solver confidence indicator:
   ```tsx
   <div>
     <p className="text-[11px] uppercase tracking-wide text-muted">{t('plan.solverConfidence')}</p>
     <p className="mt-0.5 text-[14px] font-medium text-content flex items-center gap-1">
       {plan.days[0]?.protein_gap_g > 15 ? (
         <>🟠 <span>{t('plan.confidenceLow')}</span></>
       ) : plan.days[0]?.protein_gap_g > 5 ? (
         <>🟡 <span>{t('plan.confidenceMedium')}</span></>
       ) : (
         <>🟢 <span>{t('plan.confidenceHigh')}</span></>
       )}
     </p>
   </div>
   ```

---

## 7. Top 10 Trust Fixes (File:Line) 🎯

*Each fix increases the member's belief in the numbers. Ordered by impact.*

| # | Fix | File:Line | Why It Compounds Credibility |
|---|-----|-----------|------------------------------|
| **1** | **Show calorie range as primary, not secondary** — `≈347 kcal (278–416)` in large text, not small muted | `ScanFoodModal.tsx:438-446` | First number member sees is honest; range becomes the mental model |
| **2** | **"Your freellm token, your credits" label** on every AI meter + scan modal + coach | `AIUsageMeter.tsx:39`, `ScanFoodModal.tsx:336`, `Coach.tsx:189` | Shifts mental model from "free AI" to "I own this resource" |
| **3** | **Macro ranges on scan items** — protein/carbs/fat show ±20% when confidence < 0.8 | `ScanFoodModal.tsx:536-546` | Stops false precision on derived values; consistency with calories |
| **4** | **AI food search confidence badges** — "72% confident" on each result | `Foods.tsx:337-346` | Member learns to trust high-confidence, verify low-confidence |
| **5** | **Coach reply grounding footer** — "Based on your 7-day logs, 150g protein target, 12-day streak" | `Coach.tsx:225-235` | Proves personalization isn't marketing copy |
| **6** | **Preference source + timestamp** — "Learned from coach Oct 15" on each tag | `PreferencesPanel.tsx:139-145` | Makes the learning loop visible and auditable |
| **7** | **Meal plan portion ranges** — "120g (±15%)" instead of "120g" | `MealCard.tsx:106-108` | Admits solver tolerance; matches scan honesty |
| **8** | **Refund toast on quota refund** — "1 estimate refunded (upstream failed)" | `AIUsageMeter.tsx` + scan/coach error paths | Proves "you never pay for broken AI" in real time |
| **9** | **Model badge on scan** — "Analyzed by Nemotron 3.5 VL" in scanning phase | `ScanFoodModal.tsx:425-428` | Transparency on which model; no black box |
| **10** | **Default target disclosure** — "2,000 kcal / 150g P (TDEE × 1.2, sedentary)" | `MealPlan.tsx:306-310`, `MacroTargetsModal.tsx` | Shows the assumption chain; member can judge quality |

---

## 8. Implementation Priority

### Week 1 — High Visibility, Low Effort
1. Fix #1: Primary range display in ScanFoodModal
2. Fix #2: "Your freellm token" label on AIUsageMeter
3. Fix #8: Refund toast (add `refunded` to quota type + toast trigger)
4. Fix #9: Model badge in scanning phase

### Week 2 — Medium Effort, High Compounding
5. Fix #3: Macro ranges on scan items
6. Fix #4: AI food search confidence badges (requires backend confidence pass-through)
7. Fix #6: Preference source timestamps (requires `0017_preferences.sql` update + API)

### Week 3 — Polish the Loop
8. Fix #5: Coach grounding footer
9. Fix #7: Meal plan portion ranges
10. Fix #10: Default target disclosure in MacroTargetsModal + MealPlan

---

## 9. Trust Audit Checklist for Future Features

*Apply to every new AI-facing feature:*

- [ ] **Range, not point** — Does the UI show a range/confidence for every AI number?
- [ ] **Source attribution** — Can the member tell AI vs DB vs manual?
- [ ] **Reversible before save** — Can they edit/undo before commit?
- [ ] **Quota transparency** — Does it show cost before and after?
- [ ] **Refund visibility** — Will they know if upstream failed and they weren't charged?
- [ ] **Preference injection** — Does it use learned prefs? Does it say so?
- [ ] **Model honesty** — Which model? What capability?
- [ ] **Failure honesty** — What happens on 429/502/504/empty? Is it explained?
- [ ] **Data ownership** — "Your token, your credits, your data" — is it visible?

---

## 10. Closing Thought

> **The moat is trust.** Not the food database. Not the streak algorithm. Not the coach prompt.
>
> Every time you show `≈347 (278–416)` instead of `347`, you compound credibility.
> Every time you say "your freellm token" instead of "AI estimates", you compound ownership.
> Every time you admit "protein gap: 12g" instead of forcing a fake hit, you compound honesty.
>
> **Ship the fixes. The trust compounds daily.**

---

*End of audit. Ready to implement fixes on your signal.*