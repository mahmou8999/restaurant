<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class SendBatch extends Model
{
    protected $fillable = [
        'template_id', 'variables', 'target', 'customer_ids',
        'status', 'total', 'sent', 'failed', 'cost_sar', 'created_by',
    ];

    protected function casts(): array
    {
        return [
            'variables' => 'array',
            'customer_ids' => 'array',
            'cost_sar' => 'decimal:2',
        ];
    }

    public function template(): BelongsTo
    {
        return $this->belongsTo(MessageTemplate::class, 'template_id');
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function messages(): HasMany
    {
        return $this->hasMany(WhatsappMessage::class, 'send_batch_id');
    }

    public function isFinished(): bool
    {
        return in_array($this->status, ['completed', 'failed'], true);
    }

    /** Meta rate (SAR, before VAT) for this batch's template category. */
    public function rateSar(): float
    {
        $category = strtolower((string) ($this->template?->category ?? 'utility'));

        return (float) config("whatsapp.{$category}_rate", config('whatsapp.utility_rate', 0.0401));
    }

    /**
     * Real outcome counts from the messages themselves. The stored
     * sent/failed counters only record Meta accepting/rejecting the
     * API call — a message Meta accepted can still fail delivery
     * (131049 etc.), so they must never be shown as success/failure.
     */
    public function stats(): array
    {
        $counts = $this->messages()
            ->selectRaw('status, COUNT(*) as c')
            ->groupBy('status')
            ->pluck('c', 'status');
        $delivered = (int) ($counts['delivered'] ?? 0);
        $read = (int) ($counts['read'] ?? 0);
        $failed = (int) ($counts['failed'] ?? 0);
        $pending = (int) ($counts['sent'] ?? 0);
        $reached = $delivered + $read;
        $vat = (float) config('whatsapp.vat_rate', 0.15);

        return [
            'delivered_count' => $delivered,
            'read_count' => $read,
            'reached_count' => $reached,
            'failed_count' => $failed,
            'pending_count' => $pending,
            'rate_sar' => $this->rateSar(),
            // Meta charges delivered templates only; failed/pending free.
            'cost_actual_sar' => round($reached * $this->rateSar() * (1 + $vat), 2),
        ];
    }

    public function progress(): int
    {
        if ($this->total <= 0) {
            return 100;
        }
        $processed = $this->messages()->count();

        return (int) round(min($processed, $this->total) / $this->total * 100);
    }

    public function toArray(): array
    {
        return array_merge(parent::toArray(), $this->stats());
    }
}
