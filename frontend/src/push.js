import { Capacitor } from '@capacitor/core'
import { PushNotifications } from '@capacitor/push-notifications'
import { LocalNotifications } from '@capacitor/local-notifications'
import api from './lib/api'

// Push notifications (FCM) for the Android app.
//
// - Only runs inside the native app (Capacitor). On the website it does
//   nothing — the web build has no FCM and must keep working as now.
// - After login we ask for permission, register with FCM, and send the
//   device token to the backend so the server can push a notification
//   whenever a customer messages.
// - Background / closed app: Android shows the FCM notification itself;
//   tapping it opens that customer's chat (?customer=<id>).
// - Foreground (app open, e.g. left on the dashboard): Android does NOT
//   display the FCM notification, so we show a local notification with
//   the customer name + preview and sound, on a high-importance channel
//   (heads-up banner, like WhatsApp). It is suppressed only when the
//   user is already viewing that customer's chat.
// - Each customer's notification has its own id, so a newer message
//   replaces the older tray entry, and opening the chat clears it.

let started = false

// The customer whose chat is on screen right now (set by the
// Conversations page). Foreground notifications for him are suppressed
// — the message is already visible in the open chat.
let activeChatCustomerId = null

export function setActiveChatCustomer(customerId) {
  const id = Number(customerId)
  activeChatCustomerId = Number.isFinite(id) && id > 0 ? id : null
}

// One tray entry per customer. The offset keeps these ids distinct from
// any future local notifications.
const notificationIdFor = (customerId) => 1000000 + Number(customerId)

const CHANNEL_ID = 'wassal_messages'

async function ensureChannel() {
  try {
    await LocalNotifications.createChannel({
      id: CHANNEL_ID,
      name: 'رسائل العملاء',
      description: 'إشعارات رسائل العملاء الجديدة على واتساب',
      // High importance = heads-up banner + sound while the app is open.
      importance: 5,
      visibility: 1,
      vibration: true,
      // Bundled in the app's res/raw; without a channel sound Android
      // shows the banner silently.
      sound: 'wassal_message.wav',
    })
  } catch (err) {
    console.warn('[push] could not create notification channel', err?.message || err)
  }
}

/**
 * Clear a customer's tray notifications — called when his chat opens
 * and the message is seen, like WhatsApp. Covers the local
 * notifications this app posted while in the foreground. (Notifications
 * Android posted itself from FCM while the app was closed are
 * dismissed by Android when tapped; there is no API to clear those
 * per customer from inside the app.)
 */
export async function clearCustomerNotifications(customerId) {
  if (!Capacitor.isNativePlatform()) return
  const id = Number(customerId)
  if (!Number.isFinite(id) || id <= 0) return
  const notificationId = notificationIdFor(id)
  try {
    await LocalNotifications.cancel({ notifications: [{ id: notificationId }] })
  } catch {
    // Nothing pending — fine.
  }
  try {
    await LocalNotifications.removeDeliveredNotificationsById({ ids: [notificationId] })
  } catch {
    // Nothing delivered — fine.
  }
}

async function showForegroundNotification(notification) {
  const data = notification?.data || {}
  const customerId = Number(data.customer_id)
  // Already looking at this customer's chat: the ping refresh shows the
  // message in place, an extra banner would only get in the way.
  if (customerId && customerId === activeChatCustomerId) return

  const title = notification?.title || data.title || 'وِصال'
  const body = notification?.body || data.body || 'رسالة جديدة'
  try {
    await LocalNotifications.schedule({
      notifications: [
        {
          id: customerId ? notificationIdFor(customerId) : Math.floor(Date.now() / 1000),
          title,
          body,
          channelId: CHANNEL_ID,
          autoCancel: true,
          extra: { customer_id: data.customer_id || null },
        },
      ],
    })
  } catch (err) {
    console.warn('[push] foreground notification failed', err?.message || err)
  }
}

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

  ensureChannel()

  PushNotifications.addListener('registration', (token) => {
    if (token?.value) sendTokenToServer(token.value)
  })

  // A refreshed token arrives through the same event, so it is re-sent.
  PushNotifications.addListener('registrationError', (err) => {
    console.warn('[push] registration error', err?.error || err)
  })

  // Foreground: Android hides the FCM notification while the app is
  // open, so show our own (unless that chat is already on screen).
  PushNotifications.addListener('pushNotificationReceived', (notification) => {
    showForegroundNotification(notification)
  })

  // Background / closed: the user tapped the FCM notification.
  PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
    const customerId = action?.notification?.data?.customer_id
    if (!customerId) return
    window.location.assign(`/conversations?customer=${customerId}`)
  })

  // Foreground local notification tapped: open that customer's chat.
  LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
    const customerId = action?.notification?.extra?.customer_id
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
