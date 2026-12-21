<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Customer;
use App\Models\SelfChatMessage;
use App\Models\WhatsappMessage;
use App\Services\WhatsApp\AudioConverter;
use App\Services\WhatsApp\MetaClient;
use App\Services\WhatsApp\VideoConverter;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

class SelfChatController extends Controller
{
    /**
     * The owner's private "my chat" — messages to himself. Everything is
     * stored only in this system and never sent through WhatsApp, so it
     * is always free and always available (no 24h window, no template,
     * no Meta cost). Only the logged-in owner can see it.
     */
    public function index(Request $request): JsonResponse
    {
        // Latest 50 first (the chat opens at the bottom). Older notes
        // load on scroll-up via ?before_id=<id> — same cursor pattern as
        // a real chat. Previously this returned up to 200 notes in one go.
        $query = SelfChatMessage::where('user_id', $request->user()->id)
            ->orderByDesc('id');
        if ($beforeId = (int) $request->query('before_id')) {
            $query->where('id', '<', $beforeId);
        }
        $page = $query->take(51)->get();
        $hasMore = $page->count() > 50;
        $messages = $page->take(50)->reverse()->values()
            ->map(fn (SelfChatMessage $m) => $this->present($m));

        return response()->json(['messages' => [
            'data' => $messages,
            'has_more' => $hasMore,
            'oldest_id' => $messages->first()['id'] ?? null,
        ]]);
    }

