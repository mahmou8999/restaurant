/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    screens: {
      // Mobile/tablet cutoff: below 800px = mobile layout,
      // 800px and up = desktop layout (unchanged).
      sm: '640px',
      md: '800px',
      lg: '1024px',
      xl: '1280px',
      '2xl': '1536px',
    },
    extend: {
      fontFamily: {
        sans: ['Cairo', 'Segoe UI', 'system-ui', 'sans-serif'],
      },
      colors: {
        // Brand = the restaurant logo's deep navy (#0c2a46). Primary
        // buttons, active nav, badges and links all use this scale.
        brand: {
          50: '#eef4f8',
          100: '#dce8f1',
          200: '#b9d0e2',
          300: '#8fb0c8',
          400: '#5b8dab',
          500: '#14507e',
          600: '#0c2a46',
          700: '#0a2338',
          800: '#081c2d',
          900: '#061524',
          950: '#04101c',
        },
        // Accent green = the logo's green (#0e7a52). Used for success
        // states and secondary highlights.
        success: {
          50: '#eefaf4',
          100: '#d8f2e6',
          200: '#b0e5cd',
          600: '#0e7a52',
          700: '#0a6444',
          800: '#084d35',
        },
        cream: '#faf7f1',
        sand: {
          DEFAULT: '#f3efe6',
          line: '#e9e2d3',
        },
        ink: '#242437',
      },
      boxShadow: {
        card: '0 1px 2px rgba(74, 58, 26, 0.05), 0 10px 28px -14px rgba(74, 58, 26, 0.18)',
        pop: '0 16px 40px -12px rgba(74, 58, 26, 0.22)',
      },
    },
  },
  plugins: [],
}
