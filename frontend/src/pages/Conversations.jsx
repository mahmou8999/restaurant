import { Fragment, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { FileOpener } from '@capacitor-community/file-opener'
import { FiAlertCircle, FiAlertTriangle, FiArrowDown, FiArrowRight, FiCamera, FiCheck, FiCheckCircle, FiCopy, FiCornerUpLeft, FiEdit, FiExternalLink, FiFile, FiImage, FiMapPin, FiMic, FiMoreHorizontal, FiPaperclip, FiPause, FiPhone, FiPlay, FiRefreshCw, FiShare, FiSlash, FiTrash, FiTrash2, FiUser, FiX } from 'react-icons/fi'
import api, { errorMessage, listOf, payloadOf } from '../lib/api'
import { clearCustomerNotifications, setActiveChatCustomer } from '../push'
import { showToast } from '../lib/toast'
import { formatTime } from '../lib/format'
import { Alert, Button, EmptyState, Input, LoadingState, Modal, Spinner, Textarea } from '../components/ui'

// A file's extension from its MIME type (the server sends the real type;
// the fallback covers old messages stored without one).
const EXT_BY_MIME = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.oasis.opendocument.text': 'odt',
  'application/vnd.oasis.opendocument.spreadsheet': 'ods',
  'application/vnd.oasis.opendocument.presentation': 'odp',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/zip': 'zip',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
}

const MIME_BY_EXT = Object.fromEntries(Object.entries(EXT_BY_MIME).map(([m, e]) => [e, m]))

// The file's real name, in priority order: the name stored by the
// backend (outbound original name / inbound Meta filename), the message
// body when it already is a filename, otherwise a generated name with
// the right extension so the phone picks the right app to open it.
function documentFileName(message, mimeType) {
  const stored = message.meta_payload?.filename || message.meta_payload?.document?.filename
  if (stored) return stored
  if (message.body && /\.[a-z0-9]{2,5}$/i.test(message.body)) return message.body
  const ext = EXT_BY_MIME[mimeType] || 'bin'
  return `ملف.${ext}`
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      const dataUrl = reader.result || ''
      resolve(String(dataUrl).split(',')[1] || '')
    }
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

// Open a document the way a phone user expects: in the system's own
// viewer (PDF reader, Excel, ...). Inside the app the file is written to
// the cache and handed to the default app; on the web it opens in a new
// tab, where the browser previews it (PDF) or downloads it.
async function openDocument(message, blob, mimeType) {
  const fileName = documentFileName(message, mimeType)
  const url = window.URL.createObjectURL(blob)
  if (!Capacitor.isNativePlatform()) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  const base64 = await blobToBase64(blob)
  const saved = await Filesystem.writeFile({
    path: fileName,
    data: base64,
    directory: Directory.Cache,
  })
  await FileOpener.open({
    filePath: saved.uri,
    contentType: mimeType || MIME_BY_EXT[fileName.split('.').pop()?.toLowerCase()] || 'application/octet-stream',
  })
}

function VoiceNote({ messageId, label, localUrl, selfChat }) {
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const audioRef = useRef(null)
  const ownedUrlRef = useRef(null)

  // Stop playback and release a fetched blob URL on unmount. A localUrl
  // (optimistic just-sent recording) is owned by the sender, not us.
  useEffect(() => {
    return () => {
      if (audioRef.current) audioRef.current.pause()
      if (ownedUrlRef.current) window.URL.revokeObjectURL(ownedUrlRef.current)
    }
  }, [])

  const play = async () => {
    if (playing && audioRef.current) {
      audioRef.current.pause()
      setPlaying(false)
      return
    }
    setLoading(true)
    setError(false)
    try {
      let url = localUrl
      if (!url) {
        const res = await api.get(selfChat ? `/self-chat/media/${messageId}` : `/media/${messageId}`, { responseType: 'blob' })
        url = window.URL.createObjectURL(res.data)
        ownedUrlRef.current = url
      }
      const audio = new Audio(url)
      audioRef.current = audio
      audio.onended = () => setPlaying(false)
      await audio.play()
      setPlaying(true)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }

  return (
    <button
      onClick={play}
      className="inline-flex items-center gap-2 rounded-full bg-white/70 px-3 py-1.5 text-sm font-bold text-stone-700 ring-1 ring-stone-200 hover:bg-white"
    >
      {loading ? (
        <Spinner className="h-4 w-4" />
      ) : playing ? (
        <>
          <FiPause size={15} /> إيقاف
        </>
      ) : (
        <>
          <FiPlay size={15} /> تشغيل
        </>
      )}
      <span>{label || 'رسالة صوتية'}</span>
      {error && <span className="text-red-600">تعذر التشغيل</span>}
    </button>
  )
}

// Generic labels the backend stores as the message body for media messages
// (no real caption). A real caption is shown under the media; a generic
// label is not.
const GENERIC_LABELS = new Set(['صورة', 'فيديو', 'ملف', 'رسالة وسائط', 'رسالة صوتية'])

// Reaction emojis offered in the per-message menu (same set WhatsApp shows).
const REACT_EMOJIS = ['❤️', '👍', '😂', '😮', '😢', '🙏']

// meta_payload is an object (or null); parse defensively if it ever arrives
// as a JSON string.
const metaPayload = (message) => {
  const raw = message?.meta_payload
  if (!raw) return {}
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw)
    } catch {
      return {}
    }
  }
  return raw
}

// Media files live under /media for WhatsApp messages and under
// /self-chat/media for my-chat messages (different tables/ids).
const mediaUrlFor = (message) =>
  metaPayload(message).self_chat ? `/self-chat/media/${message.id}` : `/media/${message.id}`

// WhatsApp-style avatar: the real profile photo cannot be fetched through
// the Meta Cloud API (there is no endpoint for customer photos), so show the
// first letter of the display name on a stable colour picked from the
// customer id. A phone-only name ("+966...") has no letter, so it falls back
// to a user icon — like WhatsApp's generic avatar.
const AVATAR_COLORS = [
  'bg-[#0c2a46]',
  'bg-[#0ea5a4]',
  'bg-[#d97706]',
  'bg-[#db2777]',
  'bg-[#0284c7]',
  'bg-[#65a30d]',
  'bg-[#7c3aed]',
  'bg-[#ea580c]',
]

function CustomerAvatar({ name, id, size = 'md' }) {
  const clean = (name || '').replace(/^@/, '').trim()
  const first = clean.charAt(0)
  const isLetter = /[A-Za-z\u0600-\u06FF]/.test(first)
  const color = AVATAR_COLORS[Math.abs(id || 0) % AVATAR_COLORS.length]
  const sizeClass =
    size === 'sm' ? 'h-9 w-9 text-sm' : size === 'lg' ? 'h-20 w-20 text-3xl' : 'h-10 w-10 text-base'
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-full font-bold text-white ${color} ${sizeClass}`}
      aria-hidden="true"
    >
      {isLetter ? first.toUpperCase() : <FiUser size={size === 'sm' ? 16 : size === 'lg' ? 36 : 18} />}
    </span>
  )
}

// Fetch a stored media file as a blob (same pattern as VoiceNote) and render
// it by type: image/sticker as a clickable image, video with controls,
// document as a download row.
function MediaAttachment({ message }) {
  const [url, setUrl] = useState(message.localUrl || null)
  const [blob, setBlob] = useState(null)
  const [mimeType, setMimeType] = useState('')
  const [loading, setLoading] = useState(!message.localUrl)
  const [failed, setFailed] = useState(false)
  const [opening, setOpening] = useState(false)
  const [openError, setOpenError] = useState('')

  useEffect(() => {
    // Optimistic (just-sent) media: preview the local file directly.
    if (message.localUrl) {
      setUrl(message.localUrl)
      setLoading(false)
      return
    }
    let alive = true
    let objectUrl = null
    const load = async () => {
      setLoading(true)
      setFailed(false)
      try {
        const res = await api.get(mediaUrlFor(message), { responseType: 'blob' })
        objectUrl = window.URL.createObjectURL(res.data)
        if (alive) {
          setUrl(objectUrl)
          setBlob(res.data)
          setMimeType(res.data.type || '')
        }
      } catch {
        if (alive) setFailed(true)
      } finally {
        if (alive) setLoading(false)
      }
    }
    load()
    return () => {
      alive = false
      if (objectUrl) window.URL.revokeObjectURL(objectUrl)
    }
  }, [message.id, message.localUrl])

  if (loading) {
    return (
      <span className="inline-flex items-center gap-2 py-1 text-stone-500">
        <Spinner className="h-4 w-4" /> جارٍ تحميل الوسائط...
      </span>
    )
  }
  if (failed || !url) {
    return <p className="text-stone-500">تعذّر تحميل الوسائط</p>
  }
  if (message.type === 'video') {
    return <video controls src={url} preload="metadata" className="max-w-full rounded-xl" />
  }
  if (message.type === 'document') {
    const label = documentFileName(message, mimeType)
    const open = async () => {
      if (!blob || opening) return
      setOpening(true)
      setOpenError('')
      try {
        await openDocument(message, blob, mimeType)
      } catch {
        setOpenError('تعذّر فتح الملف — جرّب تحميله وفتحه من جهازك.')
      } finally {
        setOpening(false)
      }
    }
    return (
      <span className="flex flex-col gap-1">
        <span className="flex items-center gap-2 rounded-xl bg-white/70 px-3 py-2 ring-1 ring-stone-200">
          <FiFile size={18} className="shrink-0 text-stone-500" />
          <span className="min-w-0 flex-1 truncate font-bold text-stone-700">{label}</span>
          <button
            type="button"
            onClick={open}
            disabled={opening}
            className="flex shrink-0 items-center gap-1 font-bold text-brand-700 hover:underline disabled:opacity-50"
          >
            {opening ? <Spinner className="h-4 w-4" /> : <FiExternalLink size={15} />}
            فتح
          </button>
          <a href={url} download={label} className="shrink-0 font-bold text-brand-700 hover:underline">
            تحميل
          </a>
        </span>
        {openError && <span className="text-xs text-red-600">{openError}</span>}
      </span>
    )
  }
  // image + sticker
  return (
    <a href={url} target="_blank" rel="noreferrer">
      <img src={url} alt={message.body || 'صورة'} className="max-w-full rounded-xl" />
    </a>
  )
}

function LocationCard({ location }) {
  if (!location) return null
  const { latitude, longitude, name, address } = location
  return (
    <div className="rounded-xl bg-white/70 p-2.5 text-stone-800 ring-1 ring-stone-200">
      <p className="flex items-center gap-1.5 font-bold">
        <FiMapPin size={15} className="shrink-0 text-red-500" /> {name || 'موقع'}
      </p>
      {address && <p className="mt-0.5 text-xs text-stone-600">{address}</p>}
      <p className="mt-0.5 text-xs text-stone-500" dir="ltr">
        {latitude}, {longitude}
      </p>
      <a
        href={`https://www.google.com/maps?q=${latitude},${longitude}`}
        target="_blank"
        rel="noreferrer"
        className="mt-1 inline-block text-xs font-bold text-brand-700 hover:underline"
      >
        فتح في خرائط جوجل
      </a>
    </div>
  )
}

