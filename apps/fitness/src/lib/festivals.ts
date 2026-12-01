// Indian Festival Calendar & Protocols
// Auto-detects festivals, provides modified meal plans, and coaching protocols

export type FestivalName =
  | 'diwali'
  | 'holi'
  | 'navratri'
  | 'pongal'
  | 'onam'
  | 'durga_puja'
  | 'ganesh_chaturthi'
  | 'janmashtami'
  | 'raksha_bandhan'
  | 'karva_chauth'
  | 'baisakhi'
  | 'lohri'
  | 'uttarayan'
  | 'eid_al_fitr'
  | 'eid_al_adha'
  | 'christmas'

export type FestivalType = 'feast' | 'fast' | 'mixed'

export interface FestivalDay {
  name: FestivalName
  date: Date
  type: FestivalType
  durationDays: number
  region?: string[] // e.g., ['gujarat', 'maharashtra'] for Uttarayan
  description: string
  protocol: FestivalProtocol
}

export interface FestivalProtocol {
  // For fast days
  allowedFoods?: string[]
  restrictedFoods?: string[]
  mealPattern?: 'full_fast' | 'falahar' | 'one_meal_evening' | 'normal'
  hydrationEmphasis?: boolean
  
  // For feast days
  feastGuidance?: string
  portionStrategy?: 'plate_method' | 'protein_first' | 'mindful_eating'
  recoveryPlan?: RecoveryStep[]
  
  // General
  coachMessage?: string
  tips?: string[]
}

export interface RecoveryStep {
  day: number // 1, 2, 3...
  action: string
  rationale: string
}

