<?php

namespace App\Services;

use App\Models\DeviceToken;
use Illuminate\Support\Facades\Log;
use Kreait\Firebase\Factory;
use Kreait\Firebase\Messaging;
use Kreait\Firebase\Messaging\CloudMessage;
use Kreait\Firebase\Messaging\Notification;

/**
 * Sends push notifications through Firebase Cloud Messaging (HTTP v1).
 *
 * HARD GUARANTEE: this service never throws and never breaks its caller.
 * If Firebase is not configured (no FIREBASE_CREDENTIALS env, or the
 * service-account file is missing/unreadable), every call silently does
 * nothing. If a single send fails, it is logged and the rest continue.
 * The Meta webhook depends on this — a push failure must never stop a
 * message from being saved or the webhook from answering Meta.
 */
class FcmService
{
    public function sendToUser($userId, $title, $body, array $data = []): void
    {
        try {
            $tokens = DeviceToken::where('user_id', $userId)->pluck('token')->all();
            if ($tokens === []) {
                return;
            }

            $messaging = $this->messaging();
            if ($messaging === null) {
                return;
            }

            $title = (string) $title !== '' ? (string) $title : 'وِصال';
            $body = (string) $body !== '' ? (string) $body : 'رسالة جديدة';
            // FCM data values must be strings.
            $data = array_map('strval', $data);

            foreach ($tokens as $token) {
                try {
                    // kreait/firebase-php v8: build with ::new() + withToken().
                    // (withTarget() was removed in v8 — calling it throws.)
                    $message = CloudMessage::new()
                        ->withToken($token)
                        ->withNotification(Notification::create($title, $body))
                        ->withData($data);
                    $messaging->send($message);
                } catch (\Throwable $e) {
                    Log::warning('FCM send failed for a device token', [
                        'user_id' => $userId,
                        'error' => $e->getMessage(),
                    ]);
                }
            }
        } catch (\Throwable $e) {
            Log::warning('FCM send failed', [
                'user_id' => $userId,
                'error' => $e->getMessage(),
            ]);
        }
    }

    /**
     * The FCM messaging client, or null when Firebase is not configured.
     * Built lazily so a missing credential file costs nothing on
     * webhooks that never send a push.
     */
    private function messaging(): ?Messaging
    {
        $path = (string) env('FIREBASE_CREDENTIALS', '');
        if ($path === '' || ! is_readable($path)) {
            Log::info('FCM not configured; skipping push notification');
            return null;
        }

        try {
            return (new Factory)->withServiceAccount($path)->createMessaging();
        } catch (\Throwable $e) {
            Log::warning('FCM could not be initialised', ['error' => $e->getMessage()]);

            return null;
        }
    }
}
