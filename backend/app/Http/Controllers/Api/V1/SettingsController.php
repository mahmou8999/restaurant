<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Setting;
use App\Services\WhatsApp\MetaClient;
use Illuminate\Http\Request;
use Throwable;

class SettingsController extends Controller
{
    private const KEYS = [
        'whatsapp.access_token',
        'whatsapp.phone_number_id',
        'whatsapp.business_account_id',
        'whatsapp.verify_token',
    ];

    public function whatsapp()
    {
        $client = new MetaClient;
        $values = [];
        foreach (self::KEYS as $key) {
            $short = str_replace('whatsapp.', '', $key);
            $value = Setting::get($key) ?? config('whatsapp.'.$short);
            $values[$short] = $value;
        }

        $connected = false;
        $phoneInfo = null;
        if ($client::isConfigured()) {
            try {
                $phoneInfo = $client->phoneNumber();
                $connected = true;
            } catch (Throwable) {
                $connected = false;
            }
        }

        return response()->json([
            'phone_number_id' => $values['phone_number_id'],
            'business_account_id' => $values['business_account_id'],
            'verify_token' => $values['verify_token'],
            // The access token is never returned in full.
            'access_token_set' => (bool) $values['access_token'],
            'access_token_masked' => $this->mask($values['access_token']),
            'webhook_url' => url('/api/v1/webhooks/meta'),
            'connected' => $connected,
            'phone_info' => $phoneInfo,
        ]);
    }

    public function updateWhatsapp(Request $request)
    {
        $data = $request->validate([
            'access_token' => ['nullable', 'string'],
            'phone_number_id' => ['nullable', 'string', 'max:100'],
            'business_account_id' => ['nullable', 'string', 'max:100'],
            'verify_token' => ['nullable', 'string', 'max:255'],
        ]);

        foreach ($data as $key => $value) {
            if ($value === null) {
                continue;
            }
            Setting::put('whatsapp.'.$key, $value);
        }

        return response()->json(['message' => 'تم حفظ إعدادات واتساب.']);
    }

    /** Live check against Meta: returns the phone number details or the error. */
    public function testWhatsapp(MetaClient $client)
    {
        try {
            $info = $client->phoneNumber();

            return response()->json([
                'connected' => true,
                'phone_info' => $info,
            ]);
        } catch (Throwable $e) {
            return response()->json([
                'connected' => false,
                'error' => $e->getMessage(),
            ], 422);
        }
    }

    private function mask(?string $value): ?string
    {
        if (! $value) {
            return null;
        }
        if (strlen($value) <= 8) {
            return str_repeat('•', strlen($value));
        }

        return substr($value, 0, 4).str_repeat('•', strlen($value) - 8).substr($value, -4);
    }
}
