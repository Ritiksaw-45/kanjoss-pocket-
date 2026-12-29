/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        background: '#F3F6FB',
        surface: '#FFFFFF',
        card: '#FFFFFF',
        primary: '#5B4CE6',
        'primary-soft': '#7B5CFA',
        ink: '#14244A',
        muted: '#5D6C89',
        success: '#12996B',
        warning: '#D4880A',
        error: '#D94A5E',
        navy: '#0F1D3F',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
      },
      boxShadow: {
        card: '0 8px 28px rgba(20, 36, 74, 0.06)',
        glow: '0 8px 22px rgba(91, 76, 230, 0.22)',
        wallet: '0 18px 40px rgba(15, 29, 63, 0.22)',
      },
      borderRadius: {
        xl: '14px',
        '2xl': '18px',
      },
    },
  },
  plugins: [],
};
