import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { FiCheck, FiStar, FiX } from 'react-icons/fi'
import api, { errorMessage, listOf, payloadOf } from '../lib/api'
import { TEMPLATE_VARIABLE_LABELS, costPreview, formatMoney, formatNumber, highlightVariables } from '../lib/format'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Input,
  Label,
  LoadingState,
  PageHeader,
  Spinner,
} from '../components/ui'
import TemplateHeader from '../components/TemplateHeader'

// Must match SendBatchMessage::AUTO_CUSTOMER_NAME on the backend: the value
// the Send page sends for the name variable when "each customer's own name"
// is picked. The backend resolves it per recipient at send time.
const AUTO_CUSTOMER_NAME = '__AUTO_CUSTOMER_NAME__'

export default function Send() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [templates, setTemplates] = useState([])
  const [pendingTemplates, setPendingTemplates] = useState([])
  const [customers, setCustomers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedTemplate, setSelectedTemplate] = useState(null)
  const [variables, setVariables] = useState({})
  // Value for a text header's {{1}} variable (may hold the auto-name
  // sentinel, like the body name variable).
  const [headerVariable, setHeaderVariable] = useState('')
  const [selectedIds, setSelectedIds] = useState(new Set())
  const [selectAll, setSelectAll] = useState(false)
  // In select-all mode, customers the user unchecked stay excluded
  // while everyone else remains selected.
  const [excludedIds, setExcludedIds] = useState(new Set())
  const [search, setSearch] = useState('')
  const [sending, setSending] = useState(false)
  // Recipients load in pages (50 per page), never all at once — the old
  // code fetched 1000 customers in one response and rendered them all.
  // totalReceivable is the count "select all" actually sends to (the
  // backend's `all: true` ignores any search filter).
  const [totalReceivable, setTotalReceivable] = useState(0)
  // Receivable VIP customers (العملاء المميزين) for the one-tap select
  // button. The backend already excludes VIPs who opted out / were
  // excluded from offers, so this count is who would actually receive.
  const [vipCount, setVipCount] = useState(0)
  const [sendLoadingMore, setSendLoadingMore] = useState(false)
  const sendListRef = useRef(null)
  const sendPageRef = useRef(1)
  const sendHasMoreRef = useRef(true)
  const sendLoadingMoreRef = useRef(false)

  // One page of receivable customers (server-side search). mode 'replace'
  // is a fresh load (initial open / search changed); 'append' is the next
  // page when the user scrolls to the bottom of the list.
  const loadCustomers = async (q = '', { page = 1, mode = 'replace' } = {}) => {
    if (mode === 'append') {
      if (sendLoadingMoreRef.current || !sendHasMoreRef.current) return
      sendLoadingMoreRef.current = true
      setSendLoadingMore(true)
    }
    try {
      const res = await api.get('/customers', {
        params: { receivable: 1, per_page: 50, page, search: q || undefined },
      })
      const pageData = res.data
      const items = Array.isArray(pageData?.data) ? pageData.data : []
      const hasMore = pageData?.current_page < pageData?.last_page
      if (!q) setTotalReceivable(pageData?.total || 0)
      if (mode === 'append') {
        sendPageRef.current = page
        sendHasMoreRef.current = hasMore
        setCustomers((prev) => {
          const seen = new Set(prev.map((c) => c.id))
          return [...prev, ...items.filter((c) => !seen.has(c.id))]
        })
      } else {
        sendPageRef.current = 1
        sendHasMoreRef.current = hasMore
        setCustomers(items)
      }
      return items
    } catch (err) {
      setError(errorMessage(err))
      return []
    } finally {
      if (mode === 'append') {
        sendLoadingMoreRef.current = false
        setSendLoadingMore(false)
      }
    }
  }

  const handleSendListScroll = () => {
    const el = sendListRef.current
    if (!el) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= 200) {
      loadCustomers(search, { page: sendPageRef.current + 1, mode: 'append' })
    }
  }

  useEffect(() => {
    api.get('/templates')
      .then((tRes) => {
        // Only Meta-approved templates can be sent; the rest are shown
        // below as disabled with their approval status.
        // Templates deleted on Meta never show anywhere.
        const all = listOf(payloadOf(tRes)).filter((t) => t.status !== 'deleted')
        const tList = all.filter((t) => t.status === 'approved')
        setTemplates(tList)
        setPendingTemplates(all.filter((t) => t.status !== 'approved'))
        if (tList[0]) setSelectedTemplate(tList[0])
      })
      .catch((err) => setError(errorMessage(err)))
    api.get('/customers/vip')
      .then((r) => setVipCount(payloadOf(r)?.count || 0))
      .catch(() => {})
    loadCustomers('')
      .then((cList) => {
        // Deep link from a chat whose 24h window closed (?customer=<id>):
        // pre-select that customer so a template goes straight to him.
        // He may sit beyond page 1, so fetch him directly when needed.
        const preselect = Number(searchParams.get('customer'))
        if (!preselect) return
        if (cList.some((c) => c.id === preselect)) {
          setSelectedIds(new Set([preselect]))
          return
        }
        api.get(`/customers/${preselect}`)
          .then((r) => {
            const c = payloadOf(r)
            if (c?.id) {
              setCustomers((prev) => (prev.some((x) => x.id === c.id) ? prev : [c, ...prev]))
              setSelectedIds(new Set([preselect]))
            }
          })
          .catch(() => {})
      })
      .finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Searching is server-side (debounced) — the list reloads from page 1.
  useEffect(() => {
    const timer = setTimeout(() => {
      loadCustomers(search)
    }, 300)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search])

  // The server already searched; the loaded list IS the filtered list.
  const filteredCustomers = customers

  const recipientCount = selectAll
    ? Math.max(totalReceivable - excludedIds.size, 0)
    : selectedIds.size
  const preview = costPreview(recipientCount, selectedTemplate?.category)

  const templateVariables = selectedTemplate?.variables || []
  const variableLabels =
    TEMPLATE_VARIABLE_LABELS[selectedTemplate?.meta_template_name] || templateVariables.map((v) => `المتغير ${v}`)

  // The variable that holds the customer name (label "اسم العميل"), if any.
  // When it holds AUTO_CUSTOMER_NAME, the backend fills each recipient's
  // own stored name instead of one typed value for everyone.
  const nameVariable = templateVariables.find((v, i) => variableLabels[i] === 'اسم العميل')
  const isAutoName = nameVariable !== undefined && variables[nameVariable] === AUTO_CUSTOMER_NAME

  const toggleCustomer = (id) => {
    if (selectAll) {
      // Unchecking one customer excludes only that customer;
      // the rest of "select all" stays selected.
      setExcludedIds((prev) => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
      return
    }
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleAllVisible = () => {
    const visibleIds = filteredCustomers.map((c) => c.id)
    if (selectAll) {
      const allVisibleIncluded = visibleIds.every((id) => !excludedIds.has(id))
      setExcludedIds((prev) => {
        const next = new Set(prev)
        if (allVisibleIncluded) visibleIds.forEach((id) => next.add(id))
        else visibleIds.forEach((id) => next.delete(id))
        return next
      })
      return
    }
    const allVisibleSelected = visibleIds.every((id) => selectedIds.has(id))
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (allVisibleSelected) visibleIds.forEach((id) => next.delete(id))
      else visibleIds.forEach((id) => next.add(id))
      return next
    })
  }

  // Select every receivable VIP customer at once (replacing the
  // current selection); individual checkboxes still add/remove after.
  const selectVip = async () => {
    try {
      const res = await api.get('/customers/vip')
      const ids = payloadOf(res)?.ids || []
      setVipCount(ids.length)
      setSelectAll(false)
      setExcludedIds(new Set())
      setSelectedIds(new Set(ids))
      if (ids.length === 0) setError('لا يوجد عملاء مميزون يستقبلون الرسائل بعد — أضفهم من صفحة العملاء بالنجمة.')
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const send = async () => {
    if (!selectedTemplate) return
    if (recipientCount === 0) {
      setError('اختر عميلاً واحداً على الأقل.')
      return
    }
    // Ensure every declared variable has a value.
    for (const v of templateVariables) {
      if (!String(variables[v] ?? '').trim()) {
        setError(`أدخل قيمة المتغير {{${v}}} قبل الإرسال.`)
        return
      }
    }
    if (selectedTemplate.header_has_variable && !headerVariable.trim()) {
      setError('أدخل قيمة متغير الهيدر {{1}} قبل الإرسال.')
      return
    }
    setError('')
    setSending(true)
    try {
      const res = await api.post('/sends', {
        template_id: selectedTemplate.id,
        variables,
        header_variable: selectedTemplate.header_has_variable ? headerVariable : undefined,
        all: selectAll,
        exclude_ids: selectAll && excludedIds.size > 0 ? [...excludedIds] : undefined,
        customer_ids: selectAll ? undefined : [...selectedIds],
      })
      const batch = payloadOf(res)
      navigate(`/sends/${batch.id}`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSending(false)
    }
  }

  if (loading) return <LoadingState />
  if (templates.length === 0) {
    return (
      <Card>
        <EmptyState
          title="لا توجد قوالب معتمدة"
          subtitle="القوالب المعتمدة من Meta فقط هي القابلة للإرسال. أضف قالباً من صفحة القوالب وأرسله إلى Meta للاعتماد أولاً."
        />
      </Card>
    )
  }

  return (
    <div>
      <PageHeader
        title="إرسال رسالة"
        subtitle="اختر قالباً خدمياً، املأ بياناته، حدد العملاء، ثم أرسل — تصل الرسالة عبر واتساب الرسمي."
      />
      {error && (
        <div className="mb-4">
          <Alert>{error}</Alert>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {/* Step 1: template */}
          <Card>
            <CardHeader title="1 — اختر القالب" subtitle="قوالب خدمية معتمدة من Meta" />
            <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2">
              {templates.map((template) => (
                <button
                  key={template.id}
                  onClick={() => {
                    setSelectedTemplate(template)
                    setVariables({})
                    setHeaderVariable('')
                  }}
                  className={`rounded-3xl border-2 p-4 text-right transition-all ${
                    selectedTemplate?.id === template.id
                      ? 'border-brand-600 bg-brand-50/60 shadow-sm'
                      : 'border-stone-200 bg-white hover:border-stone-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate font-bold text-stone-900">{template.name}</span>
                    <Badge color="blue">{template.category === 'marketing' ? 'تسويقية' : 'خدمية'}</Badge>
                  </div>
                  <div className="mt-2 text-sm leading-relaxed text-stone-600">
                    <TemplateHeader template={template} />
                    <span dangerouslySetInnerHTML={{ __html: highlightVariables(template.body) }} />
                  </div>
                </button>
              ))}
            </div>
          </Card>

          {/* Templates waiting for Meta approval — visible but not selectable */}
          {pendingTemplates.length > 0 && (
            <Card>
              <CardHeader title="قوالب في انتظار الاعتماد" subtitle="غير قابلة للإرسال حتى تعتمدها Meta" />
              <ul className="divide-y divide-stone-50 p-2">
                {pendingTemplates.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-3 px-3 py-2.5 opacity-70">
                    <span className="min-w-0">
                      <span className="block truncate font-bold text-stone-700">{t.name}</span>
                      <span className="block truncate text-sm text-stone-500" dir="ltr">
                        {t.meta_template_name}
                      </span>
                    </span>
                    <Badge
                      color={
                        t.status === 'pending' ? 'amber' : t.status === 'rejected' ? 'red' : 'stone'
                      }
                    >
                      {t.status === 'pending'
                        ? 'في انتظار الموافقة'
                        : t.status === 'rejected'
                          ? 'مرفوض'
                          : 'مسودة'}
                    </Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {/* Step 2: variables */}
          {selectedTemplate && (templateVariables.length > 0 || selectedTemplate.header_has_variable) && (
            <Card>
              <CardHeader title="2 — بيانات الرسالة" subtitle={`املأ متغيرات قالب «${selectedTemplate.name}»`} />
              <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
                {selectedTemplate.header_has_variable && (
                  <div>
                    <Label>
                      متغير الهيدر <span className="text-amber-600" dir="ltr">{'{{1}}'}</span>
                    </Label>
                    <Input
                      value={headerVariable === AUTO_CUSTOMER_NAME ? '' : headerVariable}
                      onChange={(e) => setHeaderVariable(e.target.value)}
                      placeholder={
                        headerVariable === AUTO_CUSTOMER_NAME
                          ? 'سيُملأ اسم كل عميل تلقائياً'
                          : 'قيمة متغير الهيدر'
                      }
                      disabled={headerVariable === AUTO_CUSTOMER_NAME}
                    />
                    <label className="mt-2 flex cursor-pointer items-center gap-2 text-sm text-stone-600">
                      <input
                        type="checkbox"
                        checked={headerVariable === AUTO_CUSTOMER_NAME}
                        onChange={(e) =>
                          setHeaderVariable(e.target.checked ? AUTO_CUSTOMER_NAME : '')
                        }
                        className="h-4 w-4 accent-brand-600"
                      />
                      اسم كل عميل تلقائياً (من الاسم المسجل عنده)
                    </label>
                  </div>
                )}
                {templateVariables.map((v, i) => (
                  <div key={v}>
                    <Label>
                      {variableLabels[i] || `المتغير ${v}`} <span className="text-amber-600" dir="ltr">{`{{${v}}}`}</span>
                    </Label>
                    <Input
                      value={v === nameVariable && isAutoName ? '' : variables[v] || ''}
                      onChange={(e) => setVariables({ ...variables, [v]: e.target.value })}
                      placeholder={
                        v === nameVariable && isAutoName
                          ? 'سيُملأ اسم كل عميل تلقائياً'
                          : variableLabels[i] || ''
                      }
                      disabled={v === nameVariable && isAutoName}
                    />
                    {v === nameVariable && (
                      <label className="mt-2 flex cursor-pointer items-center gap-2 text-sm text-stone-600">
                        <input
                          type="checkbox"
                          checked={isAutoName}
                          onChange={(e) =>
                            setVariables({
                              ...variables,
                              [v]: e.target.checked ? AUTO_CUSTOMER_NAME : '',
                            })
                          }
                          className="h-4 w-4 accent-brand-600"
                        />
                        اسم كل عميل تلقائياً (من الاسم المسجل عنده)
                      </label>
                    )}
                  </div>
                ))}
              </div>
              {selectedTemplate.meta_template_name === 'daily_offer_ar' && (
                <p className="px-5 pb-4 text-sm text-stone-500">
                  مثال: اسم الشركة «التنمية» والسعر «25» — تصل الرسالة: «عرض اليوم: التنمية — السعر 25 ريال.»
                </p>
              )}
            </Card>
          )}

          {/* Step 3: recipients */}
          <Card>
            <CardHeader
              title="3 — حدد العملاء"
              subtitle="يتم الإرسال فقط للعملاء الذين لم يطلبوا إيقاف الرسائل"
              action={
                <div className="flex max-w-full flex-wrap gap-2">
                  <Button
                    variant={selectAll ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => {
                      setSelectAll(!selectAll)
                      setSelectedIds(new Set())
                      setExcludedIds(new Set())
                    }}
                  >
                    {selectAll ? <><FiCheck size={15} /> تم اختيار الكل</> : 'اختيار الكل'}
                  </Button>
                  {selectAll && excludedIds.size > 0 && (
                    <span className="self-center text-sm font-bold text-stone-600">
                      ما عدا {excludedIds.size}
                    </span>
                  )}
                  <Button variant="secondary" size="sm" onClick={toggleAllVisible}>
                    تحديد الظاهر
                  </Button>
                  <Button variant="secondary" size="sm" onClick={selectVip} disabled={vipCount === 0}>
                    <FiStar size={15} className="text-amber-500" /> تحديد العملاء المميزين ({formatNumber(vipCount)})
                  </Button>
                </div>
              }
            />
            <div className="relative border-b border-stone-100 px-5 py-3">
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ابحث بالاسم أو الجوال..."
                className={search ? 'pl-10' : ''}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute left-7 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-stone-100 text-stone-500 transition-colors hover:bg-stone-200 hover:text-stone-800"
                  aria-label="مسح البحث"
                  title="مسح البحث"
                >
                  <FiX size={15} />
                </button>
              )}
            </div>
            <div ref={sendListRef} onScroll={handleSendListScroll} className="max-h-96 overflow-y-auto thin-scroll">
              {filteredCustomers.length === 0 ? (
                <EmptyState title="لا يوجد عملاء مطابقون" subtitle="جرّب بحثاً آخر أو أضف عملاء من صفحة العملاء." />
              ) : (
                <ul className="divide-y divide-stone-50">
                  {filteredCustomers.map((customer) => {
                    const checked = selectAll ? !excludedIds.has(customer.id) : selectedIds.has(customer.id)
                    return (
                      <li key={customer.id}>
                        <label className="flex cursor-pointer items-center gap-3 px-5 py-3 hover:bg-stone-50/70">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCustomer(customer.id)}
                            className="h-4 w-4 accent-brand-600"
                          />
                          <span className="flex-1">
                            <span className="flex items-center gap-1.5 font-bold text-stone-900">
                              {customer.name}
                              {customer.is_vip && <FiStar size={14} className="shrink-0 text-amber-500" fill="currentColor" />}
                            </span>
                            <span className="block text-sm text-stone-600" dir="ltr">
                              {customer.phone}
                              {customer.city ? ` · ${customer.city}` : ''}
                            </span>
                          </span>
                        </label>
                      </li>
                    )
                  })}
                </ul>
              )}
              {sendLoadingMore && (
                <div className="flex justify-center py-3">
                  <Spinner />
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* Summary / cost preview */}
        <div className="lg:sticky lg:top-6 lg:self-start">
          <Card className="p-5">
            <h3 className="text-base font-bold text-stone-900">ملخص الإرسال</h3>
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex justify-between">
                <dt className="text-stone-600">القالب</dt>
                <dd className="font-bold text-stone-900">{selectedTemplate?.name || '—'}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-stone-600">عدد المستلمين</dt>
                <dd className="font-bold text-stone-900">{formatNumber(recipientCount)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-stone-600">سعر الرسالة</dt>
                <dd className="font-bold text-stone-900">{preview.rate} ريال{selectedTemplate?.category === 'marketing' ? ' (تسويقية)' : ' (خدمية)'}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-stone-600">المجموع الفرعي</dt>
                <dd className="font-bold text-stone-900">{formatMoney(preview.subtotal)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-stone-600">الضريبة (15%)</dt>
                <dd className="font-bold text-stone-900">{formatMoney(preview.vat)}</dd>
              </div>
              <div className="flex justify-between border-t border-stone-100 pt-3 text-base">
                <dt className="font-bold text-stone-900">الإجمالي</dt>
                <dd className="font-extrabold text-brand-700">{formatMoney(preview.total)}</dd>
              </div>
            </dl>
            <Button
              onClick={send}
              disabled={sending || recipientCount === 0}
              className="mt-5 w-full"
              size="lg"
            >
              {sending ? (
                <>
                  <Spinner className="h-4 w-4 border-white border-t-amber-300" /> جاري الإرسال...
                </>
              ) : (
                `إرسال إلى ${formatNumber(recipientCount)} عميل`
              )}
            </Button>
            <p className="mt-3 text-center text-sm leading-relaxed text-stone-500">
              الإرسال عبر واتساب الرسمي (Meta) — لا يوجد حد يومي. إذا تجاوزت التكلفة حد الـ 50 ريال
              الشهري، سيرفض النظام الإرسال تلقائياً.
            </p>
          </Card>
        </div>
      </div>
    </div>
  )
}
