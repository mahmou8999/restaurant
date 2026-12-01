<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\DeviceToken;
use Illuminate\Http\Request;

class DeviceTokenController extends Controller
{
    /**
     * Register (or refresh) this device's FCM token for push
     * notifications. A token is unique per device: if the same token is
     * sent again — after an app reinstall, or a new login — it is simply
     * reassigned to the current user instead of creating a duplicate.
     */
    public function store(Request $request)
    {
        $data = $request->validate([
            'token' => ['required', 'string', 'max:1000'],
            'platform' => ['nullable', 'string', 'in:android,ios,web'],
        ]);

        $deviceToken = DeviceToken::updateOrCreate(
            ['token' => $data['token']],
            [
                'user_id' => $request->user()->id,
                'platform' => $data['platform'] ?? 'android',
            ]
        );

        return response()->json(['device_token' => $deviceToken]);
    }

    /**
     * Remove a device token. With a token in the body, only that token
     * is removed (scoped to the authenticated user); without one, all of
     * the user's tokens are removed — e.g. on logout from every device.
     */
    public function destroy(Request $request)
    {
        $data = $request->validate([
            'token' => ['nullable', 'string', 'max:1000'],
        ]);

        $query = DeviceToken::where('user_id', $request->user()->id);
        if (! empty($data['token'])) {
            $query->where('token', $data['token']);
        }
        $query->delete();

        return response()->json(['ok' => true]);
    }
}