// A contact card (sent or received): name + phone, tappable to call.
// The contact comes from meta_payload.contact (name, phone, username).
function ContactCard({ contact }) {
  if (!contact) return null
  const name = contact.name || 'جهة اتصال'
  const phone = contact.phone || null
  const username = contact.username || null
  const initial = name.replace(/^@/, '').trim().charAt(0)
  return (
    <div className="flex items-center gap-3 rounded-xl bg-white/70 px-3 py-2.5 ring-1 ring-stone-200">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-500 text-base font-bold text-white">
        {initial || <FiUser size={18} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-bold text-stone-900">{name}</p>
        {phone && (
          <a href={`tel:${phone}`} className="block truncate text-sm text-brand-700 hover:underline" dir="ltr">
            {phone}
          </a>
        )}
        {username && !phone && (
          <p className="truncate text-sm text-stone-600" dir="ltr">
            @{username}
          </p>
        )}
      </div>
      {phone && (
        <a
          href={`tel:${phone}`}
          className="shrink-0 rounded-full bg-brand-50 p-2.5 text-brand-700 hover:bg-brand-100"
          aria-label="اتصال"
        >
          <FiPhone size={16} />
        </a>
      )}
    </div>
  )
}

// WhatsApp-style status ticks for an outbound message: single tick =
// sent, double gray = delivered, double blue = read, red mark = failed.
// Used in the bubble footer and before the list's last-message preview.
function StatusTicks({ status, size = 13 }) {
  if (status === 'failed') {
    return <FiAlertCircle size={size} className="shrink-0 text-red-500" aria-label="فشل الإرسال" />
  }
  if (status === 'read') {
    return (
      <span className="flex shrink-0 items-center text-sky-500" aria-label="تمت القراءة">
        <FiCheck size={size} />
        <FiCheck size={size} className="-ms-1.5" />
      </span>
    )
  }
  if (status === 'delivered') {
    return (
      <span className="flex shrink-0 items-center" aria-label="تم التسليم">
        <FiCheck size={size} />
        <FiCheck size={size} className="-ms-1.5" />
      </span>
    )
  }
  return <FiCheck size={size} className="shrink-0" aria-label="تم الإرسال" />
}

// Day separators in the chat, like WhatsApp: a pill with "النهارده" /
// "امبارح" / the date whenever the calendar day changes between
// messages. Day boundaries are the viewer's local timezone — the same
// basis the message times are displayed in.
const dayKey = (value) => {
  const d = new Date(value)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

const dayLabel = (value) => {
  const d = new Date(value)
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (dayKey(d) === dayKey(today)) return 'اليوم'
  if (dayKey(d) === dayKey(yesterday)) return 'أمس'
  return d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' })
}

// Everything inside one chat bubble: forwarded label, quoted reply,
// media/location/text content, caption, time + read ticks + edited label.
function MessageContent({ message }) {
  const mp = metaPayload(message)
  const out = message.direction === 'out'
  const quoted = mp.context?.quoted_body
  const showCaption = message.body && !GENERIC_LABELS.has(message.body)
  return (
    <>
      {mp.forwarded && (
        <span className="mb-1 flex items-center gap-1 text-[11px] text-stone-500">
          <FiShare size={11} /> تمت إعادة التوجيه
        </span>
      )}
      {quoted && (
        <div className="mb-1.5 rounded-lg border-s-2 border-brand-600 bg-black/5 px-2.5 py-1.5 text-xs text-stone-600">
          <p className="line-clamp-2 whitespace-pre-wrap">{quoted}</p>
        </div>
      )}
      {mp.header_text && (
        <p className="mb-1 font-extrabold text-stone-900">{mp.header_text}</p>
      )}
      {message.type === 'template' && (message.media_type === 'image' || message.media_type === 'video') ? (
        <>
          <MediaAttachment message={{ ...message, type: message.media_type }} />
          {message.body && (
            <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-stone-800">{message.body}</p>
          )}
        </>
      ) : message.type === 'contact' ? (
        <ContactCard contact={mp.contact} />
      ) : message.type === 'audio' ? (
        <VoiceNote messageId={message.id} label={message.body} localUrl={message.localUrl} selfChat={!!mp.self_chat} />
      ) : message.type === 'image' || message.type === 'video' || message.type === 'document' || message.type === 'sticker' ? (
        <>
          <MediaAttachment message={message} />
          {showCaption && message.type !== 'document' && (
            <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-stone-800">{message.body}</p>
          )}
        </>
      ) : message.type === 'location' ? (
        <>
          <LocationCard location={mp.location} />
          {showCaption && (
            <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-stone-800">{message.body}</p>
          )}
        </>
      ) : (
        <p className="whitespace-pre-wrap leading-relaxed text-stone-800">{message.body}</p>
      )}
      <p className="mt-1 flex items-center gap-0.5 text-left text-[11px] text-stone-500" dir="ltr">
        {formatTime(message.created_at)}
        {mp.edited && <span className="ms-1">• تم التعديل</span>}
        {out && (
          <span className="ms-1 flex items-center">
            <StatusTicks status={message.status} />
          </span>
        )}
      </p>
    </>
  )
}

// Fullscreen in-app camera, closest to WhatsApp: tap the shutter for a
// photo, press and hold it to record a video (max 60s), then preview and
// send through the normal media flow. If the camera cannot be opened
// inside the app, the parent falls back to the phone camera input.
function CameraCapture({ open, onClose, onCapture, onFallback }) {
  const [facingMode, setFacingMode] = useState('environment')
  const [stream, setStream] = useState(null)
  const [captured, setCaptured] = useState(null)
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [starting, setStarting] = useState(false)
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const recorderRef = useRef(null)
  const chunksRef = useRef([])
  const pressRef = useRef(null)
  const holdTimerRef = useRef(null)
  const elapsedTimerRef = useRef(null)
  const maxTimerRef = useRef(null)
  const recordStartedRef = useRef(0)
  const discardRecordingRef = useRef(false)
  const capturedUrlRef = useRef(null)
  const startGenerationRef = useRef(0)
  const openRef = useRef(open)
  openRef.current = open

  const clearTimers = () => {
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current)
    if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current)
    if (maxTimerRef.current) clearTimeout(maxTimerRef.current)
    holdTimerRef.current = null
    elapsedTimerRef.current = null
    maxTimerRef.current = null
  }

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    setStream(null)
  }

  const discardCaptured = () => {
    if (capturedUrlRef.current) window.URL.revokeObjectURL(capturedUrlRef.current)
    capturedUrlRef.current = null
    setCaptured(null)
  }

  const startCamera = async (mode) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      onFallback()
      return
    }
    const generation = ++startGenerationRef.current
    setStarting(true)
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: mode },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: true,
      })
      if (generation !== startGenerationRef.current || !openRef.current) {
        nextStream.getTracks().forEach((track) => track.stop())
        return
      }
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = nextStream
      setStream(nextStream)
      setFacingMode(mode)
    } catch {
      if (generation === startGenerationRef.current && openRef.current) onFallback()
    } finally {
      if (generation === startGenerationRef.current) setStarting(false)
    }
  }

  useEffect(() => {
    if (!open) return undefined
    discardCaptured()
    setElapsed(0)
    setRecording(false)
    startCamera('environment')
    return () => {
      startGenerationRef.current += 1
      clearTimers()
      discardRecordingRef.current = true
      if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
      if (capturedUrlRef.current) window.URL.revokeObjectURL(capturedUrlRef.current)
      capturedUrlRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    if (!stream || captured || !videoRef.current) return
    videoRef.current.srcObject = stream
    videoRef.current.play().catch(() => {})
  }, [stream, captured])

  const closeCamera = () => {
    clearTimers()
    discardRecordingRef.current = true
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    stopTracks()
    discardCaptured()
    setRecording(false)
    onClose()
  }

  const flipCamera = () => {
    if (recording || starting || captured) return
    const nextMode = facingMode === 'environment' ? 'user' : 'environment'
    stopTracks()
    startCamera(nextMode)
  }

  const capturePhoto = () => {
    const video = videoRef.current
    if (!video || !video.videoWidth || !video.videoHeight) return
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    if (facingMode === 'user') {
      ctx.translate(canvas.width, 0)
      ctx.scale(-1, 1)
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          showToast('تعذّر التقاط الصورة، حاول مرة أخرى.')
          return
        }
        const file = new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' })
        const url = window.URL.createObjectURL(file)
        capturedUrlRef.current = url
        stopTracks()
        setCaptured({ file, url, kind: 'image' })
      },
      'image/jpeg',
      0.9,
    )
  }

  const finishRecording = () => {
    clearTimers()
    setRecording(false)
    if (discardRecordingRef.current) {
      discardRecordingRef.current = false
      chunksRef.current = []
      return
    }
    const mimeType = recorderRef.current?.mimeType || chunksRef.current[0]?.type || 'video/webm'
    const cleanMime = mimeType.split(';')[0]
    const blob = new Blob(chunksRef.current, { type: cleanMime })
    chunksRef.current = []
    if (!blob.size) {
      showToast('تعذّر تسجيل الفيديو، حاول مرة أخرى.')
      return
    }
    const extension = cleanMime === 'video/mp4' ? 'mp4' : 'webm'
    const file = new File([blob], `camera-${Date.now()}.${extension}`, { type: cleanMime })
    const url = window.URL.createObjectURL(file)
    capturedUrlRef.current = url
    stopTracks()
    setCaptured({ file, url, kind: 'video' })
  }

  const stopRecording = () => {
    if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current)
    if (maxTimerRef.current) clearTimeout(maxTimerRef.current)
    elapsedTimerRef.current = null
    maxTimerRef.current = null
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
  }

  const startRecording = () => {
    if (!streamRef.current || recording) return
    if (typeof MediaRecorder === 'undefined') {
      showToast('تسجيل الفيديو غير مدعوم على هذا الجهاز.')
      return
    }
    const mimeType = ['video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find((type) =>
      MediaRecorder.isTypeSupported(type),
    )
    const options = {
      ...(mimeType ? { mimeType } : {}),
      // ~2.1 Mbps total keeps a full 60s clip under Meta's 16MB limit.
      videoBitsPerSecond: 2_000_000,
      audioBitsPerSecond: 128_000,
    }
    let recorder
    try {
      recorder = new MediaRecorder(streamRef.current, options)
    } catch {
      try {
        recorder = new MediaRecorder(streamRef.current, mimeType ? { mimeType } : undefined)
      } catch {
        showToast('تعذّر بدء تسجيل الفيديو على هذا الجهاز.')
        return
      }
    }
    chunksRef.current = []
    discardRecordingRef.current = false
    recorderRef.current = recorder
    recorder.ondataavailable = (event) => {
      if (event.data?.size) chunksRef.current.push(event.data)
    }
    recorder.onstop = finishRecording
    recorder.start(250)
    recordStartedRef.current = Date.now()
    setElapsed(0)
    setRecording(true)
    elapsedTimerRef.current = setInterval(() => {
      setElapsed(Math.min(60, (Date.now() - recordStartedRef.current) / 1000))
    }, 100)
    maxTimerRef.current = setTimeout(stopRecording, 60_000)
  }

  const shutterDown = (event) => {
    event.preventDefault()
    if (captured || starting || !streamRef.current) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    pressRef.current = { holding: false }
    holdTimerRef.current = setTimeout(() => {
      if (pressRef.current) pressRef.current.holding = true
      startRecording()
    }, 350)
  }

  const shutterUp = (event) => {
    event.preventDefault()
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current)
    holdTimerRef.current = null
    const press = pressRef.current
    pressRef.current = null
    if (!press) return
    if (press.holding || recording) stopRecording()
    else capturePhoto()
  }

  const shutterCancel = () => {
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current)
    holdTimerRef.current = null
    pressRef.current = null
    if (recording) stopRecording()
  }

  const retake = () => {
    discardCaptured()
    setElapsed(0)
    startCamera(facingMode)
  }

  const sendCaptured = () => {
    if (!captured) return
    const file = captured.file
    discardCaptured()
    stopTracks()
    onCapture(file)
    onClose()
  }

  if (!open) return null

  const elapsedText = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(Math.floor(elapsed % 60)).padStart(2, '0')}`

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-black text-white" role="dialog" aria-label="الكاميرا">
      <div className="absolute inset-x-0 top-0 z-20 h-1 bg-white/20">
        <div
          className="h-full bg-red-500 transition-[width] duration-100"
          style={{ width: `${Math.min(100, (elapsed / 60) * 100)}%` }}
        />
      </div>
      <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between p-4 pt-5">
        <button
          type="button"
          onClick={closeCamera}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-black/50 ring-1 ring-white/30"
          aria-label="إغلاق الكاميرا"
        >
          <FiX size={22} />
        </button>
        {recording ? (
          <span className="flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5 text-sm font-bold" dir="ltr">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
            {elapsedText}
          </span>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={flipCamera}
          disabled={recording || starting || !!captured}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-black/50 ring-1 ring-white/30 disabled:opacity-40"
          aria-label="قلب الكاميرا"
          title="قلب الكاميرا"
        >
          <FiRefreshCw size={20} />
        </button>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {captured ? (
          captured.kind === 'image' ? (
            <img src={captured.url} alt="الصورة الملتقطة" className="h-full w-full object-contain" />
          ) : (
            <video src={captured.url} controls autoPlay playsInline className="h-full w-full object-contain" />
          )
        ) : (
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className={`h-full w-full object-cover ${facingMode === 'user' ? '-scale-x-100' : ''}`}
          />
        )}
        {starting && !captured && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 text-sm font-bold">
            <Spinner className="h-8 w-8" />
            جارٍ فتح الكاميرا...
          </div>
        )}
      </div>

      <div className="shrink-0 px-5 pb-7 pt-4">
        {captured ? (
          <div className="mx-auto flex max-w-md items-center justify-between gap-3">
            <button
              type="button"
              onClick={retake}
              className="flex items-center gap-2 rounded-full bg-white/15 px-5 py-3 font-bold ring-1 ring-white/30"
            >
              <FiRefreshCw size={18} /> إعادة
            </button>
            <button
              type="button"
              onClick={sendCaptured}
              className="flex items-center gap-2 rounded-full bg-brand-600 px-7 py-3 font-bold text-white"
            >
              <FiCheck size={19} /> إرسال
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <button
              type="button"
              onPointerDown={shutterDown}
              onPointerUp={shutterUp}
              onPointerCancel={shutterCancel}
              onContextMenu={(event) => event.preventDefault()}
              disabled={starting || !stream}
              className="flex h-20 w-20 touch-none select-none items-center justify-center rounded-full border-4 border-white bg-black/30 disabled:opacity-50"
              aria-label="اضغط للصورة، واضغط مطولاً للفيديو"
            >
              <span
                className={`block transition-all ${
                  recording ? 'h-8 w-8 rounded-lg bg-red-500' : 'h-16 w-16 rounded-full bg-white'
                }`}
              />
            </button>
            <p className="text-center text-sm font-bold text-white/90">
              اضغط للصورة، واضغط مطولاً للفيديو
            </p>
          </div>
        )}
      </div>
    </div>
  )
}

export default function Conversations() {
  const [customers, setCustomers] = useState([])
  const [activeId, setActiveId] = useState(null)
  // My chat (محادثتي) — the owner's private notes to himself. It is a
  // virtual chat (id 'self'): its messages live only in this system and
  // are never sent through WhatsApp, so they are always free and always
  // sendable. The header, send bar and menus branch on isSelfChat.
  const SELF_CHAT_ID = 'self'
  const SELF_CHAT_CUSTOMER = { id: 'self', name: 'محادثتي', phone: null, username: null, blocked: false }
  const isSelfChat = activeId === SELF_CHAT_ID
  const messagesUrl = (chatId) =>
    chatId === SELF_CHAT_ID ? '/self-chat/messages' : `/conversations/${chatId}/messages`
  // Last my-chat message, for the pinned list entry's preview.
  const [selfLast, setSelfLast] = useState(null)
  const refreshSelfLast = async () => {
    try {
      const res = await api.get('/self-chat/messages')
      const list = payloadOf(res).messages?.data || []
      setSelfLast(list.length ? list[list.length - 1] : null)
    } catch {
      // Keep the last preview on failure.
    }
  }
  useEffect(() => {
    refreshSelfLast()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // The URL is the source of truth for the open chat: ?customer=<id>.
  // Opening a chat pushes the param (so the hardware/browser back button
  // returns to the list); closing it removes the param. A tapped push
  // notification deep-links here via ?customer=<id>.
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const openingIdRef = useRef(null)
  const [activeCustomer, setActiveCustomer] = useState(null)
  const [messages, setMessages] = useState([])
  // The 24h customer-service window for the open chat: free-form messages
  // only reach the customer inside it. The alert lives ONLY in this chat
  // screen — leaving the chat unmounts it, so it disappears on its own.
  const [windowOpen, setWindowOpen] = useState(true)
  const [showWindowAlert, setShowWindowAlert] = useState(false)
  const [loadingList, setLoadingList] = useState(true)
  const [loadingChat, setLoadingChat] = useState(false)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [reply, setReply] = useState('')
  const [sending, setSending] = useState(false)
  const [sendingLocation, setSendingLocation] = useState(false)
  // Per-message ⋯ menu, reply banner, edit mode, forward modal.
  const [openMenuId, setOpenMenuId] = useState(null)
  // Message menu opens upward when the message sits near the bottom
  // of the screen, so it is never clipped by the composer.
  const [menuUp, setMenuUp] = useState(false)
  // Attach popup above the send bar (mic / camera / location / file).
  const [attachMenuOpen, setAttachMenuOpen] = useState(false)
  const attachRef = useRef(null)
  const [replyingTo, setReplyingTo] = useState(null)
  const [editingMessage, setEditingMessage] = useState(null)
  // WhatsApp-style multi-select: selected message ids in this chat.
  const [selectedIds, setSelectedIds] = useState([])
  const longPressTimerRef = useRef(null)
  const longPressStartRef = useRef(null)
  const suppressBubbleClickRef = useRef(false)
  const [forwardingMessages, setForwardingMessages] = useState([])
  const [forwardSearch, setForwardSearch] = useState('')
  const [forwardCustomers, setForwardCustomers] = useState([])
  const [forwardLoading, setForwardLoading] = useState(false)
  const [forwardSending, setForwardSending] = useState(false)
  const [forwardError, setForwardError] = useState('')
  const [forwardProgress, setForwardProgress] = useState('')
  const forwardTotalRef = useRef(0)
  const forwardSentRef = useRef(0)
  const forwardSkippedRef = useRef(0)
  const [cameraOpen, setCameraOpen] = useState(false)
  // Send-a-contact picker: pick one of the system's customers to send as a
  // contact card (name + phone) in this chat.
  const [contactPickerOpen, setContactPickerOpen] = useState(false)
  const [contactSearch, setContactSearch] = useState('')
  const [contactCustomers, setContactCustomers] = useState([])
  const [contactLoading, setContactLoading] = useState(false)
  const [contactSending, setContactSending] = useState(false)
  const [success, setSuccess] = useState('')
  // Customer profile view (WhatsApp-style), opened from the chat header.
  const [profileOpen, setProfileOpen] = useState(false)
  const fileInputRef = useRef(null)
  const cameraInputRef = useRef(null)
  const galleryInputRef = useRef(null)
  // The message box (a textarea now, so Enter makes a new line). Focused
  // again right after sending so the mobile keyboard never closes.
  const inputRef = useRef(null)
  const focusInput = () => {
    inputRef.current?.focus()
  }

  // Optimistic send: build a message that shows instantly, before the
  // server answers. The real message (from the POST response) replaces it
  // by id, so the user never waits ~3s to see their own message.
  const makeTempMessage = (chatId, fields) => ({
    id: `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    customer_id: chatId,
    direction: 'out',
    status: 'sent',
    created_at: new Date().toISOString(),
    meta_payload: null,
    ...fields,
  })
  const confirmTempMessage = (tempId, real) => {
    if (!real?.id) return
    setMessages((list) => list.map((m) => (m.id === tempId ? real : m)))
  }
  const dropTempMessage = (tempId) => {
    setMessages((list) => list.filter((m) => m.id !== tempId))
  }
  // The quoted-message block stored on an optimistic message.
  const replyContext = (replyTo) =>
    replyTo
      ? {
          context: {
            message_id: replyTo.meta_message_id,
            quoted_body: replyTo.body,
            quoted_direction: replyTo.direction,
            quoted_type: replyTo.type,
          },
        }
      : null

  // Auto-grow the message box (up to ~5 lines) as the user types, and
  // shrink it back when the message is sent/cleared.
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`
  }, [reply])
  // The ping refetch must keep the current search query, or it would reset
  // the list to all conversations while the user is searching.
  const searchRef = useRef('')
  useEffect(() => {
    searchRef.current = search
  }, [search])

  // Close the attach popup when tapping anywhere outside it.
  useEffect(() => {
    if (!attachMenuOpen) return
    const onPointerDown = (e) => {
      if (attachRef.current && !attachRef.current.contains(e.target)) setAttachMenuOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [attachMenuOpen])
  const [isRecording, setIsRecording] = useState(false)
  const [recordingSecs, setRecordingSecs] = useState(0)
  const [recorded, setRecorded] = useState(null) // { blob, url, ext }
  const [recordingError, setRecordingError] = useState('')
  const [micLevel, setMicLevel] = useState(0)
  const recorderRef = useRef(null)
  const recordChunksRef = useRef([])
  const recordStreamRef = useRef(null)
  const recordTimerRef = useRef(null)
  const audioCtxRef = useRef(null)
  const analyserRef = useRef(null)
  const micRafRef = useRef(null)
  // Messages scroll area: WhatsApp-style follow behaviour + scroll-down button.
  const messagesScrollRef = useRef(null)
  const [isAtBottom, setIsAtBottom] = useState(true)
  const forceScrollRef = useRef(false)
  const lastChatIdRef = useRef(null)
  // Pagination — the list and the chat load in pages, never all at once.
  // List: 30 conversations per page, the next page on scroll-down.
  // Chat: the latest 50 messages, older ones on scroll-up. Refs (not
  // state) so the scroll handlers — which fire outside a render — never
  // read a stale page number.
  const listScrollRef = useRef(null)
  const listPageRef = useRef(1)
  const listHasMoreRef = useRef(true)
  const listLoadingMoreRef = useRef(false)
  const [listLoadingMore, setListLoadingMore] = useState(false)
  const msgHasMoreRef = useRef(true)
  const msgLoadingMoreRef = useRef(false)
  const [msgLoadingMore, setMsgLoadingMore] = useState(false)
  // Set when older messages are prepended: { oldHeight, oldTop } — the
  // effect below shifts the scroll down by the height of the added rows
  // so the message being read stays put.
  const pendingScrollAdjustRef = useRef(null)

  // The list loads in pages (30 per page), never all at once. Modes:
  // 'replace' — fresh load (initial open, or the search text changed):
  //   page 1 replaces the list. 'append' — the user scrolled to the
  //   bottom: the next page is appended. 'refresh' — the ping saw a
  //   change: page 1 is merged in (new/updated conversations move to
  //   the top, later pages already loaded stay put), so the scroll
  //   position never jumps.
  const loadList = async (q = '', { page = 1, mode = 'replace' } = {}) => {
    if (mode === 'append') {
      if (listLoadingMoreRef.current || !listHasMoreRef.current) return
      listLoadingMoreRef.current = true
      setListLoadingMore(true)
    }
    try {
      const res = await api.get('/conversations', { params: { search: q || undefined, page } })
      const pageData = res.data
      const items = Array.isArray(pageData?.data) ? pageData.data : []
      const hasMore = pageData?.current_page < pageData?.last_page
      if (mode === 'append') {
        listPageRef.current = page
        listHasMoreRef.current = hasMore
        setCustomers((prev) => {
          const seen = new Set(prev.map((c) => c.id))
          return [...prev, ...items.filter((c) => !seen.has(c.id))]
        })
      } else if (mode === 'refresh') {
        // Keep the highest page loaded; a new conversation may have
        // opened a new page, so remember that more may exist.
        listHasMoreRef.current = listHasMoreRef.current || hasMore
        setCustomers((prev) => {
          const freshIds = new Set(items.map((c) => c.id))
          return [...items, ...prev.filter((c) => !freshIds.has(c.id))]
        })
      } else {
        listPageRef.current = 1
        listHasMoreRef.current = hasMore
        setCustomers(items)
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      if (mode === 'append') {
        listLoadingMoreRef.current = false
        setListLoadingMore(false)
      }
      setLoadingList(false)
    }
  }

  // Next page when the user scrolls near the bottom of the list.
  const handleListScroll = () => {
    const el = listScrollRef.current
    if (!el) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= 200) {
      loadList(searchRef.current, { page: listPageRef.current + 1, mode: 'append' })
    }
  }

  useEffect(() => {
    loadList()
  }, [])

  // Sync the open chat with the URL: a ?customer=<id> param opens that
  // chat (push-notification deep link, or browser forward), and losing
  // the param (hardware/browser back, or the header back arrow) closes
  // it. openingIdRef stops openChat's own setSearchParams from
  // re-triggering a second load of the same chat. ?customer=self opens
  // my chat (محادثتي).
  useEffect(() => {
    const param = searchParams.get('customer')
    if (param === 'self') {
      if (activeId !== 'self') openChat('self')
      return
    }
    const id = Number(param)
    if (Number.isFinite(id) && id > 0) {
      if (id !== activeId && id !== openingIdRef.current) openChat(id)
    } else if (activeId !== null) {
      closeChat()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])

  // Load a chat's messages — in pages, never all at once. Modes:
  // 'open' — opening the chat: the latest 50 messages replace the list.
  // 'refresh' — the ping saw a change: the latest 50 are MERGED in
  //   (existing messages get their fresh status/ticks, genuinely new
  //   ones are appended), older pages already loaded stay put.
  // 'older' — the user scrolled to the top: the 50 messages older than
  //   the oldest loaded one are prepended (the scroll position is kept
  //   by the effect below, so the view doesn't jump).
  const loadChat = async (id, showSpinner = true, mode = 'open') => {
    const isSelf = id === 'self'
    const url = isSelf ? '/self-chat/messages' : `/conversations/${id}`
    const params = {}
    if (mode === 'older') {
      const oldest = messages.find((m) => !String(m.id).startsWith('temp-'))
      if (!oldest) return
      if (msgLoadingMoreRef.current || !msgHasMoreRef.current) return
      msgLoadingMoreRef.current = true
      setMsgLoadingMore(true)
      params.before_id = oldest.id
    }
    if (showSpinner) setLoadingChat(true)
    try {
      const res = await api.get(url, { params })
      const data = payloadOf(res)
      const server = data.messages?.data || []
      msgHasMoreRef.current = data.messages?.has_more === true
      if (isSelf) {
        setActiveCustomer(SELF_CHAT_CUSTOMER)
        setWindowOpen(true)
      } else {
        setActiveCustomer(data.customer)
        setWindowOpen(data.window_open !== false)
      }
      if (mode === 'older') {
        const el = messagesScrollRef.current
        pendingScrollAdjustRef.current = { oldHeight: el?.scrollHeight || 0, oldTop: el?.scrollTop || 0 }
      }
      setMessages((prev) => {
        // Keep optimistic temp messages the server hasn't confirmed yet
        // — a refetch must never make a just-sent message vanish for
        // 3s. A temp is confirmed when the server already has the same
        // outbound message (same type + body, created within 15s). Only
        // temps for THIS chat (a temp from another chat must never leak
        // into this chat's list when switching chats).
        const temps = prev.filter((m) => String(m.id).startsWith('temp-') && m.customer_id === id)
        const keptTemps = temps.filter(
          (t) =>
            !server.some(
              (s) =>
                s.direction === 'out' &&
                s.type === t.type &&
                s.body === t.body &&
                Math.abs(new Date(s.created_at) - new Date(t.created_at)) < 15000,
            ),
        )
        if (mode === 'older') {
          const seen = new Set(prev.map((m) => m.id))
          return [...server.filter((m) => !seen.has(m.id)), ...prev]
        }
        if (mode === 'refresh') {
          const byId = new Map(server.map((m) => [m.id, m]))
          const prevIds = new Set(prev.map((m) => m.id))
          const updated = prev.map((m) => byId.get(m.id) || m)
          const fresh = server.filter((m) => !prevIds.has(m.id))
          return [...updated, ...fresh, ...keptTemps]
        }
        return keptTemps.length ? [...server, ...keptTemps] : server
      })
      setActiveId(id)
      if (isSelf) refreshSelfLast()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      if (mode === 'older') {
        msgLoadingMoreRef.current = false
        setMsgLoadingMore(false)
      }
      if (showSpinner) setLoadingChat(false)
    }
  }

  // Foreground-notification wiring (Android app): while a customer's
  // chat is open, his tray notifications are cleared and no banner is
  // shown for new messages from him — they appear in the open chat.
  useEffect(() => {
    setActiveChatCustomer(activeId)
    if (activeId && activeId !== 'self') clearCustomerNotifications(activeId)
  }, [activeId])
  useEffect(() => () => setActiveChatCustomer(null), [])

  // Selection and the camera belong to one chat only.
  useEffect(() => {
    setSelectedIds([])
    setForwardingMessages([])
    setForwardError('')
    setForwardProgress('')
    setCameraOpen(false)
  }, [activeId])

  useEffect(() => {
    if (!selectedIds.length || forwardingMessages.length) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setSelectedIds([])
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedIds.length, forwardingMessages.length])

  const lastPingRef = useRef(null)
  const activeIdRef = useRef(null)
  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])

  // Live updates without hammering the server: poll a tiny "ping" endpoint
  // (one indexed query, no message bodies) every 3s, ONLY while this tab is
  // visible. When the tab is hidden there is no polling at all — zero
  // background load. The full list/chat is refetched only when the ping
  // shows something actually changed, so new messages (and new
  // conversations) appear on their own, no manual refresh needed.
  useEffect(() => {
    let timer = null
    const checkUpdates = async () => {
      try {
        const res = await api.get('/conversations/ping')
        const data = payloadOf(res)
        const prev = lastPingRef.current
        if (!prev) {
          lastPingRef.current = { latest_id: data.latest_id, latest_updated: data.latest_updated }
          return
        }
        if (data.latest_id !== prev.latest_id || data.latest_updated !== prev.latest_updated) {
          lastPingRef.current = { latest_id: data.latest_id, latest_updated: data.latest_updated }
          loadList(searchRef.current, { mode: 'refresh' })
          // My chat has no inbound messages, so it never needs a refetch.
          if (activeIdRef.current && activeIdRef.current !== 'self') loadChat(activeIdRef.current, false, 'refresh')
        }
      } catch {
        // Transient ping failure — ignore, the next tick retries.
      }
    }
    const start = () => {
      if (timer) return
      checkUpdates()
      timer = setInterval(checkUpdates, 3000)
    }
    const stop = () => {
      if (timer) {
        clearInterval(timer)
        timer = null
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') start()
      else stop()
    }
    if (document.visibilityState === 'visible') start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Full-bleed chat: the page itself must never scroll — only the messages
  // area scrolls. Lock html/body scroll while this page is mounted as a
  // safety net (Layout already sizes this page with flex, so no hardcoded
  // navbar height is needed). Both html and body are locked so Layout's
  // drawer toggle (which only touches body) cannot re-enable page scroll.
  // Restored on unmount.
  useEffect(() => {
    const html = document.documentElement
    const prevHtml = html.style.overflow
    const prevBody = document.body.style.overflow
    html.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    return () => {
      html.style.overflow = prevHtml
      document.body.style.overflow = prevBody
    }
  }, [])

  // WhatsApp-style auto-scroll: only follow new messages when the user is
  // already at the bottom. If they scrolled up to read older messages, new
  // arrivals (ping refetch included) must not yank the view down — a
  // scroll-to-bottom button appears instead. Opening a different chat, or
  // sending a message yourself, always jumps to the latest message.
  useEffect(() => {
    const el = messagesScrollRef.current
    if (!el) return
    const chatChanged = lastChatIdRef.current !== activeId
    lastChatIdRef.current = activeId
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 40
    const shouldJump = forceScrollRef.current || chatChanged
    if (shouldJump || atBottom) {
      // Scroll the container itself to the very bottom (direct scrollTop,
      // NOT scrollIntoView — scrollIntoView can scroll the wrong ancestor
      // inside the app's WebView and leave the chat stuck at the top,
      // showing the oldest loaded message instead of the latest one).
      // Instant when a chat opens or a message is sent; smooth for a new
      // arrival while the user is already at the bottom.
      if (shouldJump) el.scrollTop = el.scrollHeight
      else el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
      forceScrollRef.current = false
      setIsAtBottom(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, activeId])

  // After older messages are prepended (scroll-up load), keep the view
  // steady: shift the scroll down by exactly the height of the rows that
  // were added above, so the message the user was reading stays put.
  // Runs after the auto-scroll effect above; it is a no-op unless a
  // prepend set pendingScrollAdjustRef (new arrivals never set it).
  useEffect(() => {
    const adj = pendingScrollAdjustRef.current
    const el = messagesScrollRef.current
    if (!adj || !el) return
    pendingScrollAdjustRef.current = null
    el.scrollTop = el.scrollHeight - adj.oldHeight + adj.oldTop
  }, [messages])

  // The 24h window guard: a free-form message (text, media, voice,
  // location, contact) only reaches the customer while the window is
  // open. Outside it, Meta drops it (error 131047) — so instead of
  // sending it to nowhere, show the alert in this chat and offer a
  // template. My chat is local-only, so it never needs a window.
  const requireWindow = () => {
    if (isSelfChat || windowOpen) return true
    setShowWindowAlert(true)
    return false
  }

  const sendText = async (e) => {
    e.preventDefault()
    if (!reply.trim() || !activeId) return
    const chatId = activeId
    const text = reply.trim()
    const replyTo = replyingTo
    const editing = editingMessage
    setAttachMenuOpen(false)
    setError('')

    // Edit mode: local-only edit, no optimistic message needed.
    if (editing) {
      setSending(true)
      try {
        await api.patch(`/conversations/${chatId}/messages/${editing.id}`, { body: text })
        setReply('')
        setEditingMessage(null)
        // Only refresh this chat if the user is still in it — never pull
        // them back after they left.
        if (activeIdRef.current === chatId) await loadChat(chatId, false)
        loadList()
      } catch (err) {
        setError(errorMessage(err))
      } finally {
        setSending(false)
      }
      focusInput()
      return
    }

    // A new free-form message only reaches the customer inside the 24h
    // window — outside it, show the alert instead of sending to nowhere.
    if (!requireWindow()) return

    // Optimistic: show the message instantly and keep typing — no waiting
    // for the server round-trip (which took ~3s) and no keyboard close.
    const temp = makeTempMessage(chatId, {
      type: 'text',
      body: text,
      meta_payload: replyContext(replyTo),
    })
    setMessages((list) => [...list, temp])
    setReply('')
    setReplyingTo(null)
    forceScrollRef.current = true
    focusInput()

    try {
      const payload = { type: 'text', body: text }
      if (replyTo) payload.reply_to = replyTo.id
      const res = await api.post(messagesUrl(chatId), payload)
      confirmTempMessage(temp.id, payloadOf(res))
      if (chatId === 'self') refreshSelfLast()
      else loadList()
    } catch (err) {
      // Sending failed: drop the temp message and put the text back so the
      // user can retry without retyping.
      dropTempMessage(temp.id)
      setReply(text)
      setError(errorMessage(err))
      focusInput()
    }
  }

  const sendAudio = async (override) => {
    // override = { blob, ext, url }: used when the recording is sent the
    // moment it stops (one-tap send), before `recorded` state exists.
    const rec = override || recorded
    const chatId = activeIdRef.current
    if (!rec || !chatId) return
    if (!requireWindow()) return
    const { blob, ext, url: previewUrl } = rec
    const replyTo = replyingTo
    setSending(true)
    setError('')
    // Optimistic: show the voice note instantly, playable from the recording.
    const temp = makeTempMessage(chatId, {
      type: 'audio',
      body: 'رسالة صوتية',
      localUrl: previewUrl,
      meta_payload: replyContext(replyTo),
    })
    setMessages((list) => [...list, temp])
    setRecorded(null)
    setReplyingTo(null)
    forceScrollRef.current = true
    focusInput()

    try {
      const file = new File([blob], `voice-note.${ext}`, { type: blob.type })
      const formData = new FormData()
      formData.append('type', 'audio')
      formData.append('audio', file)
      if (replyTo) formData.append('reply_to', replyTo.id)
      const res = await api.post(messagesUrl(chatId), formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      confirmTempMessage(temp.id, payloadOf(res))
      if (chatId === 'self') refreshSelfLast()
      else loadList()
    } catch (err) {
      dropTempMessage(temp.id)
      setError(errorMessage(err))
      focusInput()
    } finally {
      setSending(false)
      // The temp is replaced/dropped by now, so its preview URL is unused.
      if (previewUrl) window.URL.revokeObjectURL(previewUrl)
    }
  }

  // One-tap send for a recording, from the main send button: while
  // recording it stops the recorder and sends the moment it stops (no
  // preview step); a stopped recording is sent as-is.
  const sendOnStopRef = useRef(false)
  const sendRecordingNow = () => {
    if (recorded && !isRecording) {
      sendAudio()
      return
    }
    if (isRecording) {
      sendOnStopRef.current = true
      stopRecording()
    }
  }

  // The form's send button: a recording in progress (or a stopped one)
  // is sent from this same button; otherwise the text is sent.
  const handleSend = (e) => {
    e.preventDefault()
    if (isRecording || recorded) {
      sendRecordingNow()
      return
    }
    sendText(e)
  }

  // --- Message actions: reply / edit / delete / forward ---

  const startReply = (message) => {
    setOpenMenuId(null)
    setEditingMessage(null)
    setReplyingTo(message)
  }

  const startEdit = (message) => {
    setOpenMenuId(null)
    setReplyingTo(null)
    setEditingMessage(message)
    setReply(message.body || '')
  }

  const cancelEdit = () => {
    setEditingMessage(null)
    setReply('')
  }

  // Delete one message from the system only — Meta has no delete endpoint,
  // so the message stays on the customer's phone.
  const deleteMessage = async (message) => {
    setOpenMenuId(null)
    if (isSelfChat) {
      if (!window.confirm('حذف هذه الرسالة من محادثتي؟')) return
      try {
        await api.delete(`/self-chat/messages/${message.id}`)
        setMessages((list) => list.filter((m) => m.id !== message.id))
        refreshSelfLast()
      } catch (err) {
        setError(errorMessage(err))
      }
      return
    }
    if (!window.confirm('حذف هذه الرسالة من النظام؟ (ستبقى على هاتف العميل)')) return
    try {
      await api.delete(`/conversations/${activeId}/messages/${message.id}`)
      setMessages((list) => list.filter((m) => m.id !== message.id))
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  // --- Multi-select (WhatsApp-style) + forward ---

  const selecting = selectedIds.length > 0
  const selectedMessages = messages.filter((message) => selectedIds.includes(message.id))
  const isForwardable = (message) =>
    message.type !== 'template' && !String(message.id).startsWith('temp-')

  const clearSelection = () => {
    setSelectedIds([])
    setOpenMenuId(null)
  }

  const startSelection = (message) => {
    setOpenMenuId(null)
    setAttachMenuOpen(false)
    setSelectedIds([message.id])
  }

  const toggleSelected = (message) => {
    setSelectedIds((ids) =>
      ids.includes(message.id) ? ids.filter((id) => id !== message.id) : [...ids, message.id],
    )
  }

  const cancelLongPress = () => {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current)
    longPressTimerRef.current = null
    longPressStartRef.current = null
  }

  const beginLongPress = (message, event) => {
    if (selecting || event.button > 0) return
    cancelLongPress()
    longPressStartRef.current = { x: event.clientX, y: event.clientY }
    longPressTimerRef.current = setTimeout(() => {
      suppressBubbleClickRef.current = true
      startSelection(message)
      cancelLongPress()
    }, 500)
  }

  const moveLongPress = (event) => {
    const start = longPressStartRef.current
    if (!start) return
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancelLongPress()
  }

  const copySelected = async () => {
    const text = selectedMessages
      .filter((message) => message.type === 'text' && message.body)
      .map((message) => message.body)
      .join('\n')
    if (!text) {
      showToast('لا توجد رسائل نصية محددة لنسخها.')
      return
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        const copied = document.execCommand('copy')
        document.body.removeChild(ta)
        if (!copied) throw new Error('copy failed')
      }
      showToast('تم نسخ الرسائل')
      clearSelection()
    } catch {
      showToast('تعذّر نسخ الرسائل.')
    }
  }

  const openForward = (message) => openForwardMessages([message])

  const openForwardMessages = (list) => {
    const ordered = messages.filter((message) => list.some((item) => item.id === message.id))
    const toForward = ordered.length ? ordered : list
    setOpenMenuId(null)
    setForwardSearch('')
    setForwardError('')
    setForwardProgress('')
    forwardTotalRef.current = toForward.filter(isForwardable).length
    forwardSentRef.current = 0
    forwardSkippedRef.current = toForward.length - forwardTotalRef.current
    setForwardingMessages(toForward)
  }

  const loadForwardCustomers = async (q = '') => {
    setForwardLoading(true)
    try {
      const res = await api.get('/customers', { params: { search: q || undefined, per_page: 8 } })
      setForwardCustomers(listOf(payloadOf(res)))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setForwardLoading(false)
    }
  }

  const doForward = async (target) => {
    if (!forwardingMessages.length || !activeId || forwardSending) return
    const pending = forwardingMessages.filter(isForwardable)
    if (!pending.length) {
      setForwardError('لا توجد رسائل قابلة لإعادة التوجيه في التحديد — القوالب والرسائل غير المؤكدة لا تُوجَّه.')
      return
    }
    setForwardSending(true)
    setForwardError('')
    let remaining = [...forwardingMessages]
    try {
      for (const message of pending) {
        setForwardProgress(`جارٍ الإرسال ${forwardSentRef.current + 1}/${forwardTotalRef.current}`)
        // From my chat the note stays saved; a copy goes to the customer.
        const url = isSelfChat
          ? `/self-chat/messages/${message.id}/forward`
          : `/conversations/${activeId}/messages/${message.id}/forward`
        await api.post(url, { target_customer_id: target.id })
        forwardSentRef.current += 1
        remaining = remaining.filter((item) => item.id !== message.id)
        setForwardingMessages(remaining)
        setSelectedIds((ids) => ids.filter((id) => id !== message.id))
      }
      const sent = forwardSentRef.current
      const skipped = forwardSkippedRef.current
      setForwardingMessages([])
      setForwardProgress('')
      clearSelection()
      setSuccess(
        sent === 1
          ? `تمت إعادة توجيه الرسالة إلى ${displayName(target)}${skipped ? ` (تُخطّيت ${skipped} رسالة غير قابلة للتوجيه)` : ''}`
          : `تمت إعادة توجيه ${sent} رسالة إلى ${displayName(target)}${skipped ? ` (تُخطّيت ${skipped} رسالة غير قابلة للتوجيه)` : ''}`,
      )
      setTimeout(() => setSuccess(''), 5000)
      loadList()
    } catch (err) {
      // Keep the picker open: the error (e.g. the customer's 24h window
      // is closed) stays visible inside it and another customer can be
      // chosen. Messages already sent were removed above, so retrying
      // never sends them twice.
      setForwardingMessages(remaining)
      setForwardProgress('')
      const sentNote = forwardSentRef.current
        ? `تم إرسال ${forwardSentRef.current} رسالة، وتوقفت إعادة التوجيه عند رسالة لم تصل. `
        : ''
      setForwardError(sentNote + errorMessage(err))
      if (forwardSentRef.current) loadList()
    } finally {
      setForwardSending(false)
    }
  }

  // React to a message (tap the same emoji again to remove it). Optimistic:
  // the chip shows at once; the server confirms it (or the chip reverts).
  // A temp (not yet confirmed) message has no server id, so its reaction
  // is local-only until the message is confirmed.
  const sendReaction = async (message, emoji) => {
    if (!activeId) return
    const current = metaPayload(message).reaction
    const next = current?.by === 'me' && current?.emoji === emoji ? '' : emoji
    setOpenMenuId(null)
    const applyReaction = (list, reaction) =>
      list.map((m) => {
        if (m.id !== message.id) return m
        const mp = { ...(metaPayload(m) || {}) }
        if (reaction) mp.reaction = reaction
        else delete mp.reaction
        return { ...m, meta_payload: mp }
      })
    setMessages((list) => applyReaction(list, next === '' ? null : { emoji: next, by: 'me' }))
    if (String(message.id).startsWith('temp-')) return
    try {
      const res = await api.post(`/conversations/${activeId}/messages/${message.id}/reaction`, { emoji: next })
      const updated = payloadOf(res)
      setMessages((list) => list.map((m) => (m.id === message.id ? updated : m)))
    } catch (err) {
      setMessages((list) => applyReaction(list, current || null))
      setError(errorMessage(err))
    }
  }

  // --- Send a contact card ---

  const loadContactCustomers = async (q = '') => {
    setContactLoading(true)
    try {
      const res = await api.get('/customers', { params: { search: q || undefined, per_page: 8 } })
      setContactCustomers(listOf(payloadOf(res)))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setContactLoading(false)
    }
  }

  const openContactPicker = () => {
    setContactSearch('')
    setContactPickerOpen(true)
    loadContactCustomers('')
  }

  // Send one of the system's customers as a contact card (name + phone).
  // Optimistic like the other sends: the card shows instantly.
  const sendContact = async (contactCustomer) => {
    if (!contactCustomer || !activeId || contactSending) return
    if (!requireWindow()) return
    const chatId = activeId
    const replyTo = replyingTo
    const name = displayName(contactCustomer)
    setContactSending(true)
    setError('')
    const temp = makeTempMessage(chatId, {
      type: 'contact',
      body: name,
      meta_payload: {
        contact: {
          name,
          phone: contactCustomer.phone || null,
          username: contactCustomer.username || null,
          customer_id: contactCustomer.id,
        },
        ...(replyContext(replyTo) || {}),
      },
    })
    setMessages((list) => [...list, temp])
    setContactPickerOpen(false)
    setReplyingTo(null)
    forceScrollRef.current = true
    focusInput()
    try {
      const payload = { type: 'contact', contact_customer_id: contactCustomer.id }
      if (replyTo) payload.reply_to = replyTo.id
      const res = await api.post(`/conversations/${chatId}/messages`, payload)
      confirmTempMessage(temp.id, payloadOf(res))
      loadList()
    } catch (err) {
      dropTempMessage(temp.id)
      setError(errorMessage(err))
      focusInput()
    } finally {
      setContactSending(false)
    }
  }

  // --- Send media / location ---

  const sendMediaFile = async (file) => {
    if (!file || !activeId) return
    if (!requireWindow()) return
    const chatId = activeId
    const type = file.type?.startsWith('image/')
      ? 'image'
      : file.type?.startsWith('video/')
        ? 'video'
        : 'document'
    const caption = reply.trim()
    const replyTo = replyingTo
    setError('')
    // Optimistic: show the file instantly with a local preview.
    const localUrl = window.URL.createObjectURL(file)
    const label = type === 'image' ? 'صورة' : type === 'video' ? 'فيديو' : 'ملف'
    const temp = makeTempMessage(chatId, {
      type,
      body: caption || label,
      localUrl,
      meta_payload: replyContext(replyTo),
    })
    setMessages((list) => [...list, temp])
    setReply('')
    setReplyingTo(null)
    forceScrollRef.current = true
    focusInput()

    try {
      const formData = new FormData()
      formData.append('type', type)
      formData.append('file', file)
      if (caption) formData.append('caption', caption)
      if (replyTo) formData.append('reply_to', replyTo.id)
      const res = await api.post(messagesUrl(chatId), formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      confirmTempMessage(temp.id, payloadOf(res))
      if (chatId === 'self') refreshSelfLast()
      else loadList()
    } catch (err) {
      dropTempMessage(temp.id)
      setError(errorMessage(err))
      focusInput()
    } finally {
      // The temp is replaced/dropped by now, so its preview URL is unused.
      window.URL.revokeObjectURL(localUrl)
    }
  }

  const sendLocation = () => {
    if (!activeId || sendingLocation) return
    if (!requireWindow()) return
    const chatId = activeId
    if (!navigator.geolocation) {
      setError('المتصفح ده مش بيدعم تحديد الموقع.')
      return
    }
    setSendingLocation(true)
    setError('')
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        // If the user left this chat while GPS was fetching, don't send
        // (and don't drop a message into the wrong chat).
        if (activeIdRef.current !== chatId) {
          setSendingLocation(false)
          return
        }
        const replyTo = replyingTo
        const lat = pos.coords.latitude
        const lng = pos.coords.longitude
        // Optimistic: show the location instantly.
        const temp = makeTempMessage(chatId, {
          type: 'location',
          body: 'موقع',
          meta_payload: {
            location: { latitude: lat, longitude: lng, name: null, address: null },
            ...(replyContext(replyTo) || {}),
          },
        })
        setMessages((list) => [...list, temp])
        setReplyingTo(null)
        forceScrollRef.current = true
        focusInput()
        try {
          const payload = { type: 'location', latitude: lat, longitude: lng }
          if (replyTo) payload.reply_to = replyTo.id
          const res = await api.post(`/conversations/${chatId}/messages`, payload)
          confirmTempMessage(temp.id, payloadOf(res))
          loadList()
        } catch (err) {
          dropTempMessage(temp.id)
          setError(errorMessage(err))
          focusInput()
        } finally {
          setSendingLocation(false)
        }
      },
      (err) => {
        // Tell the user exactly why it failed, instead of one generic line.
        if (err?.code === 1) {
          setError('إذن الموقع مرفوض — اسمح للتطبيق بالوصول للموقع من إعدادات الموبايل وحاول تاني.')
        } else if (err?.code === 3) {
          setError('انتهت مهلة تحديد الموقع — تأكد إن الـ GPS شغال وحاول تاني.')
        } else {
          setError('تعذّر تحديد موقعك — تأكد إن الـ GPS شغال وحاول تاني.')
        }
        setSendingLocation(false)
      },
      // GPS first (accurate), give up after 15s instead of hanging forever.
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    )
  }

  // In-browser voice recording (MediaRecorder) — no file picker. Press the
  // mic to record, press it again (or "إيقاف") to stop, preview, then send.
  const pickMimeType = () => {
    const candidates = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
    if (typeof MediaRecorder === 'undefined') return ''
    return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || ''
  }

  const extForMime = (mime) => {
    if (mime.includes('ogg')) return 'ogg'
    if (mime.includes('webm')) return 'webm'
    if (mime.includes('mp4')) return 'm4a'
    return 'webm'
  }

  const formatRecordTime = (s) =>
    `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`

  const stopRecordTracks = () => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current)
      recordTimerRef.current = null
    }
    if (micRafRef.current) {
      cancelAnimationFrame(micRafRef.current)
      micRafRef.current = null
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {})
      audioCtxRef.current = null
    }
    analyserRef.current = null
    setMicLevel(0)
    if (recordStreamRef.current) {
      recordStreamRef.current.getTracks().forEach((t) => t.stop())
      recordStreamRef.current = null
    }
  }

  // Live mic level meter while recording — if the bar never moves, the mic
  // is not picking up any sound (muted / wrong mic), and the recording
  // will be silent.
  const startMicMeter = (stream) => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext
      if (!AudioCtx) return
      const ctx = new AudioCtx()
      audioCtxRef.current = ctx
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 256
      source.connect(analyser)
      analyserRef.current = analyser
      const data = new Uint8Array(analyser.frequencyBinCount)
      const tick = () => {
        if (!analyserRef.current) return
        analyserRef.current.getByteTimeDomainData(data)
        let peak = 0
        for (let i = 0; i < data.length; i++) {
          const v = Math.abs(data[i] - 128) / 128
          if (v > peak) peak = v
        }
        setMicLevel(Math.min(100, Math.round(peak * 100)))
        micRafRef.current = requestAnimationFrame(tick)
      }
      micRafRef.current = requestAnimationFrame(tick)
    } catch {
      // Meter is best-effort; recording continues without it.
    }
  }

  const startRecording = async () => {
    if (!activeId || isRecording) return
    setRecordingError('')
    setRecorded(null)
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setRecordingError('المتصفح ده مش بيدعم التسجيل. جرّب متصفح حديث.')
        return
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      recordStreamRef.current = stream
      recordChunksRef.current = []
      startMicMeter(stream)
      const mimeType = pickMimeType()
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      recorderRef.current = rec
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) recordChunksRef.current.push(e.data)
      }
      rec.onstop = () => {
        const type = rec.mimeType || 'audio/webm'
        const blob = new Blob(recordChunksRef.current, { type })
        const url = window.URL.createObjectURL(blob)
        const ext = extForMime(type)
        setRecorded({ blob, url, ext })
        setIsRecording(false)
        setRecordingSecs(0)
        stopRecordTracks()
        // One-tap send: the user pressed the main send button while
        // recording, so send this recording right now instead of
        // showing a preview first.
        if (sendOnStopRef.current) {
          sendOnStopRef.current = false
          sendAudio({ blob, url, ext })
        }
      }
      rec.start()
      setIsRecording(true)
      setRecordingSecs(0)
      recordTimerRef.current = setInterval(() => setRecordingSecs((s) => s + 1), 1000)
    } catch {
      setRecordingError('تعذّر الوصول للميكروفون. اسمح للمتصفح باستخدام الميكروفون وحاول تاني.')
    }
  }

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop()
    }
  }

  const cancelRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.onstop = null
      recorderRef.current.stop()
    }
    stopRecordTracks()
    setIsRecording(false)
    setRecordingSecs(0)
    setRecorded(null)
  }

  const discardRecorded = () => {
    if (recorded?.url) window.URL.revokeObjectURL(recorded.url)
    setRecorded(null)
  }

  // Release the mic if the user leaves the page mid-recording.
  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.onstop = null
        recorderRef.current.stop()
      }
      stopRecordTracks()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Messages scroll position: true when the messages area is at (or within
  // 40px of) the bottom. Updated on every scroll of the messages area.
  const handleMessagesScroll = () => {
    const el = messagesScrollRef.current
    if (!el) return
    setIsAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight <= 40)
    // Near the top: load older messages (infinite scroll up).
    if (el.scrollTop < 120 && activeCustomer && !loadingChat) {
      loadChat(activeId, false, 'older')
    }
  }

  const scrollToBottom = () => {
    const el = messagesScrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    setIsAtBottom(true)
  }

  const closeChat = () => {
    setActiveId(null)
    setActiveCustomer(null)
    setMessages([])
    msgHasMoreRef.current = true
    msgLoadingMoreRef.current = false
    pendingScrollAdjustRef.current = null
    setReplyingTo(null)
    setEditingMessage(null)
    setReply('')
    setOpenMenuId(null)
    setAttachMenuOpen(false)
    openingIdRef.current = null
    setSearchParams({}, { replace: true })
  }

  // Opening another chat clears any in-progress reply / edit state.
  const openChat = (id) => {
    setReplyingTo(null)
    setEditingMessage(null)
    setReply('')
    setOpenMenuId(null)
    setAttachMenuOpen(false)
    // Clear the unread badge at once — the server marks the chat read
    // when the chat loads, and the ping refetch confirms it.
    setCustomers((list) => list.map((c) => (c.id === id ? { ...c, unread_count: 0 } : c)))
    openingIdRef.current = id
    setSearchParams({ customer: String(id) })
    loadChat(id)
  }

  // Delete the whole conversation from the system (local copy only —
  // messages already on the customer's phone are untouched).
  const deleteChat = async () => {
    if (!activeCustomer) return
    // My chat: clearing it deletes all local notes (nothing ever went to
    // WhatsApp, so there is nothing to keep on a phone).
    if (isSelfChat) {
      if (!window.confirm('مسح محادثتي نهائيًا؟ سيتم حذف كل الرسائل.')) return
      try {
        await api.delete('/self-chat/messages')
        setMessages([])
        setSelfLast(null)
      } catch (err) {
        setError(errorMessage(err))
      }
      return
    }
    if (!window.confirm(`حذف محادثة ${displayName(activeCustomer)} نهائيًا من النظام؟`)) return
    try {
      await api.delete(`/conversations/${activeCustomer.id}`)
      setCustomers((list) => list.filter((c) => c.id !== activeCustomer.id))
      closeChat()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  // Block / unblock the customer on WhatsApp (Meta). Meta only allows
  // blocking users who messaged the business in the last 24 hours.
  const toggleBlock = async () => {
    if (!activeCustomer) return
    if (!activeCustomer.blocked && !window.confirm(`حظر ${displayName(activeCustomer)} على واتساب؟ لن يستطيع مراسلتك ولن تستطيع مراسلته.`)) return
    const action = activeCustomer.blocked ? 'unblock' : 'block'
    try {
      const res = await api.post(`/conversations/${activeCustomer.id}/${action}`)
      const updated = payloadOf(res)?.customer
      if (updated) {
        setActiveCustomer(updated)
        setCustomers((list) => list.map((c) => (c.id === updated.id ? updated : c)))
      }
    } catch (err) {
      setError(errorMessage(err) || 'تعذّر تنفيذ هذا الإجراء.')
    }
  }

  // Copy the customer's number from his profile, with a toast.
  const copyPhone = async (phone) => {
    if (!phone) return
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(phone)
      } else {
        const ta = document.createElement('textarea')
        ta.value = phone
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
      }
      showToast('تم نسخ الرقم')
    } catch {
      setError('تعذّر نسخ الرقم.')
    }
  }

  // Display-name priority for anyone who messages:
  // 1. the name you registered them with (a name you set yourself),
  // 2. otherwise their WhatsApp username (@username),
  // 3. otherwise only their phone number.
  // Auto-created customers get a placeholder name ("عميل +...", "@username",
  // "مستخدم واتساب") — that is NOT a registered name, so it falls through.
  const isAutoName = (c) => {
    if (!c?.name) return true
    if (c.name === 'مستخدم واتساب') return true
    if (c.name.startsWith('عميل ')) return true
    if (c.username && c.name === `@${c.username}`) return true
    return false
  }

  const displayName = (c) => {
    if (!c) return ''
    if (!isAutoName(c)) return c.name
    if (c.username) return `@${c.username}`
    if (c.phone) return c.phone
    return 'مستخدم واتساب'
  }

  // The secondary line: the identifier that is NOT the display name.
  const displaySub = (c) => {
    if (!c) return ''
    if (!isAutoName(c)) {
      if (c.username) return `@${c.username}`
      return c.phone || ''
    }
    if (c.username && displayName(c) === `@${c.username}`) return c.phone || ''
    if (c.phone && displayName(c) === c.phone) return c.username ? `@${c.username}` : ''
    return ''
  }

  // Searching here looks through ALL customers (not just ones with chats),
  // like searching contacts in WhatsApp: type a name or number and every
  // matching account shows up; tap one to open its chat.
  useEffect(() => {
    const timer = setTimeout(() => {
      loadList(search)
    }, 300)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search])

  // Forward modal: search customers as you type.
  useEffect(() => {
    if (!forwardingMessages.length) return
    const timer = setTimeout(() => {
      loadForwardCustomers(forwardSearch)
    }, 300)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forwardSearch, forwardingMessages.length])

  // Contact picker modal: search customers as you type.
  useEffect(() => {
    if (!contactPickerOpen) return
    const timer = setTimeout(() => {
      loadContactCustomers(contactSearch)
    }, 300)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactSearch, contactPickerOpen])

  // Client-side filter while typing (the server already searched, this
  // just hides stale rows until the debounced search returns). Compared
  // case-insensitively, like the server's LIKE, so a server match is
  // never hidden here.
  const filtered = customers.filter((c) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      (c.name || '').toLowerCase().includes(q) ||
      (c.phone || '').includes(q) ||
      (c.username || '').toLowerCase().includes(q)
    )
  })

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {error && (
        <div className="shrink-0">
          <Alert>{error}</Alert>
        </div>
      )}
      {success && (
        <div className="shrink-0">
          <Alert type="success">{success}</Alert>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-0 lg:grid-cols-3">
        {/* Customer list — hidden on mobile while a chat is open */}
        <div className={`flex min-h-0 flex-col overflow-hidden bg-white ${activeCustomer ? 'hidden md:block' : ''}`}>
          <div className="relative shrink-0 border-b border-stone-100 p-3">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث عن عميل بالاسم أو الرقم..."
              className={search ? 'pl-10' : ''}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute left-5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-stone-100 text-stone-500 transition-colors hover:bg-stone-200 hover:text-stone-800"
                aria-label="مسح البحث"
                title="مسح البحث"
              >
                <FiX size={15} />
              </button>
            )}
          </div>
          {/* My chat — pinned at the top. Private notes to yourself: local
              only, never sent through WhatsApp, always free. */}
          <button
            onClick={() => openChat('self')}
            className={`w-full shrink-0 border-b border-stone-100 px-3 py-3 text-right transition-colors hover:bg-stone-50 ${
              activeId === 'self' ? 'bg-brand-50/70' : ''
            }`}
          >
            <span className="flex items-center gap-3">
              <img
                src="/logo.jpg"
                alt="محادثتي"
                className="h-10 w-10 shrink-0 rounded-full object-cover ring-1 ring-stone-200"
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 truncate font-bold text-stone-900">محادثتي</span>
                  <span className="text-xs text-stone-600">{selfLast ? formatTime(selfLast.created_at) : ''}</span>
                </span>
                <span className="mt-0.5 block truncate text-sm text-stone-600">
                  {selfLast?.body || 'رسائل لنفسك — خاصة ومجانية'}
                </span>
              </span>
            </span>
          </button>
          {loadingList ? (
            <LoadingState />
          ) : filtered.length === 0 ? (
            <EmptyState title="لا توجد محادثات" subtitle="ستظهر هنا المحادثات عندما يراسلك العملاء أو بعد أول إرسال." />
          ) : (
            <ul ref={listScrollRef} onScroll={handleListScroll} className="thin-scroll min-h-0 flex-1 divide-y divide-stone-50 overflow-y-auto">
              {filtered.map((customer) => {
                const last = customer.messages?.[0]
                return (
                  <li key={customer.id}>
                    <button
                      onClick={() => openChat(customer.id)}
                      className={`w-full px-3 py-3 text-right transition-colors hover:bg-stone-50 ${
                        activeId === customer.id ? 'bg-brand-50/70' : ''
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <CustomerAvatar name={displayName(customer)} id={customer.id} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-start justify-between gap-2">
                            <span
                              className={`min-w-0 truncate text-stone-900 ${
                                customer.unread_count > 0 ? 'font-extrabold' : 'font-bold'
                              }`}
                            >
                              {displayName(customer)}
                            </span>
                            <span className="flex shrink-0 flex-col items-end gap-1">
                              <span className="text-xs text-stone-600">{last ? formatTime(last.created_at) : ''}</span>
                              {customer.unread_count > 0 && (
                                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-500 px-1.5 text-[11px] font-bold text-white">
                                  {customer.unread_count}
                                </span>
                              )}
                            </span>
                          </span>
                          <span
                            className={`mt-0.5 flex items-center gap-1 text-sm ${
                              customer.unread_count > 0 ? 'font-bold text-stone-900' : 'text-stone-600'
                            }`}
                          >
                            {last?.direction === 'out' && <StatusTicks status={last.status} size={14} />}
                            <span className="min-w-0 truncate">{last?.body || '—'}</span>
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-stone-600" dir="ltr">
                            {displaySub(customer)}
                          </span>
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
              {listLoadingMore && (
                <li className="flex justify-center py-3">
                  <Spinner />
                </li>
              )}
            </ul>
          )}
        </div>

        {/* Chat — hidden on mobile until a conversation is picked */}
        <div className={`${activeCustomer ? 'flex' : 'hidden md:flex'} min-h-0 flex-col overflow-hidden bg-white lg:col-span-2 lg:border-s lg:border-sand-line`}>
          {!activeCustomer ? (
            <EmptyState title="اختر محادثة" subtitle="اختر عميلاً من القائمة لعرض الرسائل والرد عليه." />
          ) : (
            <>
              {/* Sticky header — stays pinned at the very top while scrolling,
                  like a real WhatsApp chat: back arrow + avatar + name. */}
              <div className="sticky top-0 z-20 flex shrink-0 items-center justify-between gap-2 border-b border-stone-100 bg-white px-3 py-2.5 md:px-5">
                {selecting ? (
                  <div className="flex w-full items-center gap-2">
                    <button
                      type="button"
                      onClick={clearSelection}
                      className="shrink-0 rounded-full p-2 text-stone-700 hover:bg-sand hover:text-stone-900"
                      aria-label="إلغاء التحديد"
                      title="إلغاء التحديد"
                    >
                      <FiX size={21} />
                    </button>
                    <span className="min-w-0 flex-1 truncate font-extrabold text-stone-900">
                      {selectedIds.length} محددة
                    </span>
                    <button
                      type="button"
                      onClick={copySelected}
                      className="flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-bold text-brand-700 transition-colors hover:bg-brand-50"
                      aria-label="نسخ الرسائل المحددة"
                      title="نسخ"
                    >
                      <FiCopy size={17} /> نسخ
                    </button>
                    <button
                      type="button"
                      onClick={() => openForwardMessages(selectedMessages)}
                      disabled={forwardSending}
                      className="flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-bold text-brand-700 transition-colors hover:bg-brand-50 disabled:opacity-50"
                      aria-label="إعادة توجيه الرسائل المحددة"
                      title="إعادة توجيه"
                    >
                      <FiShare size={17} /> إعادة توجيه
                    </button>
                  </div>
                ) : (
                  <>
                <div className="flex min-w-0 items-center gap-2">
                  {/* Back to the list — mobile only */}
                  <button
                    onClick={closeChat}
                    className="shrink-0 rounded-full p-2 text-stone-700 hover:bg-sand hover:text-stone-900 md:hidden"
                    aria-label="العودة إلى المحادثات"
                  >
                    <FiArrowRight size={22} />
                  </button>
                  {isSelfChat ? (
                    <>
                      <img
                        src="/logo.jpg"
                        alt="محادثتي"
                        className="h-10 w-10 shrink-0 rounded-full object-cover ring-1 ring-stone-200"
                      />
                      <div className="min-w-0">
                        <p className="truncate font-bold text-stone-900">{displayName(activeCustomer)}</p>
                        <p className="truncate text-xs text-stone-600" dir="ltr">
                          خاصة بك — لا تُرسل عبر واتساب
                        </p>
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setProfileOpen(true)}
                      className="flex min-w-0 items-center gap-2 rounded-xl text-right transition-colors hover:bg-stone-50"
                      title="عرض بروفايل العميل"
                    >
                      <CustomerAvatar name={displayName(activeCustomer)} id={activeCustomer.id} />
                      <span className="min-w-0">
                        <span className="block truncate font-bold text-stone-900">
                          {displayName(activeCustomer)}
                        </span>
                        <span className="block truncate text-xs text-stone-600" dir="ltr">
                          {displaySub(activeCustomer)}
                        </span>
                      </span>
                    </button>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {activeCustomer.blocked && (
                    <span className="rounded-full bg-red-50 px-2.5 py-1 text-xs font-bold text-red-700">
                      محظور
                    </span>
                  )}
                  {!isSelfChat && (
                    <button
                      onClick={toggleBlock}
                    className={`rounded-lg p-2 transition-colors ${
                      activeCustomer.blocked
                        ? 'bg-red-50 text-red-700 hover:bg-red-100'
                        : 'text-stone-500 hover:bg-sand hover:text-stone-800'
                    }`}
                    title={activeCustomer.blocked ? 'إلغاء حظر هذا الرقم' : 'حظر هذا الرقم على واتساب'}
                    aria-label={activeCustomer.blocked ? 'إلغاء الحظر' : 'حظر'}
                  >
                    <FiSlash size={18} />
                  </button>
                  )}
                  <button
                    onClick={deleteChat}
                    className="rounded-lg p-2 text-stone-500 transition-colors hover:bg-red-50 hover:text-red-700"
                    title={isSelfChat ? 'مسح محادثتي' : 'حذف المحادثة من النظام'}
                    aria-label="حذف المحادثة"
                  >
                    <FiTrash2 size={18} />
                  </button>
                  <span className="hidden rounded-full bg-success-50 px-2.5 py-1 text-xs font-bold text-success-700 sm:inline">
                    {isSelfChat ? 'خاصة ومجانية' : 'واتساب رسمي'}
                  </span>
                </div>
                  </>
                )}
              </div>

              <div className="relative min-h-0 flex-1">
                <div
                  ref={messagesScrollRef}
                  onScroll={handleMessagesScroll}
                  className="thin-scroll absolute inset-0 space-y-3 overflow-y-auto bg-[#f0ebe3] p-4"
                >
                  {msgLoadingMore && (
                    <div className="flex justify-center py-2">
                      <Spinner />
                    </div>
                  )}
                  {loadingChat ? (
                    <LoadingState />
                  ) : messages.length === 0 ? (
                    <p className="py-10 text-center text-sm text-stone-600">لا توجد رسائل بعد.</p>
                  ) : (
                  messages.map((message, index) => {
                    const out = message.direction === 'out'
                    const showDay =
                      index === 0 || dayKey(message.created_at) !== dayKey(messages[index - 1].created_at)
                    const menuOpen = openMenuId === message.id
                    const reaction = metaPayload(message).reaction
                    const isTemp = String(message.id).startsWith('temp-')
                    const selected = selectedIds.includes(message.id)
                    const menuButton = selecting ? null : (
                      <button
                        onClick={(e) => {
                          setAttachMenuOpen(false)
                          const rect = e.currentTarget.getBoundingClientRect()
                          setMenuUp(window.innerHeight - rect.bottom < 400)
                          setOpenMenuId(menuOpen ? null : message.id)
                        }}
                        className="mt-1 shrink-0 rounded-full bg-white/80 p-1 text-stone-500 shadow-sm ring-1 ring-stone-200/80 transition-colors hover:bg-white hover:text-stone-800"
                        title="خيارات الرسالة"
                        aria-label="خيارات الرسالة"
                      >
                        <FiMoreHorizontal size={16} />
                      </button>
                    )
                    return (
                      <Fragment key={message.id}>
                        {showDay && (
                          <div className="flex justify-center py-1">
                            <span className="rounded-full bg-white/90 px-3 py-1 text-xs font-bold text-stone-600 shadow-sm ring-1 ring-stone-200/70">
                              {dayLabel(message.created_at)}
                            </span>
                          </div>
                        )}
                      <div
                        className={`flex rounded-2xl px-2 py-1 transition-colors ${
                          out ? 'justify-start' : 'justify-end'
                        } ${selected ? 'bg-brand-600/15' : ''}`}
                        onClickCapture={(event) => {
                          if (suppressBubbleClickRef.current) {
                            suppressBubbleClickRef.current = false
                            event.preventDefault()
                            event.stopPropagation()
                            return
                          }
                          if (!selecting) return
                          event.preventDefault()
                          event.stopPropagation()
                          toggleSelected(message)
                        }}
                      >
                        <div className="relative flex max-w-[85%] items-start gap-1">
                          {!out && menuButton}
                          <div
                            onPointerDown={(event) => beginLongPress(message, event)}
                            onPointerMove={moveLongPress}
                            onPointerUp={cancelLongPress}
                            onPointerCancel={cancelLongPress}
                            onPointerLeave={cancelLongPress}
                            onContextMenu={(event) => {
                              if (selecting) event.preventDefault()
                            }}
                            className={`relative min-w-0 flex-1 overflow-hidden rounded-2xl px-3.5 py-2.5 text-sm shadow-sm [-webkit-touch-callout:none] ${
                              out ? 'bubble-out' : 'bubble-in'
                            } ${selected ? 'ring-2 ring-brand-600' : ''}`}
                          >
                            <MessageContent message={message} />
                            {selected && (
                              <span className="pointer-events-none absolute inset-0 bg-brand-600/15" aria-hidden="true" />
                            )}
                          </div>
                          {selected && (
                            <span
                              className="absolute -top-2 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-white shadow-sm ring-2 ring-white"
                              style={out ? { insetInlineStart: '-0.5rem' } : { insetInlineEnd: '-0.5rem' }}
                              aria-label="رسالة محددة"
                            >
                              <FiCheck size={15} />
                            </span>
                          )}
                          {out && menuButton}
                          {/* Reaction chip (mine or the customer's) on the bubble's bottom corner. Tapping my own removes it. */}
                          {reaction?.emoji && (
                            <button
                              type="button"
                              onClick={() => reaction.by === 'me' && sendReaction(message, reaction.emoji)}
                              className={`absolute -bottom-2.5 z-10 flex h-6 min-w-6 items-center justify-center rounded-full bg-white px-1.5 text-sm shadow-sm ring-1 ring-stone-200 ${
                                out ? 'right-2' : 'left-2'
                              } ${reaction.by === 'me' ? 'cursor-pointer' : 'cursor-default'}`}
                              title={reaction.by === 'me' ? 'إزالة التفاعل' : 'تفاعل العميل'}
                            >
                              {reaction.emoji}
                            </button>
                          )}
                          {menuOpen && (
                            <div
                              className={`absolute z-30 w-[224px] max-w-[calc(100vw-2rem)] rounded-2xl bg-white py-1.5 shadow-pop ring-1 ring-stone-200 ${
                                menuUp ? 'bottom-9' : 'top-9'
                              } ${out ? 'right-0' : 'left-0'}`}
                            >
                              {!isTemp && !isSelfChat && (
                                <>
                                  <div className="flex items-center justify-between px-3 pb-1 pt-1.5">
                                    {REACT_EMOJIS.map((emoji) => {
                                      const active =
                                        reaction?.by === 'me' && reaction?.emoji === emoji
                                      return (
                                        <button
                                          key={emoji}
                                          onClick={() => sendReaction(message, emoji)}
                                          className={`rounded-full p-1 text-xl leading-none transition-transform hover:scale-125 ${
                                            active ? 'bg-brand-50 ring-1 ring-brand-200' : ''
                                          }`}
                                          aria-label={`تفاعل ${emoji}`}
                                        >
                                          {emoji}
                                        </button>
                                      )
                                    })}
                                  </div>
                                  <div className="mx-3 my-1 border-t border-stone-100" />
                                </>
                              )}
                              {/* My chat is local-only: no reply, reaction
                                  or edit — but a note can be forwarded to
                                  a customer, and deleted. */}
                              {!isSelfChat && (
                                <button
                                  onClick={() => startReply(message)}
                                  className="flex w-full items-center gap-2.5 px-3 py-2 text-right text-sm font-medium text-stone-700 transition-colors hover:bg-stone-50"
                                >
                                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-100 text-stone-600">
                                    <FiCornerUpLeft size={15} />
                                  </span>
                                  رد
                                </button>
                              )}
                              {!isTemp && message.type !== 'template' && (
                                <button
                                  onClick={() => openForward(message)}
                                  className="flex w-full items-center gap-2.5 px-3 py-2 text-right text-sm font-medium text-stone-700 transition-colors hover:bg-stone-50"
                                >
                                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-100 text-stone-600">
                                    <FiShare size={15} />
                                  </span>
                                  إعادة توجيه
                                </button>
                              )}
                              {!isSelfChat && (
                                <>
                                  {out && message.type === 'text' && (
                                    <button
                                      onClick={() => startEdit(message)}
                                      className="flex w-full items-center gap-2.5 px-3 py-2 text-right text-sm font-medium text-stone-700 transition-colors hover:bg-stone-50"
                                    >
                                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-100 text-stone-600">
                                        <FiEdit size={15} />
                                      </span>
                                      تعديل
                                    </button>
                                  )}
                                  <div className="mx-3 my-1 border-t border-stone-100" />
                                </>
                              )}
                              <button
                                onClick={() => startSelection(message)}
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-right text-sm font-medium text-stone-700 transition-colors hover:bg-stone-50"
                              >
                                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-100 text-stone-600">
                                  <FiCheckCircle size={15} />
                                </span>
                                تحديد
                              </button>
                              <button
                                onClick={() => deleteMessage(message)}
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-right text-sm font-medium text-red-600 transition-colors hover:bg-red-50"
                              >
                                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600">
                                  <FiTrash size={15} />
                                </span>
                                حذف
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                      </Fragment>
                    )
                  })
                )}
                </div>
                {activeCustomer && !isAtBottom && !attachMenuOpen && (
                  <button
                    type="button"
                    onClick={scrollToBottom}
                    className="absolute bottom-4 left-4 z-30 flex h-11 w-11 items-center justify-center rounded-full bg-white text-brand-700 shadow-pop ring-1 ring-stone-200 transition-transform hover:scale-105"
                    aria-label="الانتقال إلى آخر رسالة"
                    title="آخر الرسائل"
                  >
                    <FiArrowDown size={20} />
                  </button>
                )}
              </div>

              <div className="sticky bottom-0 z-10 border-t border-stone-100 bg-white p-3">
                {/* 24h window alert — lives ONLY inside this chat. When the
                    window has closed, a free-form message cannot reach the
                    customer (Meta drops it), so the banner says so and
                    offers a template instead. Leaving the chat unmounts
                    this whole screen, so the alert disappears with it. */}
                {!isSelfChat && !windowOpen && (
                  <div className="mb-2 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-sm ring-1 ring-amber-200">
                    <FiAlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600" />
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-amber-800">انتهت النافذة المجانية (٢٤ ساعة)</p>
                      <p className="text-amber-700">الرسائل العادية لن تصل إلى هذا العميل — أرسل قالباً (رسالة مدفوعة) ليستلمها.</p>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => navigate(`/send?customer=${activeId}`)}
                      className="shrink-0"
                    >
                      إرسال قالب
                    </Button>
                  </div>
                )}
                {recordingError && (
                  <div className="mb-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
                    {recordingError}
                  </div>
                )}
                {isRecording && (
                  <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm">
                    <span className="flex min-w-0 items-center gap-2 font-bold text-red-700">
                      <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500" />
                      جارٍ التسجيل... {formatRecordTime(recordingSecs)}
                      <span
                        className="inline-flex h-2 w-16 shrink-0 items-center overflow-hidden rounded-full bg-red-200"
                        title="مستوى صوت الميكروفون — لو الشريط مش بيتحرك يبقى الميكروفون مش بيلقط صوت"
                      >
                        <span
                          className="h-full bg-red-500 transition-[width] duration-100"
                          style={{ width: `${micLevel}%` }}
                        />
                      </span>
                    </span>
                    <div className="flex shrink-0 gap-2">
                      <Button size="sm" onClick={stopRecording}>
                        إيقاف
                      </Button>
                      <Button size="sm" variant="ghost" onClick={cancelRecording}>
                        إلغاء
                      </Button>
                    </div>
                  </div>
                )}
                {recorded && !isRecording && (
                  <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm">
                    <audio controls src={recorded.url} className="h-9 min-w-0 flex-1" />
                    <div className="flex shrink-0 gap-2">
                      {/* Send from the main send button below (same as text);
                          this only discards the recording. */}
                      <Button size="sm" variant="ghost" onClick={discardRecorded}>
                        إلغاء
                      </Button>
                    </div>
                  </div>
                )}
                {replyingTo && !editingMessage && (
                  <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-brand-50 px-3 py-2 text-sm">
                    <span className="min-w-0 truncate text-stone-700">
                      <span className="font-bold">رد على: </span>
                      {replyingTo.body || 'رسالة وسائط'}
                    </span>
                    <button
                      onClick={() => setReplyingTo(null)}
                      className="shrink-0 rounded-lg p-1 text-stone-500 hover:bg-white"
                      aria-label="إلغاء الرد"
                    >
                      <FiX size={16} />
                    </button>
                  </div>
                )}
                {editingMessage && (
                  <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm">
                    <span className="font-bold text-amber-800">تعديل الرسالة</span>
                    <button
                      onClick={cancelEdit}
                      className="shrink-0 rounded-lg p-1 text-stone-500 hover:bg-white"
                      aria-label="إلغاء التعديل"
                    >
                      <FiX size={16} />
                    </button>
                  </div>
                )}
                <div ref={attachRef} className="relative">
                  {attachMenuOpen && !editingMessage && (
                    <div className="absolute inset-x-0 bottom-full z-30 mb-2">
                      <div className="flex items-stretch gap-1 rounded-2xl bg-white p-1.5 shadow-pop ring-1 ring-stone-200">
                        <button
                          type="button"
                          onClick={() => {
                            setAttachMenuOpen(false)
                            if (isRecording) stopRecording()
                            else startRecording()
                          }}
                          disabled={activeCustomer.blocked}
                          className="flex flex-1 flex-col items-center gap-1 rounded-xl px-1 py-2 transition-colors hover:bg-stone-50 disabled:opacity-50"
                        >
                          <span
                            className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                              isRecording ? 'bg-red-100 text-red-700' : 'bg-red-50 text-red-600'
                            }`}
                          >
                            <FiMic size={18} />
                          </span>
                          <span className="text-[11px] font-bold text-stone-600">
                            {isRecording ? 'إيقاف التسجيل' : 'صوتية'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAttachMenuOpen(false)
                            if (requireWindow()) setCameraOpen(true)
                          }}
                          disabled={activeCustomer.blocked || sending}
                          className="flex flex-1 flex-col items-center gap-1 rounded-xl px-1 py-2 transition-colors hover:bg-stone-50 disabled:opacity-50"
                        >
                          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                            <FiCamera size={18} />
                          </span>
                          <span className="text-[11px] font-bold text-stone-600">كاميرا</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAttachMenuOpen(false)
                            galleryInputRef.current?.click()
                          }}
                          disabled={activeCustomer.blocked || sending}
                          className="flex flex-1 flex-col items-center gap-1 rounded-xl px-1 py-2 transition-colors hover:bg-stone-50 disabled:opacity-50"
                        >
                          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                            <FiImage size={18} />
                          </span>
                          <span className="text-[11px] font-bold text-stone-600">معرض</span>
                        </button>
                        {/* Location and contact cards go through WhatsApp, so
                            they are not available in my chat (local only). */}
                        {!isSelfChat && (
                          <button
                            type="button"
                            onClick={() => {
                              setAttachMenuOpen(false)
                              sendLocation()
                            }}
                            disabled={activeCustomer.blocked || sending || sendingLocation}
                            className="flex flex-1 flex-col items-center gap-1 rounded-xl px-1 py-2 transition-colors hover:bg-stone-50 disabled:opacity-50"
                          >
                            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                              <FiMapPin size={18} />
                            </span>
                            <span className="text-[11px] font-bold text-stone-600">موقع</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setAttachMenuOpen(false)
                            fileInputRef.current?.click()
                          }}
                          disabled={activeCustomer.blocked || sending}
                          className="flex flex-1 flex-col items-center gap-1 rounded-xl px-1 py-2 transition-colors hover:bg-stone-50 disabled:opacity-50"
                        >
                          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                            <FiPaperclip size={18} />
                          </span>
                          <span className="text-[11px] font-bold text-stone-600">ملف</span>
                        </button>
                        {!isSelfChat && (
                          <button
                            type="button"
                            onClick={() => {
                              setAttachMenuOpen(false)
                              openContactPicker()
                            }}
                            disabled={activeCustomer.blocked || sending}
                            className="flex flex-1 flex-col items-center gap-1 rounded-xl px-1 py-2 transition-colors hover:bg-stone-50 disabled:opacity-50"
                          >
                            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
                              <FiUser size={18} />
                            </span>
                            <span className="text-[11px] font-bold text-stone-600">جهة اتصال</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  <form onSubmit={handleSend} className="flex items-end gap-2">
                    <Textarea
                      ref={inputRef}
                      value={reply}
                      onChange={(e) => setReply(e.target.value)}
                      placeholder={
                        editingMessage
                          ? 'عدّل الرسالة...'
                          : isSelfChat
                            ? 'اكتب رسالة لنفسك...'
                            : activeCustomer.blocked
                              ? 'هذا العميل محظور — ألغِ الحظر للمراسلة'
                              : 'اكتب ردك هنا...'
                      }
                      disabled={activeCustomer.blocked}
                      rows={1}
                      className="thin-scroll min-w-0 flex-1 resize-none overflow-y-auto"
                    />
                    {!editingMessage && (
                      <Button
                        type="button"
                        variant="secondary"
                        className={`shrink-0 px-3 ${attachMenuOpen ? 'bg-brand-50 text-brand-700 ring-brand-600/30' : ''}`}
                        onClick={() => {
                          setOpenMenuId(null)
                          setAttachMenuOpen((v) => !v)
                        }}
                        title="إرفاق صورة أو فيديو أو ملف أو موقع أو رسالة صوتية"
                        aria-label="إرفاق"
                        aria-expanded={attachMenuOpen}
                        disabled={activeCustomer.blocked}
                      >
                        <FiPaperclip size={17} />
                      </Button>
                    )}
                    <Button
                      type="submit"
                      disabled={sending || (!reply.trim() && !isRecording && !recorded) || activeCustomer.blocked}
                      className="shrink-0"
                      // Don't let the send button steal focus from the input —
                      // the keyboard must stay open after sending.
                      onMouseDown={(e) => e.preventDefault()}
                    >
                      {isRecording || recorded ? 'إرسال الصوتية' : editingMessage ? 'حفظ التعديل' : 'إرسال'}
                    </Button>
                  </form>
                </div>
                {/* File inputs are visually hidden but NOT display:none: a
                    display:none input's programmatic click does not reliably
                    open the picker in the Android WebView. */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.odt,.ods,.odp"
                  className="pointer-events-none absolute h-px w-px opacity-0"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) sendMediaFile(f)
                    e.target.value = ''
                  }}
                />
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*,video/*"
                  capture="environment"
                  className="pointer-events-none absolute h-px w-px opacity-0"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) sendMediaFile(f)
                    e.target.value = ''
                  }}
                />
                <input
                  ref={galleryInputRef}
                  type="file"
                  accept="image/*,video/*"
                  className="pointer-events-none absolute h-px w-px opacity-0"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) sendMediaFile(f)
                    e.target.value = ''
                  }}
                />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Click-away layer for the open message menu */}
      {openMenuId !== null && <div className="fixed inset-0 z-20" onClick={() => setOpenMenuId(null)} />}

      <CameraCapture
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={(file) => sendMediaFile(file)}
        onFallback={() => {
          setCameraOpen(false)
          showToast('تعذّر فتح الكاميرا داخل التطبيق، سيتم فتح كاميرا الهاتف.')
          setTimeout(() => cameraInputRef.current?.click(), 0)
        }}
      />

      {/* 24h window alert: shown when a free-form send is attempted after
          the window closed. It never goes to the customer — it is only
          for the owner, inside this chat. */}
      <Modal open={showWindowAlert} onClose={() => setShowWindowAlert(false)} title="النافذة المجانية انتهت">
        <div className="flex items-start gap-3">
          <FiAlertTriangle size={22} className="mt-0.5 shrink-0 text-amber-600" />
          <div>
            <p className="font-bold text-stone-900">انتهت الـ ٢٤ ساعة منذ آخر رسالة من العميل أو آخر قالب أرسلته له.</p>
            <p className="mt-1 text-stone-600">لو بعت رسالة عادية دلوقتي مش هتوصل للعميل — واتساب بيرفض الرسائل العادية خارج النافذة. لازم تبعت قالب (رسالة مدفوعة) عشان يستلمها، وبعدها هتتفتح نافذة جديدة ٢٤ ساعة.</p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setShowWindowAlert(false)}>
            إلغاء
          </Button>
          <Button
            onClick={() => {
              setShowWindowAlert(false)
              navigate(`/send?customer=${activeId}`)
            }}
          >
            إرسال قالب
          </Button>
        </div>
      </Modal>

      {/* Customer profile — WhatsApp-style. Never shows the BSUID. */}
      <Modal
        open={profileOpen && !!activeCustomer && !isSelfChat}
        onClose={() => setProfileOpen(false)}
        title="بروفايل العميل"
      >
        {activeCustomer && !isSelfChat && (
          <div className="flex flex-col items-center text-center">
            <CustomerAvatar name={displayName(activeCustomer)} id={activeCustomer.id} size="lg" />
            <p className="mt-3 max-w-full truncate text-xl font-extrabold text-stone-900">
              {displayName(activeCustomer)}
            </p>
            {activeCustomer.username && (
              <p className="mt-0.5 text-sm text-stone-600" dir="ltr">
                @{activeCustomer.username}
              </p>
            )}
            {activeCustomer.blocked && (
              <span className="mt-2 rounded-full bg-red-50 px-2.5 py-1 text-xs font-bold text-red-700">
                محظور
              </span>
            )}
            <div className="mt-5 w-full space-y-2 text-right">
              {activeCustomer.phone ? (
                <div className="flex items-center gap-2 rounded-2xl bg-sand/70 px-4 py-3">
                  <FiPhone size={17} className="shrink-0 text-brand-700" />
                  <span className="min-w-0 flex-1 truncate font-bold text-stone-900" dir="ltr">
                    {activeCustomer.phone}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyPhone(activeCustomer.phone)}
                    className="flex shrink-0 items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-sm font-bold text-brand-700 ring-1 ring-stone-200 transition-colors hover:bg-brand-50"
                  >
                    <FiCopy size={15} /> نسخ الرقم
                  </button>
                  <a
                    href={`tel:${activeCustomer.phone}`}
                    className="shrink-0 rounded-lg bg-white p-2 text-brand-700 ring-1 ring-stone-200 transition-colors hover:bg-brand-50"
                    aria-label="اتصال بالعميل"
                    title="اتصال"
                  >
                    <FiPhone size={15} />
                  </a>
                </div>
              ) : (
                <p className="rounded-2xl bg-sand/70 px-4 py-3 text-sm text-stone-600">
                  العميل ده بيكلمنا باليوزر ومخفي رقمه.
                </p>
              )}
              {activeCustomer.city && (
                <div className="flex items-center gap-2 rounded-2xl bg-sand/70 px-4 py-3">
                  <FiMapPin size={17} className="shrink-0 text-brand-700" />
                  <span className="font-bold text-stone-900">{activeCustomer.city}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={forwardingMessages.length > 0}
        onClose={() => {
          if (!forwardSending) setForwardingMessages([])
        }}
        title={forwardingMessages.length > 1 ? `إعادة توجيه ${forwardingMessages.length} رسالة` : 'إعادة توجيه'}
      >
        {forwardError && (
          <div className="mb-3">
            <Alert>{forwardError}</Alert>
          </div>
        )}
        {forwardProgress && (
          <div className="mb-3 flex items-center gap-2 rounded-xl bg-brand-50 px-3 py-2 text-sm font-bold text-brand-700">
            <Spinner className="h-4 w-4" /> {forwardProgress}
          </div>
        )}
        <Input
          value={forwardSearch}
          onChange={(e) => setForwardSearch(e.target.value)}
          placeholder="ابحث عن عميل بالاسم أو الرقم..."
          disabled={forwardSending}
        />
        {forwardLoading ? (
          <LoadingState />
        ) : forwardCustomers.length === 0 ? (
          <EmptyState title="لا يوجد عملاء" subtitle="جرّب كلمة بحث مختلفة." />
        ) : (
          <ul className="mt-3 divide-y divide-stone-50">
            {forwardCustomers.map((customer) => (
              <li key={customer.id}>
                <button
                  onClick={() => doForward(customer)}
                  disabled={forwardSending}
                  className="w-full px-3 py-2.5 text-right transition-colors hover:bg-stone-50 disabled:opacity-50"
                >
                  <span className="block truncate font-bold text-stone-900">{displayName(customer)}</span>
                  <span className="mt-0.5 block truncate text-xs text-stone-600" dir="ltr">
                    {displaySub(customer)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Modal>

      {/* Pick a customer to send as a contact card in this chat */}
      <Modal open={contactPickerOpen} onClose={() => setContactPickerOpen(false)} title="إرسال جهة اتصال">
        <Input
          value={contactSearch}
          onChange={(e) => setContactSearch(e.target.value)}
          placeholder="ابحث عن عميل بالاسم أو الرقم..."
        />
        {contactLoading ? (
          <LoadingState />
        ) : contactCustomers.length === 0 ? (
          <EmptyState title="لا يوجد عملاء" subtitle="جرّب كلمة بحث مختلفة." />
        ) : (
          <ul className="mt-3 divide-y divide-stone-50">
            {contactCustomers.map((customer) => (
              <li key={customer.id}>
                <button
                  onClick={() => sendContact(customer)}
                  disabled={contactSending}
                  className="w-full px-3 py-2.5 text-right transition-colors hover:bg-stone-50 disabled:opacity-50"
                >
                  <span className="block truncate font-bold text-stone-900">{displayName(customer)}</span>
                  <span className="mt-0.5 block truncate text-xs text-stone-600" dir="ltr">
                    {displaySub(customer)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </div>
  )
}
