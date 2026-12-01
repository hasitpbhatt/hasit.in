with open('src/pages/Dashboard.tsx', 'r', encoding='utf-8') as f:
    lines = f.readlines()

# Convert to mutable list
lines = list(lines)

# 1. Remove ScanFoodModal import (line 12, idx 11)
# Keep EditLogModal
# Add DailyLogCard import after EditLogModal
new_lines = []
for i, line in enumerate(lines):
    if line.strip() == "import { ScanFoodModal } from '../components/food/ScanFoodModal'":
        # skip
        continue
    elif line.strip() == "import { EditLogModal } from '../components/EditLogModal'":
        new_lines.append(line)
        new_lines.append("import { DailyLogCard } from '../components/log/DailyLogCard'\n")
    else:
        new_lines.append(line)

lines = new_lines

# 2. Remove scanOpen and scanTierNotice state (lines 85-86, idx 84-85)
lines = [l for l in lines if l.strip() not in [
    "  const [scanOpen, setScanOpen] = useState(false)",
    "  const [scanTierNotice, setScanTierNotice] = useState(false)",
]]

# 3. Remove handleMealLogged function (starts with "  const handleMealLogged = ")
# It's from "  const handleMealLogged" to before "  const undoMeal"
# We detect start, then read until closing }
in_meal_logged = False
depth = 0
result = []
skip_mode = False
skip_undo = False
i = 0
while i < len(lines):
    line = lines[i]
    stripped = line.strip()
    if stripped == "const handleMealLogged = (meal: { calories: number; scanId: string }) => {":
        skip_mode = True
        i += 1
        continue
    if skip_mode:
        # count braces
        for ch in stripped:
            if ch == '{': depth += 1
            elif ch == '}': depth -= 1
        if depth == 0:
            skip_mode = False
            depth = 0
            # next line starts undoMeal
            # don't skip it, but also skip undoMeal
            if i < len(lines) and 'const undoMeal = ' in lines[i]:
                skip_undo = True
        i += 1
        continue
    if skip_undo:
        # skip undoMeal function
        for ch in stripped:
            if ch == '{': depth += 1
            elif ch == '}': depth -= 1
        if depth == 0:
            skip_undo = False
            depth = 0
        i += 1
        continue
    result.append(line)
    i += 1

lines = result

# 4. Replace hero buttons block
# Find and replace the two-button section
# Lines from "            <Link to=\"/log\"" through the scanTierNotice paragraph
hero_old = """            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
              <Link to="/log" className="block w-full sm:w-auto">
                <Button size="lg" className="w-full sm:w-auto">
                  <Icon name="plus-circle" size={18} />
                  {t('dash.logActivity')}
                </Button>
              </Link>
              <Button
                size="lg"
                variant="secondary"
                className="w-full sm:w-auto"
                onClick={() => {
                  if (entitlement && !entitlement.features.ai_tools) {
                    setScanTierNotice(true)
                    return
                  }
                  setScanOpen(true)
                }}
              >
                <Icon name="camera" size={18} />
                {t('dash.scanFood')}
              </Button>
              <Link
                to="/achievements"
                className="tap flex items-center justify-center text-[13px] text-muted transition-colors hover:text-content sm:justify-start"
              >
                {t('dash.viewBadges')}
                <Icon name="chevron-right" size={15} />
              </Link>
            </div>
            {(scanTierNotice || (entitlement !== null && !entitlement.features.ai_tools)) && (
              <p role="status" className="mt-2 max-w-md text-[12px] text-muted">
                {t('dash.plusHint')}
              </p>
            )}"""

hero_new = """            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
              <a href="#log-form" className="block w-full sm:w-auto">
                <Button size="lg" className="w-full sm:w-auto">
                  <Icon name="plus-circle" size={18} />
                  {t('dash.logActivity')}
                </Button>
              </a>
              <Link
                to="/achievements"
                className="tap flex items-center justify-center text-[13px] text-muted transition-colors hover:text-content sm:justify-start"
              >
                {t('dash.viewBadges')}
                <Icon name="chevron-right" size={15} />
              </Link>
            </div>"""

content = ''.join(lines)
content = content.replace(hero_old, hero_new)

# 5. Replace the Today's Entries card with DailyLogCard
# The card starts with "<Card>" containing dash.todayHeader and ends with </Card> before {newBadges
old_card = """      <Card>
        <div className="flex items-center justify-between px-4 py-3">
          <h2 className="font-semibold text-content">{t('dash.todayHeader')}</h2>
          <Link to="/log" className="text-accent hover:underline text-[13px]">{t('dash.logActivityLink')}</Link>
        </div>
        {logs === null ? (
          <div className="flex flex-col gap-2 px-4 pb-4">
            {loadError ? (
              <div className="py-6 text-center">
                <p className="text-[13px] text-muted">{t('dash.loadFailed')}</p>
                <Button variant="secondary" className="mt-3" onClick={() => void loadData()}>
                  {t('dash.tryAgain')}
                </Button>
              </div>
            ) : (
              [0, 1].map((i) => (
                <div key={i} className="h-12 animate-pulse rounded-lg bg-surface-2" />
              ))
            )}
          </div>
        ) : todayLogs.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-3xl" aria-hidden="true">🎯</p>
            <p className="mt-2 text-[13px] text-muted">{t('dash.emptyBody')}</p>
            <Link to="/log" className="btn-primary mt-4">{t('dash.logFirst')}</Link>
          </div>
        ) : (
          <div className="flex flex-col divide-y divide-line">
            {todayLogs.map((log) => {
              const meta = TYPE_META[log.type] ?? { label: log.type, icon: '•' }
              const summary = logSummary(log)
              return (
                <div key={log.id} className="flex items-center gap-3 px-4 py-3">
                  <span
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-base"
                    aria-hidden="true"
                  >
                    {meta.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium">{t(meta.label as import('../i18n/en').TranslationKey)}</p>
                    <p className="truncate text-[12px] text-muted">{log.activity || t('dash.noDetails')}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {summary && <span className="num text-[13px] text-muted">{summary}</span>}
                    <button
                      type="button"
                      onClick={() => setEditingLog(log)}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-[12px] text-muted transition-colors hover:bg-surface-2 hover:text-content"
                      aria-label={t('dash.editLog', { label: t(meta.label as import('../i18n/en').TranslationKey) })}
                    >
                      {t('log.edit')}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Card>"""

new_card = """      <div id="log-form">
        <DailyLogCard onChanged={() => void loadData()} />
      </div>"""

content = content.replace(old_card, new_card)

# 6. Remove ScanFoodModal bottom render
content = content.replace(
    """      <ScanFoodModal key={scanOpen ? 'open' : 'closed'} open={scanOpen} onClose={() => setScanOpen(false)} onLogged={handleMealLogged} />
""",
    ""
)

with open('src/pages/Dashboard.tsx', 'w', encoding='utf-8') as f:
    f.write(content)

print("done")
