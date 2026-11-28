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

    public function progress(): int
    {
        if ($this->total <= 0) {
            return 100;
        }

        return (int) round((($this->sent + $this->failed) / $this->total) * 100);
    }
}
