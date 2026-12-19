<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Customer;
use App\Models\MessageTemplate;
use App\Models\User;
use App\Models\WhatsappMessage;
use App\Services\FcmService;
use App\Services\WhatsApp\MetaClient;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;

class MetaWebhookController extends Controller
{
    /** Meta verification: GET ?hub.mode=subscribe&hub.verify_token=...&hub.challenge=... */
    public function verify(Request $request)
    {
        // NOTE: PHP converts dots in query keys to underscores in $_GET, so
        // Meta's hub.mode / hub.verify_token / hub.challenge arrive as
        // hub_mode / hub_verify_token / hub_challenge. Reading the dotted
        // keys would always return null and verification would always 403.
        $expected = MetaClient::resolve('verify_token');
        if ($request->query('hub_mode') === 'subscribe'
            && $expected
            && hash_equals($expected, (string) $request->query('hub_verify_token'))) {
            return response((string) $request->query('hub_challenge'));
        }

        return response('Forbidden', 403);
    }

    public function receive(Request $request)
    {
        // Optional signature check (only when an app secret is configured).
        $appSecret = MetaClient::resolve('app_secret');
        if ($appSecret) {
            $signature = (string) $request->header('X-Hub-Signature-256');
            $expected = 'sha256='.hash_hmac('sha256', $request->getContent(), $appSecret);
            if (! hash_equals($expected, $signature)) {
                return response()->json(['message' => 'Invalid signature'], 401);
            }
        }

        // Temporary diagnostics: log a summary of every webhook payload so
        // a message that never lands in the DB can be traced.
        $entries = data_get($request->all(), 'entry', []);
        foreach ($entries as $entry) {
            foreach (data_get($entry, 'changes', []) as $change) {
                $value = data_get($change, 'value', []);
                $msgs = data_get($value, 'messages', []);
                $statuses = data_get($value, 'statuses', []);
                $contacts = data_get($value, 'contacts', []);
                Log::info('Meta webhook received', [
                    'field' => data_get($change, 'field'),
                    'messages_count' => count($msgs),
                    'messages' => array_map(fn ($m) => [
                        'id' => $m['id'] ?? null,
                        'from' => $m['from'] ?? null,
                        'from_user_id' => $m['from_user_id'] ?? null,
                        'type' => $m['type'] ?? null,
                        'text' => data_get($m, 'text.body'),
                        'keys' => array_keys($m),
                    ], $msgs),
                    'contacts' => array_map(fn ($c) => [
                        'wa_id' => $c['wa_id'] ?? null,
                        'user_id' => $c['user_id'] ?? null,
                        'username' => data_get($c, 'profile.username'),
                        'profile_name' => data_get($c, 'profile.name'),
                    ], $contacts),
                    'statuses_count' => count($statuses),
                ]);
            }
        }

        foreach (data_get($request->all(), 'entry', []) as $entry) {
            foreach (data_get($entry, 'changes', []) as $change) {
                $value = data_get($change, 'value', []);
                if (data_get($change, 'field') === 'message_template_status_update') {
                    $this->handleTemplateStatusUpdate($value);
                }
                foreach (data_get($value, 'messages', []) as $message) {
                    $this->handleIncoming($message, data_get($value, 'contacts', []));
                }
                foreach (data_get($value, 'statuses', []) as $status) {
                    $this->handleStatus($status);
                }
            }
        }

        return response()->json(['ok' => true]);
    }

    /**
     * Meta notifies when a template is approved or rejected:
     * value = {event: approved|rejected|pending, message_template_name, ...}
     */
    private function handleTemplateStatusUpdate(array $value): void
    {
        $name = (string) ($value['message_template_name'] ?? '');
        $event = strtolower((string) ($value['event'] ?? ''));
        $map = ['approved' => 'approved', 'rejected' => 'rejected', 'pending' => 'pending'];
        $status = $map[$event] ?? null;
        if ($name === '' || $status === null) {
            return;
        }

        $template = MessageTemplate::where('meta_template_name', $name)->first();
        if (! $template) {
            Log::info('Template status update for unknown template', ['template' => $name, 'event' => $event]);

            return;
        }

        $reason = null;
        if ($status === 'rejected') {
            $raw = $value['reason'] ?? $value['rejected_reason'] ?? null;
            $reason = is_string($raw)
                ? $raw
                : (is_array($raw) ? ($raw['description'] ?? json_encode($raw, JSON_UNESCAPED_UNICODE)) : null);
        }

        $template->update(['status' => $status, 'rejection_reason' => $reason]);
        Log::info('Template status updated via webhook', ['template' => $name, 'status' => $status]);
    }

