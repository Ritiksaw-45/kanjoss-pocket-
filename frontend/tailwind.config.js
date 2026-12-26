/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        background: '#101426',
        surface: '#191F38',
        card: '#202743',
        primary: '#FF8737',
        'primary-soft': '#FFAA63',
        ink: '#F6F7FB',
        muted: '#A5AEC5',
        success: '#20B879',
        warning: '#F4B544',
        error: '#E76C6C',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
      },
      boxShadow: {
        card: '0 8px 30px rgba(6, 9, 22, 0.28)',
        glow: '0 6px 24px rgba(255, 135, 55, 0.24)',
      },
      borderRadius: {
        xl: '14px',
        '2xl': '18px',
      },
    },
  },
  plugins: [],
};
