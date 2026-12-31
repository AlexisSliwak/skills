// Keep a static module graph so loaded controls still work after a phone
// loses Wi-Fi. A change to a screen needn't invalidate the libraries.
export default {
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/') && /\.[cm]?js(?:\?|$)/.test(id)) return 'libraries'
          if (/\/(server|src)\/[^/]+\.js$/.test(id)) return 'journey'
        },
      },
    },
  },
}