    /** Store a message in my chat (text, media or a voice note). */
    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'type' => ['required', 'string', 'in:text,audio,image,video,document'],
            'body' => ['required_if:type,text', 'nullable', 'string', 'max:4000'],
            'caption' => ['nullable', 'string', 'max:1000'],
            'audio' => ['required_if:type,audio', 'nullable', 'file', 'mimes:m4a,mp3,ogg,opus,wav,aac,webm,mp4', 'max:16384'],
            'file' => ['required_if:type,image,video,document', 'nullable', 'file', 'max:102400'],
        ]);

        $message = new SelfChatMessage([
            'user_id' => $request->user()->id,
            'type' => $data['type'],
            'body' => $data['body'] ?? null,
            'caption' => $data['caption'] ?? null,
        ]);

        if ($data['type'] === 'audio') {
            $message->media_path = $request->file('audio')->store('self-chat', 'local');
            $message->media_type = 'audio';
            $message->body = 'رسالة صوتية';
        } elseif (in_array($data['type'], ['image', 'video', 'document'], true)) {
            $message->media_path = $request->file('file')->store('self-chat', 'local');
            $message->media_type = $data['type'];
            if ($data['type'] === 'video') {
                // Store camera recordings as MP4 (not WebM) so the note
                // can be forwarded to a customer later without Meta
                // rejecting the format.
                try {
                    $converted = app(VideoConverter::class)->convertWebmToMp4($message->media_path);
                } catch (RuntimeException $e) {
                    Storage::disk('local')->delete($message->media_path);

                    return response()->json(['message' => $e->getMessage()], 422);
                }
                if ($converted['converted']) {
                    Storage::disk('local')->delete($message->media_path);
                    $message->media_path = $converted['path'];
                }
            }
            if (! $message->body) {
                // A document keeps its real name, so it can be recognised
                // and opened later by that name and type.
                $message->body = $data['type'] === 'document'
                    ? $request->file('file')->getClientOriginalName()
                    : ['image' => 'صورة', 'video' => 'فيديو', 'document' => 'ملف'][$data['type']];
            }
        }

        $message->save();

        return response()->json($this->present($message), 201);
    }

    /** Delete one message from my chat (and its stored file). */
    public function destroy(Request $request, SelfChatMessage $message): JsonResponse
    {
        if ($message->user_id !== $request->user()->id) {
            abort(404);
        }
        if ($message->media_path) {
            Storage::disk('local')->delete($message->media_path);
        }
        $message->delete();

        return response()->json(['message' => 'تم حذف الرسالة.']);
    }

    /** Clear my whole chat (all messages and their files). */
    public function clear(Request $request): JsonResponse
    {
        $messages = SelfChatMessage::where('user_id', $request->user()->id)->get();
        foreach ($messages as $message) {
            if ($message->media_path) {
                Storage::disk('local')->delete($message->media_path);
            }
            $message->delete();
        }

        return response()->json(['message' => 'تم مسح المحادثة.']);
    }

    /**
     * Forward one of my-chat messages to a customer. The note itself
     * stays in my chat; a copy is sent to the customer as a fresh
     * WhatsApp message (Meta has no native forward). Like every
     * free-form message it needs the customer's 24h window open —
     * Meta error 131047 is returned as a clear Arabic message.
     */
    public function forward(Request $request, SelfChatMessage $message, MetaClient $client): JsonResponse
    {
        if ($message->user_id !== $request->user()->id) {
            abort(404);
        }
        $data = $request->validate([
            'target_customer_id' => ['required', 'integer', 'exists:customers,id'],
        ]);
        $target = Customer::findOrFail($data['target_customer_id']);
        if ($target->blocked) {
            return response()->json(['message' => 'العميل المستلم محظور.'], 422);
        }

        $payload = ['forwarded' => true, 'from_self_chat' => true];
        try {
            if ($message->type === 'text') {
                $response = $client->sendText($target->recipientId(), (string) $message->body);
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
                if (! $message->media_path || ! Storage::disk('local')->exists($message->media_path)) {
                    return response()->json(['message' => 'ملف الصوت غير موجود على السيرفر.'], 422);
                }
                // My-chat recordings are stored unconverted (WebM from the
                // browser/app recorder) — convert for Meta, but keep the
                // original note file untouched.
                $converted = app(AudioConverter::class)->convertForMeta(
                    $message->media_path,
                    (bool) $target->phone
                );
                $response = $client->sendAudio($target->recipientId(), $converted['full_path']);
                $new = WhatsappMessage::create([
                    'customer_id' => $target->id,
                    'direction' => 'out',
                    'type' => 'audio',
                    'media_type' => 'audio',
                    'media_path' => $converted['path'],
                    'body' => 'رسالة صوتية',
                    'meta_message_id' => data_get($response, 'messages.0.id'),
                    'status' => 'sent',
                    'meta_payload' => array_merge($response, $payload),
                ]);
            } elseif (in_array($message->type, ['image', 'video', 'document'], true)) {
                $fullPath = $message->media_path ? Storage::disk('local')->path($message->media_path) : null;
                if (! $fullPath || ! is_file($fullPath)) {
                    return response()->json(['message' => 'ملف الوسائط غير موجود على السيرفر.'], 422);
                }
                if ($message->type === 'video') {
                    // Notes saved before in-app camera support may still
                    // be WebM; convert once and keep the note as MP4.
                    $converted = app(VideoConverter::class)->convertWebmToMp4($message->media_path);
                    if ($converted['converted']) {
                        Storage::disk('local')->delete($message->media_path);
                        $message->update(['media_path' => $converted['path']]);
                        $fullPath = $converted['full_path'];
                    }
                }
                // Clear Arabic errors before Meta rejects the media:
                // images JPEG/PNG up to 5MB, video MP4/3GPP up to 16MB.
                $mimeType = mime_content_type($fullPath) ?: '';
                if ($message->type === 'image') {
                    if (! in_array($mimeType, ['image/jpeg', 'image/png'], true)) {
                        return response()->json(['message' => 'صيغة الصورة غير مدعومة في واتساب — استخدم صورة JPG أو PNG.'], 422);
                    }
                    if (filesize($fullPath) > 5 * 1024 * 1024) {
                        return response()->json(['message' => 'حجم الصورة أكبر من حد واتساب (5 ميجا) — اختر صورة أصغر.'], 422);
                    }
                }
                if ($message->type === 'video') {
                    if (! in_array($mimeType, ['video/mp4', 'video/3gpp'], true)) {
                        return response()->json(['message' => 'صيغة الفيديو غير مدعومة في واتساب — استخدم فيديو MP4.'], 422);
                    }
                    if (filesize($fullPath) > 16 * 1024 * 1024) {
                        return response()->json(['message' => 'حجم الفيديو أكبر من حد واتساب (16 ميجا) — صوّر فيديو أقصر.'], 422);
                    }
                }
                // A document keeps its real name; the caption is the one
                // saved with the note (generic labels are not captions).
                $filename = $message->type === 'document' ? $message->body : null;
                $caption = $message->caption
                    ?: (in_array($message->body, ['صورة', 'فيديو', 'ملف'], true) || $message->type === 'document'
                        ? null
                        : $message->body);
                $response = $client->sendMedia(
                    $target->recipientId(),
                    $message->type,
                    $fullPath,
                    $caption,
                    null,
                    $filename
                );
                $new = WhatsappMessage::create([
                    'customer_id' => $target->id,
                    'direction' => 'out',
                    'type' => $message->type,
                    'media_type' => $message->type,
                    'media_path' => $message->media_path,
                    'body' => $caption ?: $message->body,
                    'meta_message_id' => data_get($response, 'messages.0.id'),
                    'status' => 'sent',
                    'meta_payload' => array_merge(
                        $response,
                        $payload,
                        $filename ? ['filename' => $filename] : []
                    ),
                ]);
            } else {
                return response()->json(['message' => 'هذا النوع من الرسائل لا يمكن إعادة توجيهه.'], 422);
            }
        } catch (RuntimeException $e) {
            if ($e->getCode() === 131047) {
                return response()->json([
                    'message' => 'نافذة الـ24 ساعة مقفولة عند هذا العميل، فإعادة التوجيه لن تصله. أرسل له قالباً أولاً أو انتظر أن يراسلك.',
                ], 422);
            }

            return response()->json(['message' => 'تعذّرت إعادة التوجيه: '.$e->getMessage()], 422);
        }

        return response()->json($new, 201);
    }

    /** Stream a stored self-chat media file (voice note, image, ...). */
    public function media(Request $request, SelfChatMessage $message)
    {
        if ($message->user_id !== $request->user()->id) {
            abort(404);
        }
        if (! $message->media_path || ! Storage::disk('local')->exists($message->media_path)) {
            abort(404);
        }

        // Download under the file's real name when the body carries it
        // (a document keeps its original name), so it opens correctly.
        $fileName = $message->type === 'document' && $message->body
            && preg_match('/\.[a-z0-9]{2,5}$/i', $message->body)
            ? $message->body
            : basename($message->media_path);

        return Storage::disk('local')->response($message->media_path, $fileName);
    }

    /**
     * Present a self-chat message in the same shape the Conversations
     * page expects for a chat message (direction out, no wamid, no
     * Meta payload — it never went through WhatsApp).
     */
    private function present(SelfChatMessage $message): array
    {
        return [
            'id' => $message->id,
            'customer_id' => 'self',
            'direction' => 'out',
            'type' => $message->type,
            'body' => $message->body,
            'media_type' => $message->media_type,
            'media_id' => null,
            'media_path' => $message->media_path,
            'meta_message_id' => null,
            'status' => 'sent',
            'meta_payload' => ['self_chat' => true],
            'created_at' => $message->created_at,
            'updated_at' => $message->updated_at,
        ];
    }
}
