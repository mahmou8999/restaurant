<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Customer;
use App\Models\WhatsappMessage;
use App\Services\WhatsApp\MetaClient;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

class ConversationController extends Controller
{
    /** Customers ordered by most recent message. */
    public function index(Request $request)
    {
        // The list is normally only customers who already have a chat.
        // But when searching, include EVERY matching customer — even ones
        // with no messages yet — so the user can find any account by name
        // or number and open its chat (like searching contacts in WhatsApp).
        $search = $request->query('search');
        $query = Customer::query()
            ->with(['messages' => fn ($q) => $q->latest()->take(1)]);
        if ($search) {
            $query->where(function ($q) use ($search) {
                $q->where('name', 'like', "%{$search}%")
                    ->orWhere('phone', 'like', "%{$search}%")
                    ->orWhere('username', 'like', "%{$search}%");
            });
        } else {
            $query->whereHas('messages');
        }

        $customers = $query->get()->sortByDesc(
            fn ($customer) => optional($customer->messages->first())->created_at
        )->values();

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

    public function show(Customer $customer)
    {
        $messages = $customer->messages()->oldest()->paginate(100);

        return response()->json([
            'customer' => $customer,
            'messages' => $messages,
        ]);
    }

    /**
     * Reply to a customer. Free-form text (or a voice note) is allowed here
     * because it is a reply inside the customer-service context. Meta only
     * accepts it inside the 24h window — Meta's error is returned otherwise.
     */
    public function reply(Request $request, Customer $customer, MetaClient $client)
    {
        if ($customer->blocked) {
            return response()->json(['message' => 'هذا العميل محظور. ألغِ الحظر أولًا لإرسال رسائل له.'], 422);
        }
        $data = $request->validate([
            'type' => ['required', 'string', 'in:text,audio'],
            'body' => ['required_if:type,text', 'nullable', 'string', 'max:4000'],
            'audio' => ['required_if:type,audio', 'nullable', 'file', 'mimes:m4a,mp3,ogg,opus,wav,aac,webm,mp4', 'max:16384'],
        ]);

        if ($data['type'] === 'audio') {
            $path = $request->file('audio')->store('whatsapp-media', 'local');
            $fullPath = Storage::disk('local')->path($path);
            // Meta rejects WebM (browsers record voice notes as WebM, which
            // PHP detects as video/webm). Convert it to OGG/Opus — the
            // native WhatsApp voice-note format, which Meta accepts.
            // Use explicit, safe Opus settings: a plain libopus pass-through
            // of the browser's MediaRecorder stream produces a file Meta
            // accepts on upload but then fails to deliver (status "failed").
            // Re-encoding with a fixed bitrate + voip application normalises
            // the stream and delivers reliably.
            //
            // Exception: to a BSUID-only customer (username, no phone number)
            // Meta's media scrutiny rejects OGG/Opus with error 131053
            // ("Media file scrutiny failed"), while MP3 delivers fine. So
            // BSUID recipients get MP3, phone-number recipients get OGG/Opus
            // (the native WhatsApp voice-note format).
            $mimeType = mime_content_type($fullPath) ?: '';
            if (in_array($mimeType, ['video/webm', 'audio/webm'], true)) {
                if ($customer->phone) {
                    $convertedPath = $fullPath.'.ogg';
                    $convertedStoragePath = $path.'.ogg';
                    $ffmpegArgs = ['ffmpeg', '-y', '-i', $fullPath, '-c:a', 'libopus', '-b:a', '32k', '-ar', '48000', '-ac', '1', '-application', 'voip', $convertedPath];
                } else {
                    $convertedPath = $fullPath.'.mp3';
                    $convertedStoragePath = $path.'.mp3';
                    $ffmpegArgs = ['ffmpeg', '-y', '-i', $fullPath, '-c:a', 'libmp3lame', '-b:a', '64k', '-ar', '44100', '-ac', '1', $convertedPath];
                }
                $result = Process::run($ffmpegArgs);
                if ($result->successful() && is_file($convertedPath)) {
                    Storage::disk('local')->delete($path);
                    $path = $convertedStoragePath;
                    $fullPath = $convertedPath;
                } else {
                    Storage::disk('local')->delete($path);
                    throw new RuntimeException('تعذّر تحويل التسجيل الصوتي. حاول مرة أخرى.');
                }
            }
            $response = $client->sendAudio($customer->recipientId(), $fullPath);
            $message = WhatsappMessage::create([
                'customer_id' => $customer->id,
                'direction' => 'out',
                'type' => 'audio',
                'media_type' => 'audio',
                'media_path' => $path,
                'body' => 'رسالة صوتية',
                'meta_message_id' => data_get($response, 'messages.0.id'),
                'status' => 'sent',
                'meta_payload' => $response,
            ]);
        } else {
            $response = $client->sendText($customer->recipientId(), $data['body']);
            $message = WhatsappMessage::create([
                'customer_id' => $customer->id,
                'direction' => 'out',
                'type' => 'text',
                'body' => $data['body'],
                'meta_message_id' => data_get($response, 'messages.0.id'),
                'status' => 'sent',
                'meta_payload' => $response,
            ]);
        }

        return response()->json($message, 201);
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

        return Storage::disk('local')->response($message->media_path);
    }
}
