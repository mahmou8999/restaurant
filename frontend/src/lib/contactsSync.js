import { Capacitor } from '@capacitor/core'
import { Contacts } from '@capacitor-community/contacts'
import api, { payloadOf } from './api'
import { showToast } from './toast'

// Phone-contacts sync (Android app only).
//
// Reads the phone's contacts with the owner's permission and sends
// {name, phone} pairs to the backend: a number already in the system
// gets the name it is saved under on the phone, and a new number is
// added as a customer. On the website there are no phone contacts to
// read, so everything here is a no-op and the UI explains that sync
// works from the Android app.

export const contactsSyncAvailable = () => Capacitor.isNativePlatform()

const PROMPTED_KEY = 'contacts_sync_prompted'
let syncing = false

async function readPhoneContacts() {
  const { contacts } = await Contacts.getContacts({
    projection: { name: true, phones: true },
  })
  const rows = []
  for (const contact of contacts || []) {
    const name = contact?.name?.display || ''
    for (const phone of contact?.phones || []) {
      if (phone?.number) rows.push({ name, phone: phone.number })
    }
  }
  return rows
}

async function runSync() {
  const rows = await readPhoneContacts()
  if (rows.length === 0) return { created: 0, updated: 0, skipped: 0 }
  const res = await api.post('/customers/sync-contacts', { contacts: rows })
  return payloadOf(res)
}

/**
 * Manual sync (the Customers-page button): always asks for permission
 * when needed. Returns the backend counts, or throws with an Arabic
 * message the caller can show.
 */
export async function syncContactsNow() {
  if (!contactsSyncAvailable()) {
    throw new Error('مزامنة جهات الاتصال تعمل من تطبيق الأندرويد فقط.')
  }
  if (syncing) return null
  syncing = true
  try {
    let perm = await Contacts.checkPermissions()
    if (perm.contacts !== 'granted' && perm.contacts !== 'limited') {
      perm = await Contacts.requestPermissions()
    }
    localStorage.setItem(PROMPTED_KEY, '1')
    if (perm.contacts !== 'granted' && perm.contacts !== 'limited') {
      throw new Error('إذن جهات الاتصال مرفوض — اسمح للتطبيق بالوصول لجهات الاتصال من إعدادات الموبايل وحاول تاني.')
    }
    return await runSync()
  } finally {
    syncing = false
  }
}

/**
 * Automatic sync on app open (after login). Asks for permission only
 * the very first time; after that it syncs silently when permission is
 * granted and stays quiet when it is not. A small toast reports what
 * changed — and only when something actually changed.
 */
export async function autoSyncContacts() {
  if (!contactsSyncAvailable() || syncing) return
  syncing = true
  try {
    let perm = await Contacts.checkPermissions()
    if (perm.contacts !== 'granted' && perm.contacts !== 'limited') {
      if (localStorage.getItem(PROMPTED_KEY)) return
      localStorage.setItem(PROMPTED_KEY, '1')
      perm = await Contacts.requestPermissions()
      if (perm.contacts !== 'granted' && perm.contacts !== 'limited') return
    }
    const counts = await runSync()
    if (counts && (counts.created > 0 || counts.updated > 0)) {
      showToast(
        `تمت مزامنة جهات الاتصال: أُضيف ${counts.created} عميل، وحُدّث اسم ${counts.updated}.`,
      )
    }
  } catch (err) {
    // Auto-sync must never break the app or nag on every open.
    console.warn('[contacts] auto sync failed', err?.message || err)
  } finally {
    syncing = false
  }
}
