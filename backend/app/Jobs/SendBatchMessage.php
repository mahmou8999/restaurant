<?php

namespace App\Jobs;

use App\Models\Customer;
use App\Models\SendBatch;
use App\Models\WhatsappMessage;
use App\Services\WhatsApp\MetaClient;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Throwable;

/** One queued job per recipient. Sends an approved utility template via Meta. */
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
            $response = $client->sendTemplate(
                $this->customer->recipientId(),
                $template->meta_template_name,
                $params,
                $template->language
            );

            $messageId = data_get($response, 'messages.0.id');

            WhatsappMessage::create([
                'customer_id' => $this->customer->id,
                'send_batch_id' => $this->batch->id,
                'direction' => 'out',
                'type' => 'template',
                'body' => $this->renderBody($template->body, $params),
                'meta_message_id' => $messageId,
                'status' => 'sent',
                'meta_payload' => $response,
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
                'body' => $this->renderBody($template->body, $params),
                'status' => 'failed',
                'meta_payload' => ['error' => $e->getMessage()],
            ]);

            $this->batch->increment('failed');
        }

        $this->finishBatchIfDone();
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
