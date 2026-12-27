<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Customer;
use App\Models\WhatsappMessage;
use App\Services\WhatsApp\AudioConverter;
use App\Services\WhatsApp\MetaClient;
use App\Services\WhatsApp\VideoConverter;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

class ConversationController extends Controller
{
    /**
     * Customers ordered by most recent message — PAGINATED (30 per page)
     * with a slim payload. The list used to return EVERY customer with a
     * chat (435 rows, ~505 KB) in one response and the frontend re-fetched
     * it in full on every ping change, which is what made the app feel
     * heavy on a slow connection. Now the frontend loads one page and
     * appends the next when the user scrolls to the bottom. The sort is
     * done in SQL (by the latest message time) so pagination is correct;
     * only the columns the list actually shows are selected.
     */
    public function index(Request $request)
    {
        // The list is normally only customers who already have a chat.
        // But when searching, include EVERY matching customer — even ones
        // with no messages yet — so the user can find any account by name
        // or number and open its chat (like searching contacts in WhatsApp).
        $search = $request->query('search');
        $perPage = max(1, min((int) $request->query('per_page', 30), 100));
        $query = Customer::query()
            ->select(['id', 'name', 'phone', 'username', 'last_read_at'])
            ->withMax('messages', 'created_at')
            ->with(['messages' => fn ($q) => $q->latest()->take(1)->select(['id', 'customer_id', 'type', 'body', 'created_at', 'direction', 'status'])]);
        if ($search) {
            $query->where(function ($q) use ($search) {
                $q->where('name', 'like', "%{$search}%")
                    ->orWhere('phone', 'like', "%{$search}%")
                    ->orWhere('username', 'like', "%{$search}%");
            });
        } else {
            $query->whereHas('messages');
        }
        // Most recent message first; customers with no messages (search
        // only) sort last (MySQL puts NULLs last on DESC).
        $query->orderByDesc('messages_max_created_at');

        $customers = $query->paginate($perPage);

        // Unread counts — one grouped query for this page only:
        // inbound messages newer than the last time the user opened that
        // chat (last_read_at), or ALL inbound messages when the chat was
        // never opened (last_read_at is null).
        $unread = [];
        if ($customers->isNotEmpty()) {
            $unread = WhatsappMessage::query()
                ->join('customers', 'customers.id', '=', 'whatsapp_messages.customer_id')
                ->where('whatsapp_messages.direction', 'in')
                ->whereIn('whatsapp_messages.customer_id', $customers->pluck('id'))
                ->whereRaw('(customers.last_read_at IS NULL OR whatsapp_messages.created_at > customers.last_read_at)')
                ->groupBy('whatsapp_messages.customer_id')
                ->pluck(DB::raw('COUNT(*)'), 'whatsapp_messages.customer_id')
                ->all();
        }
        foreach ($customers as $customer) {
            $customer->unread_count = (int) ($unread[$customer->id] ?? 0);
        }

        return response()->json($customers);
    }

    /**
     * Lightweight live-update check. Two indexed aggregates — no message
     * bodies, no joins. The frontend polls this every few seconds while the
     * tab is visible and refetches the list/chat only when something
     * changed, so a new message appears without a manual refresh and without
     * hammering the server (and there is no polling at all while the tab is
     * hidden). latest_id catches new messages; latest_updated catches
     * status changes (delivered -> read).
     */
    public function ping()
    {
        return response()->json([
            'latest_id' => (int) WhatsappMessage::max('id'),
            'latest_updated' => WhatsappMessage::max('updated_at'),
        ]);
    }

    /**
     * One chat — latest 50 messages first (the chat opens at the bottom,
     * like WhatsApp). Older messages load on scroll-up via
     * ?before_id=<id> (a cursor, not a page number — page numbers would
     * shift as new messages arrive). Returned chronological (oldest first
     * within the page) so the frontend renders them in order; has_more
     * tells it whether an older page exists. Previously this returned
     * the OLDEST 100 messages in one go, so a long chat never showed its
     * newest messages and the whole block re-rendered on every refetch.
     */
    public function show(Customer $customer, Request $request)
    {
        // Opening a chat marks it read: new messages arriving while the
        // chat is open are covered too, because the frontend refetches
        // the open chat on its ping while the tab is visible.
        $customer->update(['last_read_at' => now()]);

        $query = $customer->messages()->orderByDesc('id');
        if ($beforeId = (int) $request->query('before_id')) {
            $query->where('id', '<', $beforeId);
        }
        // Fetch one extra to know whether an older page exists.
        $page = $query->take(51)->get();
        $hasMore = $page->count() > 50;
        $messages = $page->take(50)->reverse()->values();

        return response()->json([
            'customer' => $customer,
            'messages' => [
                'data' => $messages,
                'has_more' => $hasMore,
                'oldest_id' => $messages->first()->id ?? null,
            ],
            // Free-form messages only reach the customer inside the 24h
            // window; the chat shows an alert when it has closed.
            'window_open' => $this->windowOpen($customer),
        ]);
    }

