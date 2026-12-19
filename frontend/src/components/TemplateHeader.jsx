import { useEffect, useState } from 'react'
import { FiImage, FiVideo } from 'react-icons/fi'
import api from '../lib/api'
import { highlightVariables } from '../lib/format'
import { Spinner } from './ui'

// Preview of a template's header (text / image / video), shown above the
// body in the templates list and on the Send page — the same layout the
// customer sees. Header media is stored on the server and fetched with
// auth as a blob (like chat media).
export default function TemplateHeader({ template }) {
  const [url, setUrl] = useState(null)
  const [failed, setFailed] = useState(false)
  const isMedia = template?.header_type === 'image' || template?.header_type === 'video'

  useEffect(() => {
    if (!isMedia || !template?.has_header_media) return undefined
    let alive = true
    let objectUrl = null
    api
      .get(`/templates/${template.id}/header-media`, { responseType: 'blob' })
      .then((res) => {
        objectUrl = window.URL.createObjectURL(res.data)
        if (alive) setUrl(objectUrl)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
      if (objectUrl) window.URL.revokeObjectURL(objectUrl)
    }
  }, [template?.id, template?.has_header_media, isMedia])

  if (!template?.header_type) return null

  if (template.header_type === 'text') {
    if (!template.header_text) return null
    return (
      <p className="mb-1.5 font-extrabold text-stone-900">
        <span dangerouslySetInnerHTML={{ __html: highlightVariables(template.header_text) }} />
      </p>
    )
  }

  if (!template.has_header_media || failed) {
    return (
      <p className="mb-1.5 flex items-center gap-1.5 font-bold text-stone-500">
        {template.header_type === 'video' ? <FiVideo size={16} /> : <FiImage size={16} />}
        {template.header_type === 'video' ? 'هيدر فيديو' : 'هيدر صورة'}
      </p>
    )
  }
  if (!url) {
    return (
      <span className="mb-1.5 inline-flex items-center gap-2 text-stone-500">
        <Spinner className="h-4 w-4" /> جارٍ تحميل الهيدر...
      </span>
    )
  }
  return template.header_type === 'video' ? (
    <video controls src={url} preload="metadata" className="mb-2 max-h-56 w-full rounded-xl object-cover" />
  ) : (
    <img src={url} alt="صورة هيدر القالب" className="mb-2 max-h-56 w-full rounded-xl object-cover" />
  )
}
