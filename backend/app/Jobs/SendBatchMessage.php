<?php

namespace App\Jobs;

use App\Models\Customer;
use App\Models\MessageTemplate;
use App\Models\SendBatch;
use App\Models\WhatsappMessage;
use App\Services\WhatsApp\MetaClient;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use RuntimeException;
use Throwable;

/** One queued job per recipient. Sends an approved template via Meta. */
class SendBatchMessage implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    /**
     * Sentinel value: the Send page sends this for the name variable when
     * the user picks "each customer's own name". Resolved per recipient
     * in handle() — never sent to Meta as-is.
     */
    public const AUTO_CUSTOMER_NAME = '__AUTO_CUSTOMER_NAME__';

    public function __construct(
        public SendBatch $batch,
        public Customer $customer,
        public array $variables = [],
    ) {}

    public function handle(MetaClient $client): void
    {
        $template = $this->batch->template;
        if (! $template) {
            $this->failBatch('Template not found.');

            return;
        }

        // Map variables to the template placeholders {{1}}, {{2}}, ... in order.
        // A variable set to AUTO_CUSTOMER_NAME resolves to each recipient's
        // own stored name (registered name, else @username, else phone).
        $params = [];
        foreach ($template->variables() as $index) {
            $value = $this->variables[$index] ?? $this->variables['var'.$index] ?? '';
            if ($value === self::AUTO_CUSTOMER_NAME) {
                $value = $this->customer->templateName();
            }
            $params[] = $value;
        }

        try {
            $headerParam = $this->headerParam($client, $template);

            $response = $client->sendTemplate(
                $this->customer->recipientId(),
                $template->meta_template_name,
                $params,
                $template->language,
                $headerParam
            );

            $messageId = data_get($response, 'messages.0.id');

            WhatsappMessage::create([
                'customer_id' => $this->customer->id,
                'send_batch_id' => $this->batch->id,
                'direction' => 'out',
                'type' => 'template',
                // Media header: keep the file on the message so the chat
                // shows the same image/video the customer received.
                'media_type' => $template->hasMediaHeader() ? $template->header_type : null,
                'media_path' => $template->hasMediaHeader() ? $template->header_media_path : null,
                'body' => $this->renderBody($template->body, $params),
                'meta_message_id' => $messageId,
                'status' => 'sent',
                'meta_payload' => $this->messagePayload($response, $template),
            ]);

            $this->batch->increment('sent');
        } catch (Throwable $e) {
            Log::warning('SendBatchMessage failed', [
                'batch' => $this->batch->id,
                'customer' => $this->customer->id,
                'error' => $e->getMessage(),
            ]);

            WhatsappMessage::create([
                'customer_id' => $this->customer->id,
                'send_batch_id' => $this->batch->id,
                'direction' => 'out',
                'type' => 'template',
                'media_type' => $template->hasMediaHeader() ? $template->header_type : null,
                'media_path' => $template->hasMediaHeader() ? $template->header_media_path : null,
                'body' => $this->renderBody($template->body, $params),
                'status' => 'failed',
                'meta_payload' => $this->messagePayload(['error' => $e->getMessage()], $template),
            ]);

            $this->batch->increment('failed');
        }

        $this->finishBatchIfDone();
    }

    /**
     * The header parameter for this send, or null when the template has
     * no header. Text header: the {{1}} value from the batch variables
     * (auto-name sentinel resolved per recipient). Media header: the
     * stored file uploaded to Meta — the media id is cached on the
     * template (Meta keeps uploaded media ~30 days) so a big batch does
     * not re-upload the same file for every recipient.
     */
    private function headerParam(MetaClient $client, MessageTemplate $template): ?array
    {
        if (! $template->hasHeader()) {
            return null;
        }

        if ($template->header_type === 'text') {
            if (! $template->headerHasVariable()) {
                // Fixed text header: Meta needs no parameter for it.
                return null;
            }
            $value = $this->variables['header'] ?? '';
            if ($value === self::AUTO_CUSTOMER_NAME) {
                $value = $this->customer->templateName();
            }

            return ['type' => 'text', 'text' => (string) $value];
        }

        $mediaId = $template->header_media_id;
        $fresh = $mediaId
            && $template->header_media_id_at
            && $template->header_media_id_at->gt(now()->subDays(25));
        if (! $fresh) {
            $fullPath = $template->header_media_path
                ? Storage::disk('local')->path($template->header_media_path)
                : null;
            if (! $fullPath || ! is_file($fullPath)) {
                throw new RuntimeException('ملف هيدر القالب غير موجود على السيرفر.');
            }
            $mediaId = $client->uploadMedia($fullPath);
            $template->update([
                'header_media_id' => $mediaId,
                'header_media_id_at' => now(),
            ]);
        }

        return ['type' => $template->header_type, 'media_id' => $mediaId];
    }

    /**
     * Stored payload for the chat bubble: Meta's response plus the
     * rendered header text (text headers only), so the chat shows the
     * header line above the body like the customer's phone does.
     */
    private function messagePayload(array $payload, MessageTemplate $template): array
    {
        if ($template->header_type === 'text' && $template->header_text) {
            $value = $this->variables['header'] ?? '';
            if ($value === self::AUTO_CUSTOMER_NAME) {
                $value = $this->customer->templateName();
            }
            $payload['header_text'] = str_replace('{{1}}', (string) $value, $template->header_text);
        }

        return $payload;
    }

    private function failBatch(string $reason): void
    {
        $this->batch->increment('failed');
        $this->finishBatchIfDone();
        Log::warning('SendBatchMessage skipped: '.$reason, ['batch' => $this->batch->id]);
    }

    private function finishBatchIfDone(): void
    {
        $this->batch->refresh();
        if (($this->batch->sent + $this->batch->failed) >= $this->batch->total && $this->batch->total > 0) {
            $this->batch->update(['status' => $this->batch->failed >= $this->batch->total ? 'failed' : 'completed']);
        }
    }

    private function renderBody(string $body, array $params): string
    {
        foreach ($params as $i => $value) {
            $body = str_replace('{{'.($i + 1).'}}', (string) $value, $body);
        }

        return $body;
    }
}