    /**
     * Reply to a customer. Free-form messages are allowed here because it
     * is a reply inside the customer-service context. Meta only accepts
     * them inside the 24h window — Meta's error is returned otherwise.
     * Types: text, audio (voice note), image, video, document (file),
     * location. `reply_to` is the local id of the message being quoted.
     */
    public function reply(Request $request, Customer $customer, MetaClient $client)
    {
        if ($customer->blocked) {
            return response()->json(['message' => 'هذا العميل محظور. ألغِ الحظر أولًا لإرسال رسائل له.'], 422);
        }
        if (! $this->windowOpen($customer)) {
            return response()->json(['message' => 'نافذة الـ24 ساعة مقفولة: العميل لم يرد منذ أكثر من 24 ساعة، فلا تصل الرسائل العادية. أرسل قالبًا أو انتظر أن يراسلك العميل أولًا.'], 422);
        }
        $data = $request->validate([
            'type' => ['required', 'string', 'in:text,audio,image,video,document,location,contact'],
            'body' => ['required_if:type,text', 'nullable', 'string', 'max:4000'],
            'caption' => ['nullable', 'string', 'max:1000'],
            'audio' => ['required_if:type,audio', 'nullable', 'file', 'mimes:m4a,mp3,ogg,opus,wav,aac,webm,mp4', 'max:16384'],
            'file' => ['required_if:type,image,video,document', 'nullable', 'file', 'max:102400'],
            'latitude' => ['required_if:type,location', 'nullable', 'numeric', 'between:-90,90'],
            'longitude' => ['required_if:type,location', 'nullable', 'numeric', 'between:-180,180'],
            'name' => ['nullable', 'string', 'max:255'],
            'address' => ['nullable', 'string', 'max:500'],
            'contact_customer_id' => ['required_if:type,contact', 'nullable', 'integer', 'exists:customers,id'],
            'reply_to' => ['nullable', 'integer', 'exists:whatsapp_messages,id'],
        ]);

        // Resolve the quoted message (reply): Meta needs its wamid as the
        // context, and the system stores the quoted text for display.
        $replyToWamid = null;
        $quoted = null;
        if (! empty($data['reply_to'])) {
            $quoted = WhatsappMessage::where('id', $data['reply_to'])
                ->where('customer_id', $customer->id)
                ->first();
            if ($quoted) {
                $replyToWamid = $quoted->meta_message_id;
            }
        }
        $contextPayload = $quoted ? [
            'message_id' => $quoted->meta_message_id,
            'quoted_body' => $quoted->body,
            'quoted_direction' => $quoted->direction,
            'quoted_type' => $quoted->type,
        ] : null;

        if ($data['type'] === 'audio') {
            $path = $request->file('audio')->store('whatsapp-media', 'local');
            // Meta rejects WebM (browsers record voice notes as WebM, which
            // PHP detects as video/webm) — convert to OGG/Opus (or MP3 for
            // a BSUID-only recipient). See AudioConverter for why the
            // conversion is two ffmpeg steps.
            try {
                $converted = app(AudioConverter::class)->convertForMeta($path, (bool) $customer->phone);
            } catch (RuntimeException $e) {
                Storage::disk('local')->delete($path);
                throw $e;
            }
            if ($converted['converted']) {
                Storage::disk('local')->delete($path);
                $path = $converted['path'];
            }
            $fullPath = $converted['full_path'];
            $response = $client->sendAudio($customer->recipientId(), $fullPath, $replyToWamid);
            $message = WhatsappMessage::create([
                'customer_id' => $customer->id,
                'direction' => 'out',
                'type' => 'audio',
                'media_type' => 'audio',
                'media_path' => $path,
                'body' => 'رسالة صوتية',
                'meta_message_id' => data_get($response, 'messages.0.id'),
                'status' => 'sent',
                'meta_payload' => array_merge($response, $contextPayload ? ['context' => $contextPayload] : []),
            ]);
        } elseif (in_array($data['type'], ['image', 'video', 'document'], true)) {
            $type = $data['type'];
            $file = $request->file('file');
            $mimeType = $file->getMimeType() ?: '';

            // Fail clearly before Meta does: WhatsApp only accepts
            // JPEG/PNG images up to 5MB and MP4/3GPP video up to 16MB.
            // In-app camera recordings may arrive as WebM and are
            // transcoded to MP4 below.
            if ($type === 'image') {
                if (! in_array($mimeType, ['image/jpeg', 'image/png'], true)) {
                    return response()->json(['message' => 'صيغة الصورة غير مدعومة في واتساب — استخدم صورة JPG أو PNG.'], 422);
                }
                if ($file->getSize() > 5 * 1024 * 1024) {
                    return response()->json(['message' => 'حجم الصورة أكبر من حد واتساب (5 ميجا) — اختر صورة أصغر.'], 422);
                }
            }
            if ($type === 'video' && ! in_array($mimeType, ['video/mp4', 'video/3gpp', 'video/webm'], true)) {
                return response()->json(['message' => 'صيغة الفيديو غير مدعومة في واتساب — استخدم فيديو MP4.'], 422);
            }

            $path = $file->store('whatsapp-media', 'local');
            $fullPath = Storage::disk('local')->path($path);
            if ($type === 'video') {
                try {
                    $converted = app(VideoConverter::class)->normalizeForMeta($path);
                } catch (RuntimeException $e) {
                    Storage::disk('local')->delete($path);

                    return response()->json(['message' => $e->getMessage()], 422);
                }
                if ($converted['converted']) {
                    Storage::disk('local')->delete($path);
                    $path = $converted['path'];
                    $fullPath = $converted['full_path'];
                }
                if (is_file($fullPath) && filesize($fullPath) > 16 * 1024 * 1024) {
                    Storage::disk('local')->delete($path);

                    return response()->json(['message' => 'حجم الفيديو أكبر من حد واتساب (16 ميجا) — صوّر فيديو أقصر.'], 422);
                }
            }
            $caption = $data['caption'] ?? null;
            // The customer must receive the file under its real name
            // (e.g. "قائمة الأسعار.xlsx"), not the random stored name.
            $originalName = $type === 'document' ? $file->getClientOriginalName() : null;
            $response = $client->sendMedia($customer->recipientId(), $type, $fullPath, $caption, $replyToWamid, $originalName);
            $labels = ['image' => 'صورة', 'video' => 'فيديو', 'document' => 'ملف'];
            $message = WhatsappMessage::create([
                'customer_id' => $customer->id,
                'direction' => 'out',
                'type' => $type,
                'media_type' => $type,
                'media_path' => $path,
                'body' => $caption !== null && $caption !== '' ? $caption : ($originalName ?: $labels[$type]),
                'meta_message_id' => data_get($response, 'messages.0.id'),
                'status' => 'sent',
                'meta_payload' => array_merge($response, $contextPayload ? ['context' => $contextPayload] : [], $originalName ? ['filename' => $originalName] : []),
            ]);
        } elseif ($data['type'] === 'location') {
            $response = $client->sendLocation(
                $customer->recipientId(),
                (float) $data['latitude'],
                (float) $data['longitude'],
                $data['name'] ?? null,
                $data['address'] ?? null,
                $replyToWamid
            );
            $label = $data['name'] ?? 'موقع';
            $message = WhatsappMessage::create([
                'customer_id' => $customer->id,
                'direction' => 'out',
                'type' => 'location',
                'body' => $label,
                'meta_message_id' => data_get($response, 'messages.0.id'),
                'status' => 'sent',
                'meta_payload' => array_merge($response, [
                    'location' => [
                        'latitude' => (float) $data['latitude'],
                        'longitude' => (float) $data['longitude'],
                        'name' => $data['name'] ?? null,
                        'address' => $data['address'] ?? null,
                    ],
                ], $contextPayload ? ['context' => $contextPayload] : []),
            ]);
        } elseif ($data['type'] === 'contact') {
            // Send one of the system's customers as a contact card (name +
            // phone). The recipient sees a tappable contact they can save
            // or call. A BSUID-only customer (no phone) is sent name-only.
            $contactCustomer = Customer::findOrFail($data['contact_customer_id']);
            $contactName = $contactCustomer->templateName();
            $nameParts = preg_split('/\s+/', trim($contactName), 2);
            $contact = [
                'name' => [
                    'formatted_name' => $contactName,
                    'first_name' => $nameParts[0] ?? $contactName,
                ],
            ];
            if (! empty($nameParts[1])) {
                $contact['name']['last_name'] = $nameParts[1];
            }
            $contactPhone = $contactCustomer->phone;
            if ($contactPhone) {
                $contact['phones'] = [[
                    'phone' => $contactPhone,
                    'type' => 'CELL',
                    'wa_id' => ltrim($contactPhone, '+'),
                ]];
            }
            $response = $client->sendContact($customer->recipientId(), $contact, $replyToWamid);
            $message = WhatsappMessage::create([
                'customer_id' => $customer->id,
                'direction' => 'out',
                'type' => 'contact',
                'body' => $contactName,
                'meta_message_id' => data_get($response, 'messages.0.id'),
                'status' => 'sent',
                'meta_payload' => array_merge($response, [
                    'contact' => [
                        'name' => $contactName,
                        'phone' => $contactPhone,
                        'username' => $contactCustomer->username,
                        'customer_id' => $contactCustomer->id,
                    ],
                ], $contextPayload ? ['context' => $contextPayload] : []),
            ]);
        } else {
            $response = $client->sendText($customer->recipientId(), $data['body'], $replyToWamid);
            $message = WhatsappMessage::create([
                'customer_id' => $customer->id,
                'direction' => 'out',
                'type' => 'text',
                'body' => $data['body'],
                'meta_message_id' => data_get($response, 'messages.0.id'),
                'status' => 'sent',
                'meta_payload' => array_merge($response, $contextPayload ? ['context' => $contextPayload] : []),
            ]);
        }

        return response()->json($message, 201);
    }

