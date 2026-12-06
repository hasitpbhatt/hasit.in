/**
 * A token colour that supports Tailwind's opacity modifier.
 *
 * The palette is a set of raw CSS variables, so `bg-loss/10` used to be
 * dropped from the build entirely - every tinted error, success and warning
 * surface in the app rendered with no background and no border. Mixing the
 * variable with `color-mix` keeps the runtime theming (and the print
 * stylesheet) working while making the alpha modifier real.
 */
const token = (variable) => ({ opacityValue }) => {
  // Tailwind passes the modifier as a number for most utilities but as the
  // string '1' for text colours, and omits it entirely when there is no
  // modifier. Anything that is not a usable alpha falls back to the plain
  // variable.
  const alpha = typeof opacityValue === 'number' ? opacityValue : Number(opacityValue)
  if (!Number.isFinite(alpha) || alpha >= 1) return `var(${variable})`
  return `color-mix(in srgb, var(${variable}) ${Math.round(alpha * 100)}%, transparent)`
}

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
         bg: token('--fitness-bg'),
         surface: token('--fitness-surface'),
         'surface-2': token('--fitness-surface-2'),
         'surface-3': token('--fitness-surface-3'),
         line: token('--fitness-border'),
         content: token('--fitness-text'),
         muted: token('--fitness-text-muted'),
        accent: {
           DEFAULT: token('--fitness-accent'),
           hover: token('--fitness-accent-hover'),
           fg: token('--fitness-accent-fg'),
        },
         gain: token('--fitness-green'),
         loss: token('--fitness-red'),
         warn: token('--fitness-amber'),
      },
      fontFamily: {
        // The stack is defined once, in /theme.css, so every app renders in the
        // same face and a change lands everywhere at the same time.
        sans: ['var(--font-ui)'],
        mono: ['var(--font-mono)'],
      },
      fontSize: {
        base: ['13px', '1.55'],
      },
    },
  },
  plugins: [],
}
