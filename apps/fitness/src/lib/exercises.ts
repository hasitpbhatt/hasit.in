// Shared exercise constants and helpers for the workout builder and the
// Exercises page. The global library itself is seeded by migration 023;
// these constants cover muscle/equipment pickers and the offline fallback
// templates used when the library cannot be loaded.

export const MUSCLE_GROUPS = [
  'chest',
  'back',
  'legs',
  'shoulders',
  'arms',
  'core',
  'cardio',
  'mobility',
  'other',
] as const

export const EQUIPMENT_OPTIONS = [
  'barbell',
  'dumbbell',
  'cable',
  'machine',
  'bodyweight',
  'none',
  'other',
] as const

export function muscleLabel(muscle: string | null | undefined): string {
  if (!muscle) return 'Other'
  return muscle.charAt(0).toUpperCase() + muscle.slice(1)
}

export function formatKg(value: number | null | undefined): string {
  if (value == null) return '—'
  return `${Number.isInteger(value) ? value.toLocaleString('en-US') : value.toLocaleString('en-US', { maximumFractionDigits: 1 })} kg`
}

export function formatVolume(kg: number | null | undefined): string {
  if (kg == null) return '—'
  if (kg >= 1000) return `${(kg / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })}k kg`
  return `${Math.round(kg).toLocaleString('en-US')} kg`
}

export type WorkoutTemplate = {
  name: string
  durationMin: number | null
  activity: string
  /** Exercise names (resolved against the library, created as custom if new). */
  exerciseNames: string[]
}

/**
 * Fallback templates shown when the routines API is unavailable (offline or
 * before migration 023). When the API is up, the seeded global routines
 * serve the same role with stable exercise ids.
 */
export const WORKOUT_TEMPLATES: WorkoutTemplate[] = [
  {
    name: 'Full body',
    durationMin: 45,
    activity: 'Full body workout',
    exerciseNames: ['Squat', 'Bench press', 'Barbell row', 'Plank'],
  },
  {
    name: 'Push day',
    durationMin: 45,
    activity: 'Push day',
    exerciseNames: ['Bench press', 'Overhead press', 'Incline dumbbell press', 'Lateral raise', 'Tricep pushdown'],
  },
  {
    name: 'Pull day',
    durationMin: 45,
    activity: 'Pull day',
    exerciseNames: ['Deadlift', 'Lat pulldown', 'Seated cable row', 'Bicep curl'],
  },
  {
    name: 'Legs day',
    durationMin: 50,
    activity: 'Legs day',
    exerciseNames: ['Squat', 'Romanian deadlift', 'Leg press', 'Leg curl', 'Calf raise'],
  },
  {
    name: 'Quick strength',
    durationMin: 20,
    activity: 'Quick strength session',
    exerciseNames: ['Push-up', 'Lunge', 'Plank'],
  },
]