    /**
     * Delete ONE message from the system (local only). Meta's official
     * Cloud API has no endpoint to delete or unsend a message that was
     * already sent, so the message stays on the customer's phone — this
     * only removes it from the system's Conversations view (and deletes
     * its stored media file).
     */
    public function deleteMessage(Customer $customer, WhatsappMessage $message)
    {
        if ($message->customer_id !== $customer->id) {
            abort(404);
        }
        if ($message->media_path) {
            Storage::disk('local')->delete($message->media_path);
        }
        $message->delete();

        return response()->json(['message' => 'تم حذف الرسالة من النظام.']);
    }

    /**
     * Edit the text of an OUTBOUND text message (local only). Meta's
     * official Cloud API has no endpoint to edit a message that was
     * already sent, so the customer's phone keeps the original text —
     * this only changes what the system shows, marked as edited.
     */
    public function editMessage(Request $request, Customer $customer, WhatsappMessage $message)
    {
        if ($message->customer_id !== $customer->id) {
            abort(404);
        }
        if ($message->direction !== 'out' || $message->type !== 'text') {
            return response()->json(['message' => 'التعديل متاح فقط لرسائلك النصية.'], 422);
        }
        $data = $request->validate([
            'body' => ['required', 'string', 'max:4000'],
        ]);
        $payload = $message->meta_payload ?? [];
        $payload['edited'] = true;
        $payload['edited_at'] = now()->toIso8601String();
        $message->update(['body' => $data['body'], 'meta_payload' => $payload]);

        return response()->json($message->fresh());
    }

