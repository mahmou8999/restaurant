<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class WhatsappMessage extends Model
{
    protected $fillable = [
        'customer_id', 'send_batch_id', 'direction', 'type', 'body',
        'media_type', 'media_id', 'media_path', 'meta_message_id',
        'status', 'meta_payload',
    ];

    protected function casts(): array
    {
        return [
            'meta_payload' => 'array',
        ];
    }

    public function customer(): BelongsTo
    {
        return $this->belongsTo(Customer::class);
    }

    public function sendBatch(): BelongsTo
    {
        return $this->belongsTo(SendBatch::class, 'send_batch_id');
    }

    public function isInbound(): bool
    {
        return $this->direction === 'in';
    }

    public function isAudio(): bool
    {
        return $this->type === 'audio' || $this->media_type === 'audio';
    }
}
