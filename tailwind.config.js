export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        // Només el titular de benvinguda (src/index.css). La resta de l'app fa servir la lletra del sistema.
        titular: ['"Fraunces Titular"', '"Fraunces Titular Reserva"', 'Georgia', '"Noto Serif"', 'serif'],
        // La segona línia, manuscrita. Si Satisfy no arriba, la primera lletra del titular (mai la cursiva del sistema).
        'titular-ma': ['"Satisfy Titular"', '"Fraunces Titular"', 'Georgia', 'serif'],
      },
      // Avís «Carregant…» del mapa de vent i de temperatura (radar/MapLoadingNotice.tsx): entra un cop i, mentre
      // carrega, un tros de l'escala de colors recorre la barra. Només transform i opacitat, i només mentre es veu.
      keyframes: {
        'map-loading-in': {
          from: { opacity: '0', transform: 'translateY(-4px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'map-loading-sweep': {
          from: { transform: 'translateX(-100%)' },
          to: { transform: 'translateX(250%)' },
        },
      },
      animation: {
        'map-loading-in': 'map-loading-in 200ms ease-out both',
        'map-loading-sweep': 'map-loading-sweep 1.4s ease-in-out infinite',
      },
    },
  },
  plugins: [],
}