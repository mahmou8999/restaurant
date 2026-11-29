<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Customer extends Model
{
    protected $fillable = [
        'name', 'phone', 'city', 'notes', 'blocked',
        'marketing_consent_at', 'consent_revoked_at',
    ];

    protected function casts(): array
    {
        return [
            'blocked' => 'boolean',
            'marketing_consent_at' => 'datetime',
            'consent_revoked_at' => 'datetime',
        ];
    }

    /** Customers who may still receive utility sends. */
    public function scopeReceivable($query)
    {
        return $query->whereNull('consent_revoked_at');
    }

    public function hasConsented(): bool
    {
        return $this->consent_revoked_at === null;
    }

    public function messages(): HasMany
    {
        return $this->hasMany(WhatsappMessage::class);
    }
}
