import { useEffect, useRef, useState } from 'react'
import { FiArrowRight, FiCheck, FiMic, FiPause, FiPlay } from 'react-icons/fi'
import api, { errorMessage, listOf, payloadOf } from '../lib/api'
import { formatTime } from '../lib/format'
import { Alert, Button, Card, EmptyState, Input, LoadingState, PageHeader, Spinner } from '../components/ui'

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
  const [audioFile, setAudioFile] = useState(null)
  const fileRef = useRef(null)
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
    if (!audioFile || !activeId) return
    setSending(true)
    setError('')
    try {
      const formData = new FormData()
      formData.append('type', 'audio')
      formData.append('audio', audioFile)
      await api.post(`/conversations/${activeId}/messages`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      setAudioFile(null)
      await loadChat(activeId, false)
      loadList()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSending(false)
    }
  }

  const closeChat = () => {
    setActiveId(null)
    setActiveCustomer(null)
    setMessages([])
  }

  const filtered = customers.filter(
    (c) => !search.trim() || c.name.includes(search) || c.phone.includes(search),
  )

  return (
    <div>
      <PageHeader title="المحادثات" subtitle="رد على عملائك بنص أو رسالة صوتية — الردود مسموحة داخل نافذة خدمة العملاء (24 ساعة)." />
      {error && (
        <div className="mb-4">
          <Alert>{error}</Alert>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Customer list — hidden on mobile while a chat is open */}
        <Card className={`overflow-hidden ${activeCustomer ? 'hidden md:block' : ''}`}>
          <div className="border-b border-stone-100 p-3">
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
            <ul className="thin-scroll max-h-[65vh] divide-y divide-stone-50 overflow-y-auto">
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
                        <span className="min-w-0 truncate font-bold text-stone-900">{customer.name}</span>
                        <span className="shrink-0 text-xs text-stone-600">{last ? formatTime(last.created_at) : ''}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-sm text-stone-600">
                        {last?.body || '—'}
                      </span>
                      <span className="mt-0.5 block text-xs text-stone-600" dir="ltr">
                        {customer.phone}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        {/* Chat — hidden on mobile until a conversation is picked */}
        <Card className={`${activeCustomer ? 'flex' : 'hidden md:flex'} flex-col overflow-hidden lg:col-span-2`}>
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
                    <p className="truncate font-bold text-stone-900">{activeCustomer.name}</p>
                    <p className="truncate text-xs text-stone-600" dir="ltr">
                      {activeCustomer.phone}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-success-50 px-2.5 py-1 text-xs font-bold text-success-700">
                  واتساب رسمي
                </span>
              </div>

              <div className="thin-scroll h-[55vh] flex-1 space-y-3 overflow-y-auto bg-[#f0ebe3] p-4">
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
                {audioFile && (
                  <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm">
                    <span className="flex min-w-0 items-center gap-1.5 font-bold text-amber-800">
                      <FiMic size={15} className="shrink-0" /> <span className="truncate">{audioFile.name}</span>
                    </span>
                    <div className="flex shrink-0 gap-2">
                      <Button size="sm" onClick={sendAudio} disabled={sending}>
                        إرسال الصوتية
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setAudioFile(null)}>
                        إلغاء
                      </Button>
                    </div>
                  </div>
                )}
                <form onSubmit={sendText} className="flex gap-2">
                  <Button type="button" variant="secondary" className="shrink-0" onClick={() => fileRef.current?.click()} title="إرسال رسالة صوتية">
                    <FiMic size={17} />
                  </Button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={(e) => setAudioFile(e.target.files?.[0] || null)}
                  />
                  <Input
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    placeholder="اكتب ردك هنا..."
                  />
                  <Button type="submit" disabled={sending || !reply.trim()} className="shrink-0">
                    إرسال
                  </Button>
                </form>
                <p className="mt-2 text-sm text-stone-500">
                  الرد النصي مجاني داخل نافذة الـ 24 ساعة بعد آخر رسالة من العميل. خارج النافذة يرفض
                  واتساب الرد ويجب إرسال قالب معتمد من صفحة الإرسال.
                </p>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  )
}
