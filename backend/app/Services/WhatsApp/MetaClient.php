<?php

namespace App\Services\WhatsApp;

use App\Models\Setting;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use RuntimeException;

/** Thrown when Meta is unreachable or returns a 5xx / timeout. */
class WhatsAppConnectionException extends RuntimeException
{
    public function __construct(string $message = 'WhatsApp API is unreachable.', int $code = 0)
    {
        parent::__construct($message, $code);
    }
}

/**
 * Official Meta WhatsApp Cloud API client.
 * Credentials come from the settings table first, then .env (config/whatsapp.php).
 */
class MetaClient
{
    public static function resolve(string $key): ?string
    {
        $fromSettings = Setting::get('whatsapp.'.$key);

        return $fromSettings !== null && $fromSettings !== ''
            ? $fromSettings
            : config('whatsapp.'.$key);
    }

    public static function isConfigured(): bool
    {
        return (bool) static::resolve('access_token')
            && (bool) static::resolve('phone_number_id');
    }

    /**
     * Send an approved template. $params are ordered body values
     * ({{1}}, {{2}}, ...). $headerParam, when the template has a header,
     * is one of:
     *   ['type' => 'text',  'text' => '...']          text header variable
     *   ['type' => 'image', 'media_id' => '...']      image header media
     *   ['type' => 'video', 'media_id' => '...']      video header media
     */
    public function sendTemplate(string $phone, string $templateName, array $params = [], string $language = 'ar', ?array $headerParam = null): array
    {
        $components = [];
        if ($headerParam !== null) {
            $type = $headerParam['type'] ?? 'text';
            if ($type === 'image' || $type === 'video') {
                $parameter = ['type' => $type, $type => ['id' => (string) ($headerParam['media_id'] ?? '')]];
            } else {
                $parameter = ['type' => 'text', 'text' => (string) ($headerParam['text'] ?? '')];
            }
            $components[] = ['type' => 'header', 'parameters' => [$parameter]];
        }
        if ($params !== []) {
            $components[] = [
                'type' => 'body',
                'parameters' => array_map(
                    fn ($value) => ['type' => 'text', 'text' => (string) $value],
                    array_values($params)
                ),
            ];
        }

        $template = ['name' => $templateName, 'language' => ['code' => $language]];
        if ($components !== []) {
            $template['components'] = $components;
        }

        return $this->send([
            'messaging_product' => 'whatsapp',
            ...$this->recipientPayload($phone),
            'type' => 'template',
            'template' => $template,
        ]);
    }

    /** Free-form text — only valid as a reply inside the 24h customer-service window. $replyTo is the wamid of the message being quoted (reply). */
    public function sendText(string $phone, string $body, ?string $replyTo = null): array
    {
        return $this->send($this->withContext([
            'messaging_product' => 'whatsapp',
            ...$this->recipientPayload($phone),
            'type' => 'text',
            'text' => ['body' => $body, 'preview_url' => false],
        ], $replyTo));
    }

    /** Send a voice note: upload the audio file to Meta, then send it as an audio message. */
    public function sendAudio(string $phone, string $filePath, ?string $replyTo = null): array
    {
        $mediaId = $this->uploadMedia($filePath);

        return $this->send($this->withContext([
            'messaging_product' => 'whatsapp',
            ...$this->recipientPayload($phone),
            'type' => 'audio',
            'audio' => ['id' => $mediaId],
        ], $replyTo));
    }

    /**
     * Send an image, video or document: upload the file to Meta, then send
     * it as a media message with an optional caption. $type is one of
     * 'image', 'video', 'document'. $replyTo is the wamid being quoted.
     */
    public function sendMedia(string $phone, string $type, string $filePath, ?string $caption = null, ?string $replyTo = null, ?string $filename = null): array
    {
        $mediaId = $this->uploadMedia($filePath);
        $media = ['id' => $mediaId];
        if ($caption !== null && $caption !== '') {
            $media['caption'] = $caption;
        }
        if ($type === 'document') {
            // The name the customer sees in WhatsApp: the file's real
            // name, not the random hash Laravel stored it under.
            $media['filename'] = $filename ?: basename($filePath);
        }

        return $this->send($this->withContext([
            'messaging_product' => 'whatsapp',
            ...$this->recipientPayload($phone),
            'type' => $type,
            $type => $media,
        ], $replyTo));
    }