// 2026 Festival Dates (India)
// Note: Many festivals follow lunar calendar - dates vary by year
const FESTIVALS_2026: Omit<FestivalDay, 'date'>[] = [
  {
    name: 'lohri',
    type: 'feast',
    durationDays: 1,
    region: ['punjab', 'haryana', 'delhi', 'himachal'],
    description: 'Punjabi harvest festival with bonfire, rewri, gajak, peanuts',
    protocol: {
      feastGuidance: 'Enjoy the bonfire treats mindfully. Rewri/gajak are dense - 3 pieces = ~150 kcal.',
      portionStrategy: 'protein_first',
      recoveryPlan: [
        { day: 1, action: 'Extra 15 min walk + 500ml water', rationale: 'Clear sugar spike, aid digestion' },
        { day: 2, action: 'Protein-rich breakfast, light dinner', rationale: 'Reset insulin sensitivity' },
      ],
      tips: ['Pre-eat protein before bonfire', 'Share rewri/gajak portions', 'Stay hydrated with water/chaas'],
    },
  },
  {
    name: 'uttarayan',
    type: 'feast',
    durationDays: 2,
    region: ['gujarat', 'maharashtra', 'rajasthan'],
    description: 'Kite festival with undhiyu, jalebi, chikki, khichdi',
    protocol: {
      feastGuidance: 'Undhiyu is veggie-rich but oil-heavy. Jalebi/chikki are sugar bombs.',
      portionStrategy: 'plate_method',
      recoveryPlan: [
        { day: 1, action: 'Morning walk 30 min + light breakfast (sprouts + curd)', rationale: 'Glycogen depletion' },
        { day: 2, action: 'Normal protein, reduce carbs by 30g', rationale: 'Insulin reset' },
      ],
      tips: ['Undhiyu: ask for less oil', 'Chikki: 1 piece = 80 kcal, budget 2 max', 'Fly kites = NEAT movement!'],
    },
  },
  {
    name: 'pongal',
    type: 'feast',
    durationDays: 4,
    region: ['tamil_nadu', 'kerala', 'karnataka', 'andhra', 'telangana'],
    description: 'Tamil harvest festival - sweet pongal, ven pongal, vada, payasam',
    protocol: {
      feastGuidance: 'Sweet pongal (jaggery+rice+moong) = carb dense. Ven pongal = lighter.',
      portionStrategy: 'mindful_eating',
      recoveryPlan: [
        { day: 1, action: 'Skip rice at dinner, double veg + dal', rationale: 'Carb balance' },
        { day: 2, action: 'Intermittent fast 14:10 if comfortable', rationale: 'Insulin reset' },
        { day: 3, action: 'Resistance training + high protein', rationale: 'Partition nutrients to muscle' },
      ],
      tips: ['Sweet pongal: ½ cup portion', 'Ven pongal > sweet pongal', 'Coconut chutney: 1 tbsp max'],
    },
  },
  {
    name: 'holi',
    type: 'feast',
    durationDays: 2,
    region: ['all'],
    description: 'Festival of colors - gujiya, thandai, puran poli, bhang',
    protocol: {
      feastGuidance: 'Gujiya (fried, maida+khoya) = 250 kcal each. Thandai often has sugar+bhang.',
      portionStrategy: 'protein_first',
      recoveryPlan: [
        { day: 1, action: '3L water + electrolytes (colors dehydrate)', rationale: 'Rehydration' },
        { day: 2, action: 'High protein, low carb, 45 min walk', rationale: 'Metabolic reset' },
      ],
      tips: ['Baked gujiya > fried', 'Thandai: skim milk, less sugar', 'Play colors = cardio!'],
    },
  },
  {
    name: 'ganesh_chaturthi',
    type: 'mixed',
    durationDays: 10,
    region: ['maharashtra', 'goa', 'gujarat', 'karnataka'],
    description: '10-day festival - modak daily, feast on visarjan day',
    protocol: {
      allowedFoods: ['modak (steamed)', 'fruit', 'dairy', 'nuts', 'sabudana'],
      restrictedFoods: ['fried', 'onion', 'garlic', 'alcohol'],
      feastGuidance: 'Modak (steamed) = ~100 kcal. Visarjan feast = treat day.',
      portionStrategy: 'mindful_eating',
      recoveryPlan: [
        { day: 1, action: 'Next day: protein + veg focus, skip rice', rationale: 'Modak carb load' },
      ],
      tips: ['Steamed modak (ukadiche) > fried', 'Daily modak = budget 1/day', 'Visarjan walk = steps'],
    },
  },
  {
    name: 'janmashtami',
    type: 'fast',
    durationDays: 1,
    region: ['all'],
    description: 'Krishna birthday - fast till midnight, then feast (panjiri, kheer, makhan)',
    protocol: {
      mealPattern: 'one_meal_evening',
      allowedFoods: ['fruit', 'milk', 'curd', 'nuts', 'sabudana', 'kuttu', 'singhara', 'rajgira', 'makhana'],
      restrictedFoods: ['grains', 'legumes', 'onion', 'garlic', 'salt (some)'],
      hydrationEmphasis: true,
      feastGuidance: 'Midnight feast: panjiri (nutrient dense), kheer (moderate), makhan (fat).',
      tips: ['Break fast with protein (curd/nuts) first', 'Hydrate through the day', 'Panjiri = good protein/fat'],
    },
  },
  {
    name: 'navratri',
    type: 'fast',
    durationDays: 9,
    region: ['all'], // Gujarat/West most intense
    description: '9 nights - fasting patterns vary: full fast, falahar, or one meal',
    protocol: {
      mealPattern: 'falahar',
      allowedFoods: ['kuttu', 'singhara', 'samak', 'rajgira', 'makhana', 'fruit', 'dairy', 'nuts', 'vegetables (no onion/garlic)', 'sendha namak'],
      restrictedFoods: ['grains (wheat, rice)', 'legumes', 'onion', 'garlic', 'regular salt', 'alcohol', 'processed'],
      hydrationEmphasis: true,
      coachMessage: 'Navratri fasting can be a metabolic reset. Prioritize protein (paneer, curd, nuts, seeds) and hydration. Avoid fried sabudana vada - choose roti/khichdi instead.',
      recoveryPlan: [
        { day: 1, action: 'Day 10 (Navami): protein-first plate, 30 min walk', rationale: 'Break fast gently' },
        { day: 2, action: 'Resume normal macros, add fermented foods', rationale: 'Gut health after restricted diet' },
        { day: 3, action: 'Resistance training', rationale: 'Muscle retention after 9 days lower protein' },
      ],
      tips: ['Kuttu/rajgira rotla > puri', 'Samak khichdi + moong = complete protein', 'Makhana kheer (low sugar) for sweet craving', 'Coconut water daily for electrolytes'],
    },
  },
  {
    name: 'durga_puja',
    type: 'feast',
    durationDays: 5,
    region: ['west_bengal', 'assam', 'odisha', 'tripura', 'bihar', 'jharkhand'],
    description: 'Bengali biggest festival - bhog (khichuri, labra), fish, mutton, mishti',
    protocol: {
      feastGuidance: 'Bhog khichuri+labra = balanced. Fish daily. Mutton kosha = oil heavy. Mishti doi/sandesh daily.',
      portionStrategy: 'plate_method',
      recoveryPlan: [
        { day: 1, action: 'Morning walk 30 min, light breakfast (sprouts)', rationale: 'Clear previous day' },
        { day: 2, action: 'Fish steamed/paturi only, skip fried', rationale: 'Protein without oil' },
        { day: 3, action: 'Vegetarian day + resistance training', rationale: 'Digestive reset' },
      ],
      tips: ['Ilish bhapa/paturi > jhol/kosha', 'Mishti doi: 50g portion', 'Roshogolla: 1/day max', 'Bhog: eat protein first, rice last'],
    },
  },
  {
    name: 'onam',
    type: 'feast',
    durationDays: 4,
    region: ['kerala'],
    description: 'Kerala harvest - sadya (26+ items on banana leaf), payasam, chips',
    protocol: {
      feastGuidance: 'Sadya = balanced (rice, sambar, avial, thoran, curd, pickle, payasam). Coconut oil throughout.',
      portionStrategy: 'mindful_eating',
      recoveryPlan: [
        { day: 1, action: 'Light dinner (curd rice + veg), 30 min walk', rationale: 'Sadya is lunch-heavy' },
        { day: 2, action: 'High protein, low fat, intermittent fast 14:10', rationale: 'Coconut oil load' },
      ],
      tips: ['Sadya: take small portions of each', 'Avial/thoran = veggie gold', 'Payasam: ½ cup', 'Banana leaf = portion control'],
    },
  },
  {
    name: 'karva_chauth',
    type: 'fast',
    durationDays: 1,
    region: ['north'],
    description: 'Married women fast sunrise to moonrise - no water/food',
    protocol: {
      mealPattern: 'full_fast',
      hydrationEmphasis: true,
      coachMessage: 'Full dry fast is stressful. If health permits, sip water. Break fast with protein + hydration first.',
      recoveryPlan: [
        { day: 1, action: 'Break fast: water → protein (curd/nuts) → complex carb', rationale: 'Gentle refeed' },
        { day: 2, action: 'Normal eating, extra hydration', rationale: 'Recover from dehydration' },
      ],
      tips: ['Sargi (pre-dawn): protein + complex carb + water', 'Break fast: milk/curd first, then food', 'Listen to body - health > ritual'],
    },
  },
  {
    name: 'diwali',
    type: 'feast',
    durationDays: 5,
    region: ['all'],
    description: 'Festival of lights - sweets, snacks, family feasts, card parties',
    protocol: {
      feastGuidance: 'Laddoo, barfi, gulab jamun, chakli, namkeen, heavy dinners. 5 days of caloric surplus.',
      portionStrategy: 'protein_first',
      recoveryPlan: [
        { day: 1, action: '3L water, 45 min walk, protein at every meal', rationale: 'Flush sodium/sugar' },
        { day: 2, action: 'Reduce carbs 40g, add 20g protein', rationale: 'Insulin sensitivity' },
        { day: 3, action: 'Intermittent fast 16:8 + resistance training', rationale: 'Metabolic flexibility' },
      ],
      tips: ['Pre-party: protein shake + salad', 'Sweet budget: 2 pieces/day, log before eating', 'Chakli/namkeen: baked > fried', 'Alcohol: alternate with water, set limit'],
    },
  },
  {
    name: 'baisakhi',
    type: 'feast',
    durationDays: 1,
    region: ['punjab', 'haryana'],
    description: 'Punjabi new year/harvest - kadhi chawal, meethe chawal, lassi, bhangra',
    protocol: {
      feastGuidance: 'Kadhi pakora (fried), meethe chawal (sweet rice), heavy lassi. Celebration meals.',
      portionStrategy: 'plate_method',
      recoveryPlan: [
        { day: 1, action: 'Walk 30 min, light dinner (dal + roti)', rationale: 'Balance heavy lunch' },
      ],
      tips: ['Kadhi: less pakora, more besan curry', 'Lassi: thin, less sugar', 'Bhangra = serious cardio!'],
    },
  },
  {
    name: 'raksha_bandhan',
    type: 'feast',
    durationDays: 1,
    region: ['north', 'west', 'central'],
    description: 'Sibling festival - sweets exchange, family lunch',
    protocol: {
      feastGuidance: 'Mithai boxes, family feast. Moderate surplus day.',
      portionStrategy: 'mindful_eating',
      tips: ['Share mithai boxes', 'Gift dry fruits > sweets'],
    },
  },
  {
    name: 'eid_al_fitr',
    type: 'feast',
    durationDays: 3,
    region: ['all'],
    description: 'End of Ramadan - sheer khurma, biryani, kebabs, seviyan',
    protocol: {
      feastGuidance: 'Post-fast feasting. Sheer khurma (milk+vermicelli+nuts+dates) = calorie dense.',
      portionStrategy: 'protein_first',
      recoveryPlan: [
        { day: 1, action: 'Hydrate heavily, light protein breakfast', rationale: 'Post-Ramadan refeed' },
        { day: 2, action: 'Normal macros, walk after meals', rationale: 'Glucose management' },
      ],
      tips: ['Sheer khurma: ½ cup', 'Biryani: more meat, less rice', 'Dates = natural sugar, 3-4 max'],
    },
  },
  {
    name: 'eid_al_adha',
    type: 'feast',
    durationDays: 4,
    region: ['all'],
    description: 'Festival of sacrifice - mutton/qurbani meat, biryani, korma',
    protocol: {
      feastGuidance: 'High protein (mutton) but high fat (korma, biryani oil). Organ meats nutrient dense.',
      portionStrategy: 'plate_method',
      recoveryPlan: [
        { day: 1, action: 'Trim visible fat, grill > fry', rationale: 'Reduce added fat' },
        { day: 2, action: 'Lean cuts only, double veg', rationale: 'Balance' },
      ],
      tips: ['Lean cuts: leg, loin', 'Remove skin/fat before cooking', 'Organ meats: liver = iron bomb'],
    },
  },
  {
    name: 'christmas',
    type: 'feast',
    durationDays: 2,
    region: ['all'],
    description: 'Christmas - cake, wine, roast, plum pudding, cookies',
    protocol: {
      feastGuidance: 'Plum cake (alcohol+fruit+nuts), wine, heavy roast dinner.',
      portionStrategy: 'mindful_eating',
      tips: ['Cake: 1 slice (30g)', 'Wine: 1-2 glasses, alternate water', 'Roast: lean meat, roast veg'],
    },
  },
]