    /**
     * Forward a message to another customer (re-send its content as a new
     * message). Meta has no native forward on the Cloud API, so the
     * forwarded copy is sent as a fresh message (no "Forwarded" label on
     * the recipient's phone). Free-form forwards need an open 24h window
     * with the target customer, otherwise Meta returns 131047.
     */
    public function forwardMessage(Request $request, Customer $customer, WhatsappMessage $message, MetaClient $client)
    {
        if ($message->customer_id !== $customer->id) {
            abort(404);
        }
        $data = $request->validate([
            'target_customer_id' => ['required', 'integer', 'exists:customers,id'],
        ]);
        $target = Customer::findOrFail($data['target_customer_id']);
        if ($target->blocked) {
            return response()->json(['message' => 'العميل المستلم محظور.'], 422);
        }

        $payload = ['forwarded' => true];
        try {
            $new = $this->forwardToCustomer($client, $target, $message, $payload);
        } catch (RuntimeException $e) {
            return $this->forwardError($e);
        }
        if ($new === null) {
            return response()->json(['message' => 'هذا النوع من الرسائل لا يمكن إعادة توجيهه.'], 422);
        }

        return response()->json($new, 201);
    }

    /**
     * Re-send one message's content to a customer as a fresh message.
     * Returns the created message, or null when the type cannot be
     * forwarded (templates, contact cards, ...). Shared shape with the
     * my-chat forward in SelfChatController.
     */
    private function forwardToCustomer(MetaClient $client, Customer $target, WhatsappMessage $message, array $payload): ?WhatsappMessage
    {
        if ($message->type === 'text') {
            $response = $client->sendText($target->recipientId(), $message->body);
            $new = WhatsappMessage::create([
                'customer_id' => $target->id,
                'direction' => 'out',
                'type' => 'text',
                'body' => $message->body,
                'meta_message_id' => data_get($response, 'messages.0.id'),
                'status' => 'sent',
                'meta_payload' => array_merge($response, $payload),
            ]);
        } elseif ($message->type === 'audio') {
            $fullPath = $message->media_path ? Storage::disk('local')->path($message->media_path) : null;
            if (! $fullPath || ! is_file($fullPath)) {
                throw new RuntimeException('ملف الصوت غير موجود على السيرفر.');
            }
            $response = $client->sendAudio($target->recipientId(), $fullPath);
            $new = WhatsappMessage::create([
                'customer_id' => $target->id,
                'direction' => 'out',
                'type' => 'audio',
                'media_type' => 'audio',
                'media_path' => $message->media_path,
                'body' => 'رسالة صوتية',
                'meta_message_id' => data_get($response, 'messages.0.id'),
                'status' => 'sent',
                'meta_payload' => array_merge($response, $payload),
            ]);
        } elseif (in_array($message->type, ['image', 'video', 'document'], true)) {
            $fullPath = $message->media_path ? Storage::disk('local')->path($message->media_path) : null;
            if (! $fullPath || ! is_file($fullPath)) {
                throw new RuntimeException('ملف الوسائط غير موجود على السيرفر.');
            }
            $caption = $message->body;
            $response = $client->sendMedia($target->recipientId(), $message->type, $fullPath, $caption);
            $new = WhatsappMessage::create([
                'customer_id' => $target->id,
                'direction' => 'out',
                'type' => $message->type,
                'media_type' => $message->type,
                'media_path' => $message->media_path,
                'body' => $caption,
                'meta_message_id' => data_get($response, 'messages.0.id'),
                'status' => 'sent',
                'meta_payload' => array_merge($response, $payload),
            ]);
        } elseif ($message->type === 'location') {
            $loc = $message->meta_payload['location'] ?? null;
            if (! $loc || ! isset($loc['latitude'], $loc['longitude'])) {
                throw new RuntimeException('بيانات الموقع غير متوفرة.');
            }
            $response = $client->sendLocation(
                $target->recipientId(),
                (float) $loc['latitude'],
                (float) $loc['longitude'],
                $loc['name'] ?? null,
                $loc['address'] ?? null
            );
            $new = WhatsappMessage::create([
                'customer_id' => $target->id,
                'direction' => 'out',
                'type' => 'location',
                'body' => $message->body,
                'meta_message_id' => data_get($response, 'messages.0.id'),
                'status' => 'sent',
                'meta_payload' => array_merge($response, $payload, ['location' => $loc]),
            ]);
        } else {
            return null;
        }

        return $new;
    }

