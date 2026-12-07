/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './index.tsx',
    './App.tsx',
    './components/**/*.{ts,tsx}',
    './services/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Outfit', 'sans-serif'],
        display: ['Barlow Condensed', 'sans-serif'],
        serif: ['Instrument Serif', 'Georgia', 'serif'],
      },
      colors: {
        primary: '#84cc16',
        dark: {
          950: '#020617',
          900: '#0f172a',
          800: '#1e293b',
        },
      },
      backgroundImage: {
        'gradient-radial': 'radial-gradient(var(--tw-gradient-stops))',
        'lime-glow':
          'conic-gradient(from 180deg at 50% 50%, #84cc1620 0deg, #00000000 360deg)',
      },
    },
  },
  plugins: [],
};
