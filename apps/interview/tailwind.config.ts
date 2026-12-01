import type { Config } from 'tailwindcss'
const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        accent: { 1: '#6366f1', 2: '#22d3ee' },
      },
      borderRadius: { '2xl': '20px' },
      animation: {
        'rise': 'rise 500ms cubic-bezier(0.22,1,0.36,1) both',
      },
    },
  },
  plugins: [],
}
export default config