    /**
     * A failed forward as a clear Arabic error. 131047 means the target
     * customer's 24h window is closed — a free-form forward cannot reach
     * him; only a template can. Other Meta errors keep their message.
     */
    private function forwardError(RuntimeException $e)
    {
        if ($e->getCode() === 131047) {
            return response()->json([
                'message' => 'نافذة الـ24 ساعة مقفولة عند هذا العميل، فإعادة التوجيه لن تصله. أرسل له قالباً أولاً أو انتظر أن يراسلك.',
            ], 422);
        }

        return response()->json(['message' => 'تعذّرت إعادة التوجيه: '.$e->getMessage()], 422);
    }

    /**
     * Delete a whole conversation from the system (all its messages and
     * their stored media, then the customer record). This only deletes the
     * local copy — messages already on the customer's phone are untouched.
     */
    public function destroy(Customer $customer)
    {
        foreach ($customer->messages as $message) {
            if ($message->media_path) {
                Storage::disk('local')->delete($message->media_path);
            }
        }
        $customer->messages()->delete();
        $customer->delete();

        return response()->json(['message' => 'تم حذف المحادثة.']);
    }

    /**
     * Block a customer on WhatsApp (Meta). Meta only allows blocking users
     * who messaged the business in the last 24 hours — otherwise Meta
     * returns error 131047 and nothing is changed.
     */
    public function block(Customer $customer, MetaClient $client)
    {
        $result = $client->blockUser($customer->recipientId());
        $added = data_get($result, 'block_users.added_users', []);
        if ($added === []) {
            $failed = data_get($result, 'block_users.failed_users.0.errors.0', []);
            $message = $failed['title'] ?? $failed['message'] ?? 'تعذّر حظر هذا الرقم. ميتا تسمح بالحظر فقط لمن راسلك خلال آخر 24 ساعة.';
            return response()->json(['message' => $message], 422);
        }
        $customer->update(['blocked' => true]);

        return response()->json(['message' => 'تم حظر الرقم.', 'customer' => $customer->fresh()]);
    }