    /** Send a location (latitude/longitude, optional name/address). $replyTo is the wamid being quoted. */
    public function sendLocation(string $phone, float $latitude, float $longitude, ?string $name = null, ?string $address = null, ?string $replyTo = null): array
    {
        $location = ['latitude' => $latitude, 'longitude' => $longitude];
        if ($name !== null && $name !== '') {
            $location['name'] = $name;
        }
        if ($address !== null && $address !== '') {
            $location['address'] = $address;
        }

        return $this->send($this->withContext([
            'messaging_product' => 'whatsapp',
            ...$this->recipientPayload($phone),
            'type' => 'location',
            'location' => $location,
        ], $replyTo));
    }

    /**
     * Send a contact card (name + phone). The recipient sees a tappable
     * contact they can save or call. $contact is one Meta contact object:
     * ['name' => ['formatted_name' => ..., 'first_name' => ...],
     *  'phones' => [['phone' => ..., 'type' => 'CELL', 'wa_id' => ...]]].
     * $replyTo is the wamid being quoted.
     */
    public function sendContact(string $phone, array $contact, ?string $replyTo = null): array
    {
        return $this->send($this->withContext([
            'messaging_product' => 'whatsapp',
            ...$this->recipientPayload($phone),
            'type' => 'contacts',
            'contacts' => [$contact],
        ], $replyTo));
    }

    /**
     * Send a reaction (emoji) to a message, or remove it with an empty
     * emoji. $messageId is the wamid of the message being reacted to.
     */
    public function sendReaction(string $phone, string $messageId, string $emoji): array
    {
        return $this->send([
            'messaging_product' => 'whatsapp',
            ...$this->recipientPayload($phone),
            'type' => 'reaction',
            'reaction' => ['message_id' => $messageId, 'emoji' => $emoji],
        ]);
    }

    /**
     * Attach a reply context (quote) to a send payload. $replyTo is the
     * wamid of the message being replied to; Meta shows it as a quoted
     * reply on the recipient's phone.
     */
    private function withContext(array $payload, ?string $replyTo): array
    {
        if ($replyTo !== null && $replyTo !== '') {
            $payload['context'] = ['message_id' => $replyTo];
        }

        return $payload;
    }

    /**
     * Build the recipient part of a send payload.
     *
     * A phone number goes in `to`. A BSUID (business-scoped user ID, e.g.
     * "EG.1759876678801339" — country code + "." + id, sent by Meta for
     * users who message with a username and hide their number) MUST go in
     * the `recipient` field and `to` must be omitted: putting a BSUID in
     * `to` makes Meta strip it to digits (a number belonging to nobody)
     * and the message fails after acceptance with error 131026.
     * When both are present Meta prefers the phone number, so a BSUID-only
     * customer is sent with `recipient` alone.
     */
    private function recipientPayload(string $recipient): array
    {
        if (str_contains($recipient, '.')) {
            return ['recipient' => $recipient];
        }

        return ['to' => ltrim($recipient, '+')];
    }

    /** Upload a local file to Meta and return its media id. */
    public function uploadMedia(string $filePath): string
    {
        if (! is_file($filePath) || ! is_readable($filePath)) {
            throw new RuntimeException('The media file is not readable.');
        }
        $contents = file_get_contents($filePath);
        if ($contents === false) {
            throw new RuntimeException('The media file could not be read.');
        }
        $mimeType = mime_content_type($filePath) ?: 'application/octet-stream';

        $upload = $this->request()
            ->attach('file', $contents, basename($filePath), ['Content-Type' => $mimeType])
            ->post($this->baseUrl().'/media', ['messaging_product' => 'whatsapp']);

        $this->throwIfFailed($upload);
        $mediaId = $upload->json('id');
        if (! is_string($mediaId) || $mediaId === '') {
            throw new RuntimeException('WhatsApp did not return a media ID.');
        }

        return $mediaId;
    }

    /** Download a media object from Meta. Returns ['contents' => binary, 'mime' => string]. */
    public function downloadMedia(string $mediaId): array
    {
        $meta = $this->request()->get($this->graphBase().'/'.$mediaId);
        $this->throwIfFailed($meta);
        $url = $meta->json('url');
        $mime = $meta->json('mime_type') ?? 'application/octet-stream';
        if (! is_string($url) || $url === '') {
            throw new RuntimeException('WhatsApp did not return a media URL.');
        }

        $file = $this->request()->get($url);
        $this->throwIfFailed($file);

        return ['contents' => $file->body(), 'mime' => $mime];
    }

    /** Check the configured phone number (used by the Settings connection test). */
    public function phoneNumber(): array
    {
        $response = $this->request()->get(
            $this->baseUrl().'?fields=display_phone_number,verified_name'
        );
        $this->throwIfFailed($response);

        return $response->json() ?? [];
    }

