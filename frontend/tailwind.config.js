/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        background: '#EDF6F9',
        surface: '#FFFFFF',
        card: '#FFFFFF',
        primary: '#0E7490',
        'primary-soft': '#06B6D4',
        ink: '#0B2538',
        muted: '#4C6D80',
        success: '#0D9488',
        warning: '#D97706',
        error: '#E11D48',
        navy: '#082F49',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
      },
      boxShadow: {
        card: '0 8px 28px rgba(8, 47, 73, 0.07)',
        glow: '0 8px 22px rgba(8, 145, 178, 0.24)',
        wallet: '0 18px 40px rgba(8, 47, 73, 0.26)',
      },
      borderRadius: {
        xl: '14px',
        '2xl': '18px',
      },
    },
  },
  plugins: [],
};