    /** Unblock a previously blocked customer on WhatsApp (Meta). */
    public function unblock(Customer $customer, MetaClient $client)
    {
        $client->unblockUser($customer->recipientId());
        $customer->update(['blocked' => false]);

        return response()->json(['message' => 'تم إلغاء حظر الرقم.', 'customer' => $customer->fresh()]);
    }

    /** Stream a stored inbound/outbound media file (voice notes, images). */
    public function media(WhatsappMessage $message)
    {
        if (! $message->media_path || ! Storage::disk('local')->exists($message->media_path)) {
            abort(404);
        }

        // Download under the file's real name (the name the customer
        // sees), so the phone can open it with the right app.
        $fileName = data_get($message->meta_payload, 'filename')
            ?? data_get($message->meta_payload, 'document.filename')
            ?? basename($message->media_path);

        return Storage::disk('local')->response($message->media_path, $fileName);
    }

    /**
     * The 24h customer-service window: free-form messages only reach
     * the customer inside it. It opens on the customer's last message
     * or on the last template (paid) message we sent, and closes 24h
     * after the most recent of the two. Outside it, only a template
     * (paid) message can reach the customer.
     */
    private function windowOpen(Customer $customer): bool
    {
        // max() returns the raw DB string, not a Carbon instance, so
        // parse it before comparing.
        // Only a customer inbound message opens the window. An outbound
        // template does NOT: Meta rejects free-form replies after it with
        // 131047 until the customer actually replies.
        $lastOpening = WhatsappMessage::where('customer_id', $customer->id)
            ->where('direction', 'in')
            ->max('created_at');

        return $lastOpening !== null && \Carbon\Carbon::parse($lastOpening)->gt(now()->subHours(24));
    }

    /**
     * React to a message with an emoji (or remove the reaction with an
     * empty emoji). A reaction is NOT a new message row: it is stored on
     * the target message's meta_payload so the chat can show it under
     * the bubble. If the target has no wamid (a local-only message),
     * the reaction is stored locally only.
     */
    public function reactMessage(Request $request, Customer $customer, WhatsappMessage $message, MetaClient $client)
    {
        if ($message->customer_id !== $customer->id) {
            abort(404);
        }
        $data = $request->validate([
            'emoji' => ['nullable', 'string', 'max:20'],
        ]);
        $emoji = (string) ($data['emoji'] ?? '');
        if ($emoji !== '' && $message->meta_message_id) {
            try {
                $client->sendReaction($customer->recipientId(), $message->meta_message_id, $emoji);
            } catch (\Throwable $e) {
                // If Meta rejects it (e.g. the message is too old to react
                // to), keep the local reaction anyway so the UI stays
                // consistent with what the user tapped.
                Log::warning('Send reaction failed', ['error' => $e->getMessage()]);
            }
        }
        $payload = $message->meta_payload ?? [];
        if ($emoji === '') {
            unset($payload['reaction']);
        } else {
            $payload['reaction'] = ['emoji' => $emoji, 'by' => 'me'];
        }
        $message->update(['meta_payload' => $payload]);

        return response()->json($message->fresh());
    }
}
