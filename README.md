# وِصال — نظام واتساب المطعم (WhatsApp الرسمي)

نظام إرسال رسائل واتساب لمطعم دجاج في السعودية (~600 عميل، رسالة واحدة لكل عميل في الشهر).

- **واتساب رسمي فقط (Meta Cloud API)** — لا Evolution ولا Baileys ولا أي عميل غير رسمي.
- **رسائل خدمية (Utility) فقط** — لا رسائل تسويقية. القوالب الأربعة: تأكيد طلب، طلب جاهز،
  تذكير حجز، عرض اليوم والسعر. يمكن إنشاء قالب جديد من صفحة القوالب — يُرسل إلى Meta
  للاعتماد ويظهر «في انتظار الموافقة» ولا يمكن استخدامه للإرسال إلا بعد اعتماده
  (ويصل إشعار الموافقة/الرفض عبر الويبهوك تلقائياً).
- **لا يوجد حد يومي**: يمكن إرسال رسائل لجميع العملاء في يوم واحد (حد الشريحة الأولى 1000 مستخدم مميز / 24 ساعة).
- التكلفة: رسالة خدمية 0.0401 ريال + 15% ضريبة ≈ **28 ريال/شهر لـ 600 رسالة** (ضمن حد 50 ريال).
  النظام يرفض أي إرسال يتجاوز حد الإنفاق الشهري.
- المحادثات: رد نصي أو رسالة صوتية على العملاء، واستقبال الرسائل الصوتية عبر الويبهوك.
- إيقاف الاشتراك: إذا أرسل عميل «إيقاف» يتم إلغاء موافقته تلقائياً ولا تصله رسائل بعدها.
- لا يدعم النظام القصص (Status) — الـ API الرسمي لا يوفرها.

## البنية (Monorepo)

```
restaurant/
├── backend/    Laravel 13 + Sanctum (API فقط)
├── frontend/   React 19 + Vite + Tailwind (JavaScript فقط — لا TypeScript)
└── README.md
```

## التشغيل محلياً

### Backend

```bash
cd backend
composer install
cp .env.example .env
php artisan key:generate
# عدّل .env: قاعدة البيانات + مفاتيح WHATSAPP_*
php artisan migrate --seed
php artisan queue:work        # لمعالجة مهام الإرسال
php artisan serve             # http://127.0.0.1:8000
```

المستخدم التجريبي: `test@example.com` / `password`.

### Frontend

```bash
cd frontend
npm install
cp .env.example .env          # VITE_API_URL=http://127.0.0.1:8000/api/v1
npm run dev                   # http://localhost:5173
npm run build                 # بناء للإنتاج
```

## إعداد واتساب الرسمي (Meta)

1. أنشئ تطبيقاً في [developers.facebook.com](https://developers.facebook.com) وأضف منتج WhatsApp.
2. سجّل رقم المطعم في WhatsApp Manager (بعد التسجيل لن يعمل الرقم في تطبيق الهاتف).
3. انسخ إلى صفحة الإعدادات في النظام (أو إلى `.env`):
   - `WHATSAPP_ACCESS_TOKEN` (توكن دائم)
   - `WHATSAPP_PHONE_NUMBER_ID`
   - `WHATSAPP_BUSINESS_ACCOUNT_ID`
   - `WHATSAPP_VERIFY_TOKEN` (اختر قيمة وكررها في Meta)
4. في Meta → WhatsApp → Configuration → Webhook ضع:
   - Callback URL: `https://<domain>/api/v1/webhooks/meta`
   - Verify token: نفس `WHATSAPP_VERIFY_TOKEN`
   - اشترك في الأحداث: `messages` و `message_status` (أو `messages` فقط).
5. اعتمد القوالب الأربعة في WhatsApp Manager → Message Templates بنفس الأسماء والنصوص
   (العربية): `order_confirmation_ar` و `order_ready_ar` و `booking_reminder_ar` و `daily_offer_ar`.

## النشر على VPS (Ubuntu 24.04)

1. ثبّت PHP 8.3 + ext-mbstring/xml/curl/sqlite أو MySQL، و Composer، و Node.js 22، و Nginx،
   و Supervisor.
2. انسخ الريبو إلى `/var/www/restaurant`.
3. Backend: `composer install --no-dev`، `cp .env.example .env`، عدّل `.env` (قاعدة بيانات
   MySQL، `APP_URL=https://<domain>`، مفاتيح `WHATSAPP_*`)، ثم:
   `php artisan key:generate && php artisan migrate --seed --force && php artisan storage:link`.
4. Frontend: `npm install && npm run build` مع `VITE_API_URL=https://<domain>/api/v1`،
   ثم اخدم مجلد `frontend/dist` من Nginx.
5. Nginx: يخدم الـ SPA من `/` ويحوّل `/api/` إلى Laravel عبر PHP-FPM.
6. Supervisor: شغّل `php artisan queue:work --sleep=3 --tries=3` لمعالجة مهام الإرسال.
7. (اختياري) SSL عبر Certbot بعد ربط نطاق.

## الـ API

الأساس: `/api/v1` (مصادقة Sanctum Bearer).

| المسار | الوصف |
|---|---|
| `POST /auth/login` | تسجيل دخول |
| `GET /dashboard` | إحصاءات |
| `GET/POST /customers` (+ `/import` CSV، `/export`) | العملاء |
| `GET /templates` | القوالب الخدمية |
| `POST /sends/preview` | معاينة التكلفة والمستلمين |
| `POST /sends` | إنشاء دفعة إرسال |
| `GET /sends/{id}` | تقدم الدفعة وحالة كل مستلم |
| `GET /conversations` | قائمة المحادثات |
| `GET /conversations/{customer}` | رسائل عميل |
| `POST /conversations/{customer}/messages` | رد نصي أو صوتي |
| `GET /settings/whatsapp` | إعدادات واتساب (التوكن مخفي) |
| `GET/POST /webhooks/meta` | تحقق واستقبال ويبهوك Meta |