    private function handleIncoming(array $message, array $contacts = []): void
    {
        // Meta sends the sender as a phone number in `from` — unless the
        // user messages with a username and hides their number, in which
        // case `from` is absent and only `from_user_id` (the business-scoped
        // user ID, BSUID) is present. One of the two is always there.
        $phone = $this->normalizePhone((string) ($message['from'] ?? ''));
        $bsuid = (string) ($message['from_user_id'] ?? '');
        if ($phone === '' && $bsuid === '') {
            return;
        }

        // A reaction to a message: store it on the target message's
        // meta_payload (no new message row, no push notification, and
        // never a new customer row). reaction.message_id is the wamid of
        // the message being reacted to; an empty emoji removes it.
        if (($message['type'] ?? '') === 'reaction') {
            $targetWamid = (string) data_get($message, 'reaction.message_id', '');
            $emoji = (string) data_get($message, 'reaction.emoji', '');
            if ($targetWamid !== '') {
                $target = WhatsappMessage::where('meta_message_id', $targetWamid)->first();
                if ($target) {
                    $payload = $target->meta_payload ?? [];
                    if ($emoji === '') {
                        unset($payload['reaction']);
                    } else {
                        $payload['reaction'] = ['emoji' => $emoji, 'by' => 'customer'];
                    }
                    $target->update(['meta_payload' => $payload]);
                }
            }

            return;
        }

        // The human-readable username (e.g. "@username", shown as
        // @username) comes from WhatsApp itself in the webhook's
        // contacts[].profile.username — it is NOT the BSUID number. Match
        // the contact to this message by BSUID (user_id) or phone (wa_id).
        $username = '';
        foreach ($contacts as $contact) {
            $contactBsuid = (string) ($contact['user_id'] ?? '');
            $contactPhone = $this->normalizePhone((string) ($contact['wa_id'] ?? ''));
            if (($bsuid !== '' && $contactBsuid === $bsuid)
                || ($phone !== '' && $contactPhone === $phone)) {
                $username = ltrim((string) data_get($contact, 'profile.username', ''), '@');
                break;
            }
        }

        $customer = null;
        if ($phone !== '') {
            $customer = Customer::where('phone', $phone)->first();
        }
        if (! $customer && $bsuid !== '') {
            $customer = Customer::where('bsuid', $bsuid)->first();
        }
        if (! $customer && $username !== '') {
            $customer = Customer::where('username', $username)->first();
        }
        if (! $customer) {
            $customer = Customer::create([
                'phone' => $phone !== '' ? $phone : null,
                'bsuid' => $bsuid !== '' ? $bsuid : null,
                'username' => $username !== '' ? $username : null,
                'name' => $phone !== '' ? 'عميل '.$phone : ($username !== '' ? '@'.$username : 'مستخدم واتساب'),
                'marketing_consent_at' => now(),
            ]);
        } else {
            // Fill in whichever identifier we just learned.
            $updates = [];
            if ($phone !== '' && ! $customer->phone) {
                $updates['phone'] = $phone;
            }
            if ($bsuid !== '' && ! $customer->bsuid) {
                $updates['bsuid'] = $bsuid;
            }
            if ($username !== '' && ! $customer->username) {
                $updates['username'] = $username;
            }
            // They messaged the restaurant first: a contacts-sync
            // customer without consent becomes bulk-eligible now.
            // Never auto-restore someone who opted out (إيقاف).
            if (! $customer->marketing_consent_at && ! $customer->consent_revoked_at) {
                $updates['marketing_consent_at'] = now();
            }
            if ($updates !== []) {
                $customer->update($updates);
            }
        }

        $type = $message['type'] ?? 'text';
        $body = data_get($message, 'text.body');
        $mediaType = null;
        $mediaId = null;
        $mediaPath = null;

        if (in_array($type, ['audio', 'image', 'video', 'document', 'sticker'], true)) {
            $mediaType = $type === 'sticker' ? 'image' : $type;
            $mediaId = data_get($message, $type.'.id') ?? data_get($message, 'audio.id');
            // A media message can carry a caption — show it instead of the
            // generic "media message" label. For a document, Meta also
            // sends the original filename — show that, so the file can be
            // recognised and opened by its real name and type.
            $caption = data_get($message, $type.'.caption');
            $fileName = $type === 'document' ? data_get($message, 'document.filename') : null;
            $body = $type === 'audio' ? 'رسالة صوتية' : ($fileName ?: ($caption ?: 'رسالة وسائط'));
            if ($mediaId) {
                $mediaPath = $this->downloadAndStore((string) $mediaId, $mediaType);
            }
        }

        // Location messages: store the coordinates so the system can show
        // them on a map. The raw message (with location) is kept in
        // meta_payload as well.
        $locationPayload = null;
        if ($type === 'location') {
            $loc = $message['location'] ?? [];
            $locationPayload = [
                'latitude' => $loc['latitude'] ?? null,
                'longitude' => $loc['longitude'] ?? null,
                'name' => $loc['name'] ?? null,
                'address' => $loc['address'] ?? null,
            ];
            $body = $loc['name'] ?? $loc['address'] ?? 'موقع';
        }

        // Contact card received: store the contact's name + phone so the
        // system can show it as a tappable contact card.
        $contactPayload = null;
        if ($type === 'contacts') {
            $sent = $message['contacts'][0] ?? [];
            $contactName = data_get($sent, 'name.formatted_name')
                ?: trim((string) data_get($sent, 'name.first_name', '').' '.(string) data_get($sent, 'name.last_name', ''));
            if ($contactName === '') {
                $contactName = 'جهة اتصال';
            }
            $contactPayload = [
                'name' => $contactName,
                'phone' => data_get($sent, 'phones.0.phone'),
            ];
            $body = $contactName;
        }

        // A reply (quote) from the customer: resolve the quoted message so
        // the system can show what they replied to.
        $contextPayload = null;
        $quotedWamid = data_get($message, 'context.id');
        if ($quotedWamid) {
            $quoted = WhatsappMessage::where('meta_message_id', $quotedWamid)->first();
            $contextPayload = [
                'message_id' => $quotedWamid,
                'quoted_body' => $quoted?->body,
                'quoted_direction' => $quoted?->direction,
                'quoted_type' => $quoted?->type,
            ];
        }

        if ($body === null) {
            $body = 'رسالة واتساب';
        }

        // Idempotency: never store the same Meta message twice.
        $exists = isset($message['id'])
            && WhatsappMessage::where('meta_message_id', $message['id'])->exists();
        if ($exists) {
            return;
        }

        $payload = $message;
        if ($locationPayload) {
            $payload['location'] = $locationPayload;
        }
        if ($contactPayload) {
            $payload['contact'] = $contactPayload;
        }
        if ($contextPayload) {
            $payload['context'] = $contextPayload;
        }

        WhatsappMessage::create([
            'customer_id' => $customer->id,
            'direction' => 'in',
            'type' => $type,
            'body' => $body,
            'media_type' => $mediaType,
            'media_id' => $mediaId,
            'media_path' => $mediaPath,
            'meta_message_id' => $message['id'] ?? null,
            'status' => 'delivered',
            'meta_payload' => $payload,
        ]);

        // Push notification to the owner's phone (FCM) so he hears it
        // even with the app closed. Must never break the webhook: the
        // sender swallows all errors, and this block does too — the
        // webhook still answers Meta with HTTP 200 below.
        try {
            $fcm = app(FcmService::class);
            $title = $this->notificationTitle($customer);
            $preview = mb_strlen($body) > 200 ? mb_substr($body, 0, 200).'…' : $body;
            foreach (User::pluck('id') as $userId) {
                $fcm->sendToUser($userId, $title, $preview, [
                    'customer_id' => (string) $customer->id,
                    'type' => 'new_message',
                    // Duplicated in data so the app can show its own
                    // notification while it is in the foreground (where
                    // Android does not display the FCM notification).
                    'title' => $title,
                    'body' => $preview,
                ]);
            }
        } catch (\Throwable $e) {
            Log::warning('Push notification after inbound message failed', ['error' => $e->getMessage()]);
        }

        // Opt-out: customer asks to stop receiving messages.
        $text = trim((string) $body);
        if ($type === 'text' && in_array(mb_strtolower($text), ['إيقاف', 'ايقاف', 'stop', 'unsubscribe'], true)) {
            $customer->update(['consent_revoked_at' => now(), 'marketing_consent_at' => null]);
        }
    }