    /**
     * Block a WhatsApp user so they can no longer message the business
     * (and the business can no longer message them). Meta only allows
     * blocking users who messaged the business in the last 24 hours —
     * otherwise Meta returns error 131047.
     */
    public function blockUser(string $phone): array
    {
        $response = $this->request()->post($this->baseUrl().'/block_users', [
            'messaging_product' => 'whatsapp',
            'block_users' => [['user' => ltrim($phone, '+')]],
        ]);
        $this->throwIfFailed($response);

        return $response->json() ?? [];
    }

    /** Unblock a previously blocked WhatsApp user. */
    public function unblockUser(string $phone): array
    {
        $response = $this->request()->delete($this->baseUrl().'/block_users', [
            'messaging_product' => 'whatsapp',
            'block_users' => [['user' => ltrim($phone, '+')]],
        ]);
        $this->throwIfFailed($response);

        return $response->json() ?? [];
    }

    /** Read the business profile (about, description, profile picture URL, ...). */
    public function getBusinessProfile(): array
    {
        $response = $this->request()->get(
            $this->baseUrl().'/whatsapp_business_profile?fields=about,address,description,email,profile_picture_url,websites,vertical'
        );
        $this->throwIfFailed($response);

        return $response->json() ?? [];
    }

    /** Update business profile fields (about, description, profile_picture_handle, ...). */
    public function updateBusinessProfile(array $fields): array
    {
        $response = $this->request()->post(
            $this->baseUrl().'/whatsapp_business_profile',
            array_merge(['messaging_product' => 'whatsapp'], $fields)
        );
        $this->throwIfFailed($response);

        return $response->json() ?? [];
    }

    /**
     * Upload a profile picture (JPEG/PNG) via Meta's Resumable Upload API
     * and return the profile_picture_handle to use in updateBusinessProfile.
     */
    public function uploadProfilePicture(string $filePath, string $fileName, string $mimeType): string
    {
        return $this->resumableUpload($filePath, $fileName, $mimeType);
    }

    /**
     * Upload a template header image/video via Meta's Resumable Upload API
     * and return the header handle to reference in the template's HEADER
     * component example (example.header_handle) at creation time.
     */
    public function uploadTemplateMedia(string $filePath, string $fileName, string $mimeType): string
    {
        return $this->resumableUpload($filePath, $fileName, $mimeType);
    }

    /**
     * Meta's Resumable Upload API: (1) open an upload session on the app,
     * (2) upload the binary with an OAuth token, (3) return the handle.
     * Used for the profile picture and for template header media.
     */
    private function resumableUpload(string $filePath, string $fileName, string $mimeType): string
    {
        $appId = static::resolve('app_id');
        if (! $appId) {
            throw new RuntimeException('معرّف تطبيق ميتا (App ID) غير مضبوط. أدخله في .env (WHATSAPP_APP_ID).');
        }
        $size = filesize($filePath);
        if ($size === false || $size <= 0) {
            throw new RuntimeException('ملف الصورة غير صالح.');
        }

        // 1. Open the upload session.
        $session = $this->request()->post(
            $this->graphBase().'/'.$appId.'/uploads',
            [
                'file_name' => $fileName,
                'file_length' => $size,
                'file_type' => $mimeType,
            ]
        );
        $this->throwIfFailed($session);
        $sessionId = $session->json('id');
        if (! is_string($sessionId) || $sessionId === '') {
            throw new RuntimeException('تعذّر فتح جلسة رفع الصورة.');
        }

        // 2. Upload the binary. This call uses an OAuth token (not Bearer)
        // and a file_offset header. The session id already starts with
        // "upload:" and carries a "?sig=" query part — it must be used
        // verbatim as the URL path (no extra "upload:" prefix, no encoding).
        $token = static::resolve('access_token');
        $contents = file_get_contents($filePath);
        if ($contents === false) {
            throw new RuntimeException('تعذّرت قراءة ملف الصورة.');
        }
        $upload = Http::withHeaders([
            'Authorization' => 'OAuth '.$token,
            'file_offset' => '0',
        ])
            ->withBody($contents, $mimeType)
            ->connectTimeout(10)
            ->timeout(60)
            ->post($this->graphBase().'/'.$sessionId);
        $this->throwIfFailed($upload);
        $handle = $upload->json('h');
        if (! is_string($handle) || $handle === '') {
            throw new RuntimeException('تعذّر رفع الصورة إلى ميتا.');
        }

        return $handle;
    }

