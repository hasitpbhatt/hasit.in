export type User = {
  id: string
  email: string
  username: string
  display_name: string | null
  avatar_url: string | null
  referral_code: string
  balance_credits: number
  role: 'user' | 'admin'
  tier: 'free' | 'pro' | 'enterprise'
  email_verified: number
  referred_by: string | null
  created_at: number
  updated_at: number
}

export type FitnessLog = {
  id: string
  user_id: string
  type: 'workout' | 'nutrition' | 'sleep' | 'water' | 'custom'
  recorded_at: string
  activity: string | null
  duration_min: number | null
  calories: number | null
  water_ml: number | null
  protein_g: number | null
  carbs_g: number | null
  fat_g: number | null
  sets: number | null
  reps: number | null
  weight: number | null
  hours: number | null
  quality: number | null
  label: string | null
  value: string | null
  note: string | null
  created_at: number
  updated_at: number
  date?: string
  scan_id?: string
  source?: string
}

export type FitnessGoal = {
  id: string
  user_id: string
  type: string
  target: number
  current: number
  period: string
  progress?: number
  period_start?: string
  unit?: string
  updated_at: number
  created_at: number
}

export type Streak = {
  user_id: string
  current_streak: number
  longest_streak: number
  last_checkin: string | null
  streak_freeze_used: number
  updated_at: number
}

export type Badge = {
  badge_code: string
  awarded_at: number
  name: string | null
  description: string | null
  icon: string | null
  rarity: string | null
}

export type LeaderboardEntry = {
  username: string
  avatar_url: string | null
  is_current_user: boolean
  workout_minutes: number
}

export type FitnessTier = 'free' | 'plus' | 'coach'
export type EntitlementStatus = 'active' | 'trial' | 'revoked' | 'expired'

export type FitnessEntitlement = {
  tier: FitnessTier
  tier_label: string
  status: EntitlementStatus
  is_active: boolean
  trial_ends_at: number | null
  ends_at: number | null
  note: string | null
  source: 'admin' | 'grant' | 'default'
  features: { ai_tools: boolean }
}

export type FitnessProfile = {
  timezone: string | null
  confirmed: boolean
  detected: string | null
  signedIn: boolean
  onboarded: boolean
  protein_target_g: number | null
}

export type MacroTargets = {
  calorie_target: number | null
  protein_target_g: number | null
  carbs_target_g: number | null
  fat_target_g: number | null
  fiber_target_g?: number | null
  water_target_ml?: number | null
  exercise_target_min?: number | null

  // Staple lock - daily staple portions that auto-fill
  staple_roti_count?: number | null
  staple_rice_cups?: number | null
  staple_other_g?: number | null
  staple_other_label?: string | null
}

export type StapleTargets = {
  roti_count: number
  rice_cups: number
  other_g: number
  other_label: string
}

export type MacroTotals = {
  calories: number
  protein_g: number
  carbs_g: number
  fat_g: number
}

export type Food = {
  id: string
  name: string
  brand: string | null
  category: string | null
  per_100g_calories: number
  per_100g_protein_g: number
  per_100g_carbs_g: number
  per_100g_fat_g: number
  default_portion_g: number
  portion_label: string | null
}

export type AppNotification = {
  id: string
  title: string
  body: string
  url: string | null
  sticky: number
  send_at: number
  sent_at: number | null
  viewed: number
  dismissed: number
}

export type AdminNotification = {
  id: string
  user_id: string | null
  title: string
  body: string
  url: string | null
  audience: 'all' | 'free' | 'pro' | 'enterprise' | 'test'
  status: 'draft' | 'scheduled' | 'sent' | 'cancelled'
  sticky: number
  send_at: number | null
  sent_at: number | null
  created_by: string
  created_at: number
  updated_at: number
  views: number
  dismissals: number
}

export type FoodOption = {
  name: string
  description: string
  portion_g: number
  calories: number
  protein_g: number
  carbs_g: number
  fat_g: number
  confidence: number
}

export type Measurement = {
  id: string
  user_id: string
  recorded_at: string
  weight_kg: number | null
  waist_cm: number | null
  hips_cm: number | null
  arms_cm: number | null
  note: string | null
  created_at: number
  updated_at: number
}

export type HabitKey = 'water' | 'protein' | 'sleep' | 'stretch'

export type HabitDay = {
  date: string
  water_ml: number
  protein_g: number
  sleep_hours: number
  stretch_min: number
}

export type HabitTargets = {
  water_ml: number
  protein_g: number
  sleep_hours: number
  stretch_min: number
}

export type HabitsResponse = {
  date: string
  days: HabitDay[]
  targets: HabitTargets
}

export type ScanItem = {
  name: string
  qty: number
  unit: string
  calories: number
  calories_low: number
  calories_high: number
  protein_g: number
  fat_g: number
  carbs_g: number
  confidence: number
}

export type ScanTotals = {
  calories: number
  calories_low: number
  calories_high: number
  protein_g: number
  fat_g: number
  carbs_g: number
}

export type ScanQuota = {
  used: number
  limit: number
  resetAt?: number
}

export type CoachMessage = {
  role: 'user' | 'assistant'
  content: string
}

export type ScanQuestion = {
  item_name?: string
  question: string
}

export type ScanResult = {
  scan_id: string
  description: string
  items: ScanItem[]
  totals: ScanTotals
  needs_clarification: boolean
  questions: ScanQuestion[]
  model: string
  quota?: ScanQuota
}

export type Exercise = {
  id: string
  user_id: string | null
  name: string
  muscle: string | null
  equipment: string | null
  is_custom?: boolean
  last_used_at?: string | null
  session_count?: number
}

export type WorkoutSet = {
  id?: string
  set_number?: number
  reps: number | null
  weight: number | null
  rpe?: number | null
  est_1rm?: number | null
}

export type WorkoutExercise = {
  id?: string
  exercise_id: string
  name: string
  muscle?: string | null
  equipment?: string | null
  position?: number
  volume_kg?: number
  sets: WorkoutSet[]
}

export type WorkoutSession = {
  id: string
  user_id: string
  recorded_at: string
  log_id: string | null
  routine_id: string | null
  title: string | null
  duration_min: number | null
  note: string | null
  created_at: number
  updated_at: number
  exercises: WorkoutExercise[]
  totals?: { sets: number; volume_kg: number }
}

export type RoutineItem = {
  routine_id?: string
  position?: number
  exercise_id: string
  name: string
  muscle?: string | null
  equipment?: string | null
  target_sets: number | null
  target_reps: number | null
}

export type Routine = {
  id: string
  user_id: string | null
  name: string
  is_custom?: boolean
  items: RoutineItem[]
}

export type ExerciseStats = {
  exercise: Exercise
  prs: {
    total_sets: number
    total_sessions: number
    max_weight: number | null
    best_est_1rm: number | null
    best_session_volume_kg: number | null
    last_date: string | null
  }
  history: {
    session_id: string
    date: string
    title: string | null
    duration_min: number | null
    top_weight: number | null
    volume_kg: number
    est_1rm: number | null
    sets: WorkoutSet[]
  }[]
}

export type WorkoutStats = {
  days: number
  since: string
  totals: { sessions: number; sets: number; volume_kg: number }
  exercises: {
    exercise_id: string
    name: string
    muscle: string | null
    equipment: string | null
    sessions: number
    sets: number
    volume_kg: number
    max_weight: number | null
    best_est_1rm: number | null
    last_date: string | null
  }[]
}

export type Preferences = {
  diets: string[]
  allergens: string[]
  avoid: string[]
  likes: string[]
  notes: string
  source: string
  updated_at: number
}