    /**
     * Notification title: the same display-name priority as the
     * Conversations page — (1) the name you registered them with,
     * (2) otherwise their WhatsApp @username, (3) otherwise only their
     * phone number. Auto-created placeholder names fall through.
     */
    private function notificationTitle(Customer $customer): string
    {
        $name = (string) ($customer->name ?? '');
        $isAuto = $name === ''
            || $name === 'مستخدم واتساب'
            || str_starts_with($name, 'عميل ')
            || ($customer->username && $name === '@'.$customer->username);
        if (! $isAuto) {
            return $name;
        }
        if ($customer->username) {
            return '@'.$customer->username;
        }
        if ($customer->phone) {
            return $customer->phone;
        }

        return 'مستخدم واتساب';
    }

    private function handleStatus(array $status): void
    {
        $message = WhatsappMessage::where('meta_message_id', $status['id'] ?? '')->first();
        if (! $message) {
            return;
        }

        // Log delivery failures with Meta's error detail so a "failed"
        // message can be diagnosed (e.g. BSUID recipient problems).
        if (($status['status'] ?? '') === 'failed' && isset($status['errors'])) {
            Log::warning('Meta message delivery failed', [
                'meta_message_id' => $status['id'] ?? null,
                'errors' => $status['errors'],
            ]);
        }

        $map = ['sent' => 'sent', 'delivered' => 'delivered', 'read' => 'read', 'failed' => 'failed'];
        $new = $map[strtolower($status['status'] ?? '')] ?? null;
        if ($new) {
            $message->update(['status' => $new]);
        }
    }