// Cache for computed festival dates per year
const festivalDateCache = new Map<number, FestivalDay[]>()

/** Get all festivals for a given year with computed dates */
export function getFestivalsForYear(year: number): FestivalDay[] {
  if (festivalDateCache.has(year)) {
    return festivalDateCache.get(year)!
  }

  const festivals: FestivalDay[] = FESTIVALS_2026.map((f) => ({
    ...f,
    date: computeFestivalDate(f.name, year),
  }))

  festivalDateCache.set(year, festivals)
  return festivals
}

/** Compute festival date for a given year (simplified - real implementation would use lunar calendar) */
function computeFestivalDate(name: FestivalName, year: number): Date {
  // Fixed Gregorian dates (approximate for 2026)
  const fixedDates: Record<FestivalName, { month: number; day: number }> = {
    lohri: { month: 0, day: 13 }, // Jan 13
    uttarayan: { month: 0, day: 14 }, // Jan 14
    pongal: { month: 0, day: 14 }, // Jan 14-17
    holi: { month: 2, day: 3 }, // Mar 3, 2026
    ganesh_chaturthi: { month: 8, day: 14 }, // Sep 14, 2026
    janmashtami: { month: 7, day: 28 }, // Aug 28, 2026
    navratri: { month: 9, day: 18 }, // Oct 18, 2026 (Sharad Navratri start)
    durga_puja: { month: 9, day: 24 }, // Oct 24-28, 2026
    onam: { month: 8, day: 28 }, // Sep 28, 2026
    karva_chauth: { month: 9, day: 8 }, // Oct 8, 2026
    diwali: { month: 10, day: 8 }, // Nov 8, 2026
    baisakhi: { month: 3, day: 14 }, // Apr 14
    raksha_bandhan: { month: 7, day: 19 }, // Aug 19, 2026
    eid_al_fitr: { month: 2, day: 20 }, // Mar 20, 2026 (approx)
    eid_al_adha: { month: 5, day: 27 }, // Jun 27, 2026 (approx)
    christmas: { month: 11, day: 25 }, // Dec 25
  }

  const fd = fixedDates[name]
  if (!fd) return new Date(year, 0, 1)
  
  return new Date(year, fd.month, fd.day)
}

