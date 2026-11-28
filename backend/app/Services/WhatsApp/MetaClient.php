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

    /** Send an approved utility template. $params are ordered body values ({{1}}, {{2}}, ...). */
    public function sendTemplate(string $phone, string $templateName, array $params = [], string $language = 'ar'): array
    {
        $components = [];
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
            'to' => ltrim($phone, '+'),
            'type' => 'template',
            'template' => $template,
        ]);
    }

    /** Free-form text — only valid as a reply inside the 24h customer-service window. */
    public function sendText(string $phone, string $body): array
    {
        return $this->send([
            'messaging_product' => 'whatsapp',
            'to' => ltrim($phone, '+'),
            'type' => 'text',
            'text' => ['body' => $body, 'preview_url' => false],
        ]);
    }

    /** Send a voice note: upload the audio file to Meta, then send it as an audio message. */
    public function sendAudio(string $phone, string $filePath): array
    {
        $mediaId = $this->uploadMedia($filePath);

        return $this->send([
            'messaging_product' => 'whatsapp',
            'to' => ltrim($phone, '+'),
            'type' => 'audio',
            'audio' => ['id' => $mediaId],
        ]);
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
     * Submit a template to Meta for approval. Returns Meta's response
     * (includes the template `id`). Requires the
     * `whatsapp_business_management` permission on the access token.
     */
    public function createTemplate(string $name, string $category, string $language, string $body): array
    {
        $wabaId = static::resolve('business_account_id');
        if (! $wabaId) {
            throw new RuntimeException('معرّف حساب واتساب للأعمال (Business Account ID) غير مضبوط. أدخله من صفحة الإعدادات أو في .env.');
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

        $response = $this->request()->post($this->graphBase().'/'.$wabaId.'/message_templates', [
            'name' => $name,
            'category' => strtoupper($category),
            'language' => $language,
            'components' => [$component],
        ]);
        $this->throwIfFailed($response);

        return $response->json() ?? [];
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
        if ($response->serverError() || in_array($response->status(), [408, 429], true)) {
            throw new WhatsAppConnectionException($message, $response->status());
        }

        throw new RuntimeException($message, $response->status());
    }
}
