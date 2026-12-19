<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class MessageTemplate extends Model
{
    protected $fillable = [
        'name', 'meta_template_name', 'meta_template_id', 'language', 'category', 'body',
        'header_type', 'header_text', 'header_media_path', 'header_media_handle',
        'header_media_id', 'header_media_id_at',
        'status', 'rejection_reason',
    ];

    protected function casts(): array
    {
        return [
            'header_media_id_at' => 'datetime',
        ];
    }

    /** Only Meta-approved templates may be sent. */
    public function isApproved(): bool
    {
        return $this->status === 'approved';
    }

    /** Extract {{1}}, {{2}} ... placeholders from the body, in order. */
    public function variables(): array
    {
        preg_match_all('/\{\{(\d+)\}\}/', $this->body, $matches);

        return array_values(array_unique($matches[1]));
    }

    public function variableCount(): int
    {
        return count($this->variables());
    }

    /** Header kind: null (none), 'text', 'image', or 'video'. */
    public function hasHeader(): bool
    {
        return in_array($this->header_type, ['text', 'image', 'video'], true);
    }

    public function hasMediaHeader(): bool
    {
        return in_array($this->header_type, ['image', 'video'], true);
    }

    /** A text header may carry one {{1}} variable. */
    public function headerHasVariable(): bool
    {
        return $this->header_type === 'text'
            && $this->header_text !== null
            && str_contains($this->header_text, '{{1}}');
    }

    public function sendBatches(): HasMany
    {
        return $this->hasMany(SendBatch::class, 'template_id');
    }
}