/** Check if a date falls within any festival period (±2 days buffer) */
export function getActiveFestival(date: Date = new Date(), region?: string): FestivalDay | null {
  const year = date.getFullYear()
  const festivals = getFestivalsForYear(year)
  
  for (const festival of festivals) {
    // Region filter
    if (region && festival.region && !festival.region.includes(region.toLowerCase())) {
      continue
    }
    
    const festivalStart = new Date(festival.date)
    const festivalEnd = new Date(festival.date)
    festivalEnd.setDate(festivalEnd.getDate() + festival.durationDays - 1)
    
    // Add 2-day buffer before and after
    const bufferStart = new Date(festivalStart)
    bufferStart.setDate(bufferStart.getDate() - 2)
    const bufferEnd = new Date(festivalEnd)
    bufferEnd.setDate(bufferEnd.getDate() + 2)
    
    if (date >= bufferStart && date <= bufferEnd) {
      return festival
    }
  }
  
  return null
}

/** Get all active festivals for a date range (e.g., next 7 days) */
export function getUpcomingFestivals(days: number = 14, region?: string): FestivalDay[] {
  const today = new Date()
  const result: FestivalDay[] = []
  
  for (let i = 0; i < days; i++) {
    const checkDate = new Date(today)
    checkDate.setDate(today.getDate() + i)
    const festival = getActiveFestival(checkDate, region)
    if (festival && !result.find(f => f.name === festival.name)) {
      result.push(festival)
    }
  }
  
  return result
}