    /**
     * Submit a template to Meta for approval. Returns Meta's response
     * (includes the template `id`). Requires the
     * `whatsapp_business_management` permission on the access token.
     *
     * $header, when given, is one of:
     *   ['type' => 'text',  'text' => '...']     text header (one {{1}} max)
     *   ['type' => 'image', 'handle' => '...']   image header (upload handle)
     *   ['type' => 'video', 'handle' => '...']   video header (upload handle)
     * Meta allows exactly ONE header component per template.
     */
    public function createTemplate(string $name, string $category, string $language, string $body, ?array $header = null): array
    {
        $wabaId = static::resolve('business_account_id');
        if (! $wabaId) {
            throw new RuntimeException('معرّف حساب واتساب للأعمال (Business Account ID) غير مضبوط. أدخله من صفحة الإعدادات أو في .env.');
        }

        $components = [];
        if ($header !== null) {
            $components[] = $this->headerComponent($header);
        }

        preg_match_all('/\{\{(\d+)\}\}/', $body, $matches);
        $count = count(array_unique($matches[1]));
        $example = $count > 0
            ? ['body_text' => [array_map(fn ($i) => 'مثال '.$i, range(1, $count))]]
            : null;

        $component = ['type' => 'BODY', 'text' => $body];
        if ($example !== null) {
            $component['example'] = $example;
        }
        $components[] = $component;

        $response = $this->request()->post($this->graphBase().'/'.$wabaId.'/message_templates', [
            'name' => $name,
            'category' => strtoupper($category),
            'language' => $language,
            'components' => $components,
        ]);
        $this->throwIfFailed($response);

        return $response->json() ?? [];
    }

    /** Build the HEADER component for template creation. */
    private function headerComponent(array $header): array
    {
        $type = $header['type'] ?? 'text';
        if ($type === 'image' || $type === 'video') {
            return [
                'type' => 'HEADER',
                'format' => strtoupper($type),
                'example' => ['header_handle' => [(string) ($header['handle'] ?? '')]],
            ];
        }

        $text = (string) ($header['text'] ?? '');
        $component = ['type' => 'HEADER', 'format' => 'TEXT', 'text' => $text];
        if (str_contains($text, '{{1}}')) {
            $component['example'] = ['header_text' => ['مثال']];
        }

        return $component;
    }

    /** List the templates registered in Meta for this business account. */
    public function getTemplates(): array
    {
        $wabaId = static::resolve('business_account_id');
        if (! $wabaId) {
            throw new RuntimeException('معرّف حساب واتساب للأعمال (Business Account ID) غير مضبوط. أدخله من صفحة الإعدادات أو في .env.');
        }

        $response = $this->request()->get(
            $this->graphBase().'/'.$wabaId.'/message_templates?fields=name,category,language,status,rejected_reason'
        );
        $this->throwIfFailed($response);

        return $response->json('data') ?? [];
    }

    /** Find one Meta template by its name, or null when it is not in Meta. */
    public function getTemplateStatus(string $metaTemplateName): ?array
    {
        foreach ($this->getTemplates() as $template) {
            if (($template['name'] ?? null) === $metaTemplateName) {
                return $template;
            }
        }

        return null;
    }

    /** @param array<string, mixed> $payload @return array<string, mixed> */
    private function send(array $payload): array
    {
        $response = $this->request()->post($this->baseUrl().'/messages', $payload);
        $this->throwIfFailed($response);

        return $response->json() ?? [];
    }

    private function request(): PendingRequest
    {
        $token = static::resolve('access_token');
        if (! $token) {
            throw new RuntimeException('WhatsApp access token is not configured. Set it in Settings or .env.');
        }

        return Http::withToken($token)
            ->acceptJson()
            ->connectTimeout(5)
            ->timeout(20);
    }

    private function graphBase(): string
    {
        return 'https://graph.facebook.com/'.config('whatsapp.graph_version', 'v21.0');
    }

    private function baseUrl(): string
    {
        $phoneNumberId = static::resolve('phone_number_id');
        if (! $phoneNumberId) {
            throw new RuntimeException('WhatsApp phone number ID is not configured. Set it in Settings or .env.');
        }

        return $this->graphBase().'/'.$phoneNumberId;
    }

    private function throwIfFailed(Response $response): void
    {
        if ($response->successful()) {
            return;
        }

        $message = $response->json('error.message') ?? 'WhatsApp API request failed';
        // The exception code carries Meta's own error code (e.g. 131047
        // for a closed 24h window) so callers can react to specific
        // failures; it falls back to the HTTP status when Meta sent none.
        $code = (int) ($response->json('error.code') ?? $response->status());
        if ($response->serverError() || in_array($response->status(), [408, 429], true)) {
            throw new WhatsAppConnectionException($message, $code);
        }

        throw new RuntimeException($message, $code);
    }
}
