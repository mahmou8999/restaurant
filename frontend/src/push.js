import { Capacitor } from '@capacitor/core'
import { PushNotifications } from '@capacitor/push-notifications'
import api from './lib/api'

// Push notifications (FCM) for the Android app.
//
// - Only runs inside the native app (Capacitor). On the website it does
//   nothing — the web build has no FCM and must keep working as now.
// - After login we ask for permission, register with FCM, and send the
//   device token to the backend so the server can push a notification
//   whenever a customer messages.
// - A foreground notification needs no extra handling: the Conversations
//   page already refreshes via its ping and shows the unread badge.
// - Tapping a notification opens that customer's chat (deep link via
//   ?customer=<id>, handled by the Conversations page).

let started = false

async function sendTokenToServer(token) {
  try {
    await api.post('/device-tokens', { token, platform: 'android' })
  } catch (err) {
    // A failed token upload must never break the app — the token is
    // re-sent on the next app start / token refresh.
    console.warn('[push] could not send device token to server', err?.message || err)
  }
}

export function initPush() {
  if (started) return
  started = true

  // Web build: no native push support — stay silent.
  if (!Capacitor.isNativePlatform()) return

  PushNotifications.addListener('registration', (token) => {
    if (token?.value) sendTokenToServer(token.value)
  })

  // A refreshed token arrives through the same event, so it is re-sent.
  PushNotifications.addListener('registrationError', (err) => {
    console.warn('[push] registration error', err?.error || err)
  })

  // Foreground: the app is already open — the unread badge / ping shows
  // the new message, so nothing extra is needed here.
  PushNotifications.addListener('pushNotificationReceived', () => {})

  // Background / closed: the user tapped the notification — open the chat.
  PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
    const customerId = action?.notification?.data?.customer_id
    if (!customerId) return
    window.location.assign(`/conversations?customer=${customerId}`)
  })

  PushNotifications.requestPermissions()
    .then((result) => {
      if (result?.receive === 'granted') {
        return PushNotifications.register()
      }
      return null
    })
    .catch((err) => {
      console.warn('[push] permission/register failed', err?.message || err)
    })
}
