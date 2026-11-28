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
        brand: {
          50: '#f1efff',
          100: '#e4e0ff',
          200: '#c9c2ff',
          300: '#a89dff',
          400: '#8a7cf5',
          500: '#6b5ce7',
          600: '#5747d5',
          700: '#4a3ac2',
          800: '#3d31a0',
          900: '#332a80',
          950: '#2d2a6b',
        },
        success: {
          50: '#eefaf4',
          100: '#d8f2e6',
          200: '#b0e5cd',
          600: '#28a879',
          700: '#1e8a63',
          800: '#176b4d',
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