/** Get festival protocol for a specific day (handles multi-day festivals) */
export function getFestivalProtocolForDate(date: Date, region?: string): FestivalProtocol | null {
  const festival = getActiveFestival(date, region)
  if (!festival) return null
  
  // For multi-day festivals, could customize per day
  // For now, return the base protocol
  return festival.protocol
}

/** Check if today is a festival day (for UI banner) */
export function isFestivalToday(region?: string): boolean {
  return getActiveFestival(new Date(), region) !== null
}

/** Get festival banner message for UI */
export function getFestivalBanner(region?: string): { festival: FestivalDay; message: string } | null {
  const festival = getActiveFestival(new Date(), region)
  if (!festival) return null
  
  const daysLeft = Math.ceil((festival.date.getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24)) + festival.durationDays
  
  let message = ''
  if (daysLeft > festival.durationDays) {
    message = `${festival.description} starts in ${daysLeft - festival.durationDays} day${daysLeft - festival.durationDays > 1 ? 's' : ''}.`
  } else if (daysLeft > 0) {
    message = `${festival.description} - Day ${festival.durationDays - daysLeft + 1} of ${festival.durationDays}.`
  } else {
    message = `${festival.description} ends today.`
  }
  
  return { festival, message }
}

/** Get region from user profile (for personalized festivals) */
export function getUserRegion(profile: { state?: string; city?: string; country?: string }): string | undefined {
  if (!profile.state && !profile.city) return undefined
  
  const stateRegionMap: Record<string, string> = {
    'gujarat': 'gujarat',
    'maharashtra': 'maharashtra',
    'punjab': 'punjab',
    'haryana': 'haryana',
    'delhi': 'delhi',
    'tamil nadu': 'tamil_nadu',
    'kerala': 'kerala',
    'karnataka': 'karnataka',
    'andhra pradesh': 'andhra',
    'telangana': 'telangana',
    'west bengal': 'west_bengal',
    'odisha': 'odisha',
    'assam': 'assam',
    'uttar pradesh': 'north',
    'bihar': 'north',
    'rajasthan': 'rajasthan',
    'madhya pradesh': 'central',
    'himachal pradesh': 'punjab',
    'uttarakhand': 'north',
  }
  
  const state = (profile.state || '').toLowerCase()
  return stateRegionMap[state]
}

/** Festival-aware meal plan adjustments */
export function getFestivalMealAdjustments(festival: FestivalDay): string[] {
  const adjustments: string[] = []
  const protocol = festival.protocol
  
  if (protocol.allowedFoods) {
    adjustments.push(`Allowed: ${protocol.allowedFoods.join(', ')}`)
  }
  if (protocol.restrictedFoods) {
    adjustments.push(`Avoid: ${protocol.restrictedFoods.join(', ')}`)
  }
  if (protocol.mealPattern && protocol.mealPattern !== 'normal') {
    const patternLabels: Record<string, string> = {
      full_fast: 'Full fast (water only)',
      falahar: 'Falahar (fruits, dairy, nuts, specific grains)',
      one_meal_evening: 'One meal after sunset',
    }
    adjustments.push(`Pattern: ${patternLabels[protocol.mealPattern] ?? protocol.mealPattern}`)
  }
  if (protocol.tips) {
    adjustments.push(...protocol.tips.map(t => `Tip: ${t}`))
  }
  
  return adjustments
}