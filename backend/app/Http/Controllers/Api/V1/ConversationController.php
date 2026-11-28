<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Customer;
use App\Models\WhatsappMessage;
use App\Services\WhatsApp\MetaClient;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;

class ConversationController extends Controller
{
    /** Customers ordered by most recent message. */
    public function index(Request $request)
    {
        $query = Customer::query()
            ->with(['messages' => fn ($q) => $q->latest()->take(1)])
            ->whereHas('messages');
        if ($search = $request->query('search')) {
            $query->where(function ($q) use ($search) {
                $q->where('name', 'like', "%{$search}%")
                    ->orWhere('phone', 'like', "%{$search}%");
            });
        }

        $customers = $query->get()->sortByDesc(
            fn ($customer) => optional($customer->messages->first())->created_at
        )->values();

        return response()->json($customers);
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
        $data = $request->validate([
            'type' => ['required', 'string', 'in:text,audio'],
            'body' => ['required_if:type,text', 'nullable', 'string', 'max:4000'],
            'audio' => ['required_if:type,audio', 'nullable', 'file', 'mimes:m4a,mp3,ogg,opus,wav,aac', 'max:16384'],
        ]);

        if ($data['type'] === 'audio') {
            $path = $request->file('audio')->store('whatsapp-media', 'local');
            $fullPath = Storage::disk('local')->path($path);
            $response = $client->sendAudio($customer->phone, $fullPath);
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
            $response = $client->sendText($customer->phone, $data['body']);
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

    /** Stream a stored inbound/outbound media file (voice notes, images). */
    public function media(WhatsappMessage $message)
    {
        if (! $message->media_path || ! Storage::disk('local')->exists($message->media_path)) {
            abort(404);
        }

        return Storage::disk('local')->response($message->media_path);
    }
}
