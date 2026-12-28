<?php

use App\Http\Controllers\Api\V1\AuthController;
use App\Http\Controllers\Api\V1\ConversationController;
use App\Http\Controllers\Api\V1\CustomerController;
use App\Http\Controllers\Api\V1\DashboardController;
use App\Http\Controllers\Api\V1\DeviceTokenController;
use App\Http\Controllers\Api\V1\MetaWebhookController;
use App\Http\Controllers\Api\V1\SendController;
use App\Http\Controllers\Api\V1\SelfChatController;
use App\Http\Controllers\Api\V1\SettingsController;
use App\Http\Controllers\Api\V1\TemplateController;
use Illuminate\Support\Facades\Route;

Route::prefix('v1')->group(function () {
    // Public: auth + Meta webhook.
    Route::post('auth/login', [AuthController::class, 'login'])->middleware('throttle:5,1');
    Route::post('auth/register', [AuthController::class, 'register'])->middleware('throttle:5,1');
    Route::get('webhooks/meta', [MetaWebhookController::class, 'verify']);
    Route::post('webhooks/meta', [MetaWebhookController::class, 'receive']);

    Route::middleware('auth:sanctum')->group(function () {
        Route::post('auth/logout', [AuthController::class, 'logout']);
        Route::get('auth/me', [AuthController::class, 'me']);

        // Push-notification device tokens (FCM) for the Android app.
        Route::post('device-tokens', [DeviceTokenController::class, 'store']);
        Route::delete('device-tokens', [DeviceTokenController::class, 'destroy']);

        Route::get('dashboard', [DashboardController::class, 'index']);

        Route::get('customers/export', [CustomerController::class, 'export']);
        Route::get('customers/export-template', [CustomerController::class, 'exportTemplate']);
        Route::post('customers/import', [CustomerController::class, 'import']);
        // Phone-contacts sync from the Android app (names + new numbers).
        Route::post('customers/sync-contacts', [CustomerController::class, 'syncContacts']);
        Route::get('customers/vip', [CustomerController::class, 'vip']);
        Route::post('customers/{customer}/consent', [CustomerController::class, 'consent']);
        Route::post('customers/{customer}/vip', [CustomerController::class, 'toggleVip']);
        Route::apiResource('customers', CustomerController::class);
        Route::get('customers/{customer}/messages', [CustomerController::class, 'messages']);

        Route::apiResource('templates', TemplateController::class);
        Route::post('templates/{template}/submit', [TemplateController::class, 'submit']);
        Route::post('templates/{template}/sync', [TemplateController::class, 'sync']);
        // Stored header image/video, for preview in the templates list
        // and on the Send page.
        Route::get('templates/{template}/header-media', [TemplateController::class, 'headerMedia']);

        Route::post('sends/preview', [SendController::class, 'preview']);
        Route::get('sends', [SendController::class, 'index']);
        Route::post('sends', [SendController::class, 'store']);
        Route::get('sends/{send}', [SendController::class, 'show']);

        Route::get('conversations', [ConversationController::class, 'index']);
        Route::get('conversations/ping', [ConversationController::class, 'ping']);
        Route::get('conversations/{customer}', [ConversationController::class, 'show']);
        Route::post('conversations/{customer}/messages', [ConversationController::class, 'reply']);
        // One-message actions (delete/edit are local-only: Meta's Cloud API
        // has no endpoint to delete or edit a message already sent).
        Route::delete('conversations/{customer}/messages/{message}', [ConversationController::class, 'deleteMessage']);
        Route::patch('conversations/{customer}/messages/{message}', [ConversationController::class, 'editMessage']);
        Route::post('conversations/{customer}/messages/{message}/forward', [ConversationController::class, 'forwardMessage']);
        Route::post('conversations/{customer}/messages/{message}/reaction', [ConversationController::class, 'reactMessage']);
        Route::delete('conversations/{customer}', [ConversationController::class, 'destroy']);
        Route::post('conversations/{customer}/block', [ConversationController::class, 'block']);
        Route::post('conversations/{customer}/unblock', [ConversationController::class, 'unblock']);
        Route::get('media/{message}', [ConversationController::class, 'media']);

        // My chat — the owner's private notes to himself. Local only:
        // never sent through WhatsApp, always free, always available.
        Route::get('self-chat/messages', [SelfChatController::class, 'index']);
        Route::post('self-chat/messages', [SelfChatController::class, 'store']);
        Route::delete('self-chat/messages', [SelfChatController::class, 'clear']);
        Route::delete('self-chat/messages/{message}', [SelfChatController::class, 'destroy']);
        // Forward a my-chat note to a customer (the note stays saved).
        Route::post('self-chat/messages/{message}/forward', [SelfChatController::class, 'forward']);
        Route::get('self-chat/media/{message}', [SelfChatController::class, 'media']);

        Route::get('settings/whatsapp', [SettingsController::class, 'whatsapp']);
        Route::put('settings/whatsapp', [SettingsController::class, 'updateWhatsapp']);
        Route::post('settings/whatsapp/test', [SettingsController::class, 'testWhatsapp']);
        Route::get('settings/whatsapp/profile', [SettingsController::class, 'profile']);
        Route::post('settings/whatsapp/profile-picture', [SettingsController::class, 'updateProfilePicture']);
    });
});
