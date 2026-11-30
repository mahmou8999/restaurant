import { useEffect, useRef, useState } from 'react'
import { FiArrowRight, FiCheck, FiMessageSquare, FiMic, FiPause, FiPlay, FiPlus, FiSlash, FiTrash2 } from 'react-icons/fi'
import api, { errorMessage, listOf, payloadOf } from '../lib/api'
import { formatTime } from '../lib/format'
import { Alert, Button, Card, EmptyState, Input, Label, LoadingState, Modal, Spinner, Textarea } from '../components/ui'

function VoiceNote({ messageId, label }) {
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const audioRef = useRef(null)

  const play = async () => {
    if (playing && audioRef.current) {
      audioRef.current.pause()
      setPlaying(false)
      return
    }
    setLoading(true)
    setError(false)
    try {
      const res = await api.get(`/media/${messageId}`, { responseType: 'blob' })
      const url = window.URL.createObjectURL(res.data)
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

export default function Conversations() {
  const [customers, setCustomers] = useState([])
  const [activeId, setActiveId] = useState(null)
  const [activeCustomer, setActiveCustomer] = useState(null)
  const [messages, setMessages] = useState([])
  const [loadingList, setLoadingList] = useState(true)
  const [loadingChat, setLoadingChat] = useState(false)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [reply, setReply] = useState('')
  const [sending, setSending] = useState(false)
  // New-message modal: start a free-form conversation with any customer
  // (or a new phone number) without a template, like regular WhatsApp.
  const [newMsgOpen, setNewMsgOpen] = useState(false)
  const [newMsgQuery, setNewMsgQuery] = useState('')
  const [newMsgResults, setNewMsgResults] = useState([])
  const [newMsgSelected, setNewMsgSelected] = useState(null)
  const [newMsgPhone, setNewMsgPhone] = useState('')
  const [newMsgBody, setNewMsgBody] = useState('')
  const [newMsgSending, setNewMsgSending] = useState(false)
  const [newMsgError, setNewMsgError] = useState('')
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
  const chatEndRef = useRef(null)

  const loadList = async (q = '') => {
    try {
      const res = await api.get('/conversations', { params: { search: q || undefined } })
      setCustomers(listOf(payloadOf(res)))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoadingList(false)
    }
  }

  useEffect(() => {
    loadList()
  }, [])

  const loadChat = async (id, showSpinner = true) => {
    if (showSpinner) setLoadingChat(true)
    try {
      const res = await api.get(`/conversations/${id}`)
      const data = payloadOf(res)
      setActiveCustomer(data.customer)
      setMessages(data.messages?.data || [])
      setActiveId(id)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      if (showSpinner) setLoadingChat(false)
    }
  }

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
          loadList()
          if (activeIdRef.current) loadChat(activeIdRef.current, false)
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

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const sendText = async (e) => {
    e.preventDefault()
    if (!reply.trim() || !activeId) return
    setSending(true)
    setError('')
    try {
      await api.post(`/conversations/${activeId}/messages`, { type: 'text', body: reply.trim() })
      setReply('')
      await loadChat(activeId, false)
      loadList()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSending(false)
    }
  }

  const sendAudio = async () => {
    if (!recorded || !activeId) return
    setSending(true)
    setError('')
    try {
      const file = new File([recorded.blob], `voice-note.${recorded.ext}`, { type: recorded.blob.type })
      const formData = new FormData()
      formData.append('type', 'audio')
      formData.append('audio', file)
      await api.post(`/conversations/${activeId}/messages`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      if (recorded.url) window.URL.revokeObjectURL(recorded.url)
      setRecorded(null)
      await loadChat(activeId, false)
      loadList()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSending(false)
    }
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
        setRecorded({ blob, url, ext: extForMime(type) })
        setIsRecording(false)
        setRecordingSecs(0)
        stopRecordTracks()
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

  const closeChat = () => {
    setActiveId(null)
    setActiveCustomer(null)
    setMessages([])
  }

  // Delete the whole conversation from the system (local copy only —
  // messages already on the customer's phone are untouched).
  const deleteChat = async () => {
    if (!activeCustomer) return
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

  // Search all customers (not just ones with chats) for the new-message modal.
  const searchNewMsgCustomers = async (q) => {
    setNewMsgQuery(q)
    setNewMsgSelected(null)
    if (!q.trim()) {
      setNewMsgResults([])
      return
    }
    try {
      const res = await api.get('/customers', { params: { search: q, per_page: 8 } })
      setNewMsgResults(listOf(payloadOf(res)))
    } catch {
      setNewMsgResults([])
    }
  }

  // Send a free-form message without a template, like regular WhatsApp.
  // Works when the customer messaged within the last 24h (open window).
  // If there is no open window Meta rejects it — then send a template
  // from the Send page instead.
  const sendNewMessage = async () => {
    const body = newMsgBody.trim()
    if (!body) return
    setNewMsgSending(true)
    setNewMsgError('')
    try {
      let customerId = newMsgSelected?.id
      if (!customerId) {
        const phone = newMsgPhone.trim()
        if (!phone) {
          setNewMsgError('اختار عميل من القائمة أو اكتب رقم جوال.')
          setNewMsgSending(false)
          return
        }
        const created = await api.post('/customers', { name: phone, phone })
        customerId = payloadOf(created)?.id
        if (!customerId) throw new Error('تعذّر إضافة العميل.')
      }
      await api.post(`/conversations/${customerId}/messages`, { type: 'text', body })
      setNewMsgOpen(false)
      setNewMsgQuery('')
      setNewMsgResults([])
      setNewMsgSelected(null)
      setNewMsgPhone('')
      setNewMsgBody('')
      await loadList()
      await loadChat(customerId)
    } catch (err) {
      setNewMsgError(errorMessage(err))
    } finally {
      setNewMsgSending(false)
    }
  }

  const filtered = customers.filter(
    (c) => !search.trim() || c.name.includes(search) || (c.phone || '').includes(search),
  )

  return (
    <div>
      {error && (
        <div className="mb-4">
          <Alert>{error}</Alert>
        </div>
      )}

      <div className="grid h-[calc(100dvh-60px)] grid-cols-1 gap-4 p-4 md:h-dvh md:p-5 lg:grid-cols-3">
        {/* Customer list — hidden on mobile while a chat is open */}
        <Card className={`flex min-h-0 flex-col overflow-hidden ${activeCustomer ? 'hidden md:block' : ''}`}>
          <div className="shrink-0 space-y-2 border-b border-stone-100 p-3">
            <Button
              className="w-full"
              onClick={() => {
                setNewMsgError('')
                setNewMsgOpen(true)
              }}
            >
              <FiPlus size={16} /> رسالة جديدة
            </Button>
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث عن عميل..."
            />
          </div>
          {loadingList ? (
            <LoadingState />
          ) : filtered.length === 0 ? (
            <EmptyState title="لا توجد محادثات" subtitle="ستظهر هنا المحادثات عندما يراسلك العملاء أو بعد أول إرسال." />
          ) : (
            <ul className="thin-scroll min-h-0 flex-1 divide-y divide-stone-50 overflow-y-auto">
              {filtered.map((customer) => {
                const last = customer.messages?.[0]
                return (
                  <li key={customer.id}>
                    <button
                      onClick={() => loadChat(customer.id)}
                      className={`w-full px-4 py-3 text-right transition-colors hover:bg-stone-50 ${
                        activeId === customer.id ? 'bg-brand-50/70' : ''
                      }`}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate font-bold text-stone-900">{displayName(customer)}</span>
                        <span className="shrink-0 text-xs text-stone-600">{last ? formatTime(last.created_at) : ''}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-sm text-stone-600">
                        {last?.body || '—'}
                      </span>
                      <span className="mt-0.5 block text-xs text-stone-600" dir="ltr">
                        {displaySub(customer)}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        {/* Chat — hidden on mobile until a conversation is picked */}
        <Card className={`${activeCustomer ? 'flex' : 'hidden md:flex'} min-h-0 flex-col overflow-hidden lg:col-span-2`}>
          {!activeCustomer ? (
            <EmptyState title="اختر محادثة" subtitle="اختر عميلاً من القائمة لعرض الرسائل والرد عليه." />
          ) : (
            <>
              <div className="flex items-center justify-between gap-3 border-b border-stone-100 px-4 py-3.5 md:px-5">
                <div className="flex min-w-0 items-center gap-2">
                  {/* Back to the list — mobile only */}
                  <button
                    onClick={closeChat}
                    className="shrink-0 rounded-lg p-1.5 text-stone-600 hover:bg-sand hover:text-stone-800 md:hidden"
                    aria-label="العودة إلى المحادثات"
                  >
                    <FiArrowRight size={20} />
                  </button>
                  <div className="min-w-0">
                    <p className="truncate font-bold text-stone-900">{displayName(activeCustomer)}</p>
                    <p className="truncate text-xs text-stone-600" dir="ltr">
                      {displaySub(activeCustomer)}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {activeCustomer.blocked && (
                    <span className="rounded-full bg-red-50 px-2.5 py-1 text-xs font-bold text-red-700">
                      محظور
                    </span>
                  )}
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
                  <button
                    onClick={deleteChat}
                    className="rounded-lg p-2 text-stone-500 transition-colors hover:bg-red-50 hover:text-red-700"
                    title="حذف المحادثة من النظام"
                    aria-label="حذف المحادثة"
                  >
                    <FiTrash2 size={18} />
                  </button>
                  <span className="hidden rounded-full bg-success-50 px-2.5 py-1 text-xs font-bold text-success-700 sm:inline">
                    واتساب رسمي
                  </span>
                </div>
              </div>

              <div className="thin-scroll min-h-0 flex-1 space-y-3 overflow-y-auto bg-[#f0ebe3] p-4">
                {loadingChat ? (
                  <LoadingState />
                ) : messages.length === 0 ? (
                  <p className="py-10 text-center text-sm text-stone-600">لا توجد رسائل بعد.</p>
                ) : (
                  messages.map((message) => {
                    const out = message.direction === 'out'
                    return (
                      <div key={message.id} className={`flex ${out ? 'justify-start' : 'justify-end'}`}>
                        <div
                          className={`max-w-[75%] rounded-2xl px-3.5 py-2.5 text-sm shadow-sm ${
                            out ? 'bubble-out' : 'bubble-in'
                          }`}
                        >
                          {message.type === 'audio' ? (
                            <VoiceNote messageId={message.id} label={message.body} />
                          ) : (
                            <p className="whitespace-pre-wrap leading-relaxed text-stone-800">{message.body}</p>
                          )}
                          <p className="mt-1 flex items-center gap-0.5 text-left text-[11px] text-stone-500" dir="ltr">
                            {formatTime(message.created_at)}
                            {out && message.status === 'read' ? (
                              <span className="ms-1 flex items-center text-sky-500">
                                <FiCheck size={13} />
                                <FiCheck size={13} className="-ms-1.5" />
                              </span>
                            ) : out && message.status === 'delivered' ? (
                              <span className="ms-1 flex items-center">
                                <FiCheck size={13} />
                                <FiCheck size={13} className="-ms-1.5" />
                              </span>
                            ) : out ? (
                              <FiCheck size={13} className="ms-1" />
                            ) : (
                              ''
                            )}
                          </p>
                        </div>
                      </div>
                    )
                  })
                )}
                <div ref={chatEndRef} />
              </div>

              <div className="border-t border-stone-100 p-3">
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
                      <Button size="sm" onClick={sendAudio} disabled={sending}>
                        إرسال الصوتية
                      </Button>
                      <Button size="sm" variant="ghost" onClick={discardRecorded}>
                        إلغاء
                      </Button>
                    </div>
                  </div>
                )}
                <form onSubmit={sendText} className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    className={`shrink-0 ${isRecording ? 'bg-red-100 text-red-700 ring-red-300' : ''}`}
                    onClick={isRecording ? stopRecording : startRecording}
                    title={isRecording ? 'إيقاف التسجيل' : 'تسجيل رسالة صوتية'}
                    disabled={activeCustomer.blocked}
                  >
                    <FiMic size={17} />
                  </Button>
                  <Input
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    placeholder={activeCustomer.blocked ? 'هذا العميل محظور — ألغِ الحظر للمراسلة' : 'اكتب ردك هنا...'}
                    disabled={activeCustomer.blocked}
                  />
                  <Button type="submit" disabled={sending || !reply.trim() || activeCustomer.blocked} className="shrink-0">
                    إرسال
                  </Button>
                </form>
              </div>
            </>
          )}
        </Card>
      </div>

      {/* New message — start a free-form conversation without a template,
          like regular WhatsApp. Works when the customer messaged within
          the last 24h; otherwise send a template from the Send page. */}
      <Modal open={newMsgOpen} onClose={() => setNewMsgOpen(false)} title="رسالة جديدة">
        <div className="space-y-4">
          {newMsgError && (
            <Alert tone="danger">{newMsgError}</Alert>
          )}
          <div>
            <Label>ابحث عن عميل</Label>
            <Input
              value={newMsgQuery}
              onChange={(e) => searchNewMsgCustomers(e.target.value)}
              placeholder="اكتب اسم أو رقم..."
            />
            {newMsgResults.length > 0 && (
              <ul className="thin-scroll mt-2 max-h-44 divide-y divide-stone-50 overflow-y-auto rounded-xl border border-stone-100">
                {newMsgResults.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setNewMsgSelected(c)
                        setNewMsgQuery(displayName(c))
                        setNewMsgResults([])
                      }}
                      className={`w-full px-3 py-2 text-right hover:bg-stone-50 ${newMsgSelected?.id === c.id ? 'bg-brand-50/70' : ''}`}
                    >
                      <span className="block font-bold text-stone-900">{displayName(c)}</span>
                      <span className="block text-xs text-stone-600" dir="ltr">{displaySub(c)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {newMsgSelected && (
              <p className="mt-2 text-sm text-success-700">
                <FiCheck className="inline" size={14} /> هتبعت لـ {displayName(newMsgSelected)}
              </p>
            )}
          </div>
          <div>
            <Label>أو اكتب رقم جوال جديد</Label>
            <Input
              value={newMsgPhone}
              onChange={(e) => {
                setNewMsgPhone(e.target.value)
                setNewMsgSelected(null)
              }}
              dir="ltr"
              placeholder="+9665xxxxxxxx"
            />
          </div>
          <div>
            <Label>الرسالة</Label>
            <Textarea
              value={newMsgBody}
              onChange={(e) => setNewMsgBody(e.target.value)}
              rows={3}
              placeholder="اكتب رسالتك هنا..."
            />
          </div>
          <p className="text-xs text-stone-500">
            رسالة عادية بدون قالب — زي الواتساب العادي. بتوصل بس لو العميل بعتلك خلال آخر 24 ساعة (نافذة مفتوحة). لو مفيش نافذة مفتوحة، ابعتله قالب من صفحة «إرسال رسالة».
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setNewMsgOpen(false)}>إلغاء</Button>
            <Button onClick={sendNewMessage} disabled={newMsgSending || !newMsgBody.trim()}>
              {newMsgSending ? <Spinner className="h-4 w-4" /> : <><FiMessageSquare size={16} /> إرسال</>}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
