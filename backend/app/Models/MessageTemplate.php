<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class MessageTemplate extends Model
{
    protected $fillable = [
        'name', 'meta_template_name', 'meta_template_id', 'language', 'category', 'body',
        'status', 'rejection_reason',
    ];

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

    public function sendBatches(): HasMany
    {
        return $this->hasMany(SendBatch::class, 'template_id');
    }
}