    private function downloadAndStore(string $mediaId, string $mediaType): ?string
    {
        try {
            $download = (new MetaClient)->downloadMedia($mediaId);
            // The stored extension must match the real file type, or the
            // file can never be opened by its viewer (a PDF saved as
            // .bin downloads as an unknown file). Cover every document
            // type WhatsApp can carry, not just audio/image/video.
            $ext = match ($download['mime']) {
                'audio/ogg' => 'ogg',
                'audio/mpeg' => 'mp3',
                'audio/mp4' => 'm4a',
                'audio/aac' => 'aac',
                'audio/wav', 'audio/x-wav' => 'wav',
                'image/jpeg' => 'jpg',
                'image/png' => 'png',
                'image/gif' => 'gif',
                'image/webp' => 'webp',
                'video/mp4' => 'mp4',
                'video/quicktime' => 'mov',
                'application/pdf' => 'pdf',
                'application/msword' => 'doc',
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document' => 'docx',
                'application/vnd.ms-excel' => 'xls',
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' => 'xlsx',
                'application/vnd.ms-powerpoint' => 'ppt',
                'application/vnd.openxmlformats-officedocument.presentationml.presentation' => 'pptx',
                'application/vnd.oasis.opendocument.text' => 'odt',
                'application/vnd.oasis.opendocument.spreadsheet' => 'ods',
                'application/vnd.oasis.opendocument.presentation' => 'odp',
                'text/plain' => 'txt',
                'text/csv' => 'csv',
                'application/zip' => 'zip',
                default => 'bin',
            };
            $path = 'whatsapp-media/'.uniqid('in_', true).'.'.$ext;
            Storage::disk('local')->put($path, $download['contents']);

            return $path;
        } catch (\Throwable $e) {
            Log::warning('Failed to download inbound media', ['media_id' => $mediaId, 'error' => $e->getMessage()]);

            return null;
        }
    }

    private function normalizePhone(string $phone): string
    {
        $phone = preg_replace('/\D/', '', $phone);

        return $phone === '' ? '' : '+'.$phone;
    }
}
