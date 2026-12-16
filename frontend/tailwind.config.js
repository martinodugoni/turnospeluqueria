/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        barber: {
          950: '#020817',
          900: '#0f172a',
          800: '#111827',
          700: '#1f2937',
          600: '#334155',
          500: '#f59e0b',
          400: '#fbbf24',
        },
      },
    },
  },
  plugins: [],
};
