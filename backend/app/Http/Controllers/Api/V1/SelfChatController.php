<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\SelfChatMessage;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;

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
