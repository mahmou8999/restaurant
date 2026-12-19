// Tiny app-wide toast: any code can show a short message at the bottom
// of the screen without prop drilling. The <ToastHost /> component (in
// components/ui.jsx, mounted once in App) listens for the event.
export function showToast(text) {
  if (!text) return
  window.dispatchEvent(new CustomEvent('wassal-toast', { detail: { text } }))
}
