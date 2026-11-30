<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Customer extends Model
{
    protected $fillable = [
        'name', 'phone', 'city', 'notes', 'blocked', 'bsuid', 'username',
        'marketing_consent_at', 'consent_revoked_at', 'last_read_at',
    ];

    protected function casts(): array
    {
        return [
            'blocked' => 'boolean',
            'last_read_at' => 'datetime',
            'marketing_consent_at' => 'datetime',
            'consent_revoked_at' => 'datetime',
        ];
    }

    /**
     * The address Meta accepts for sending to this customer: the phone
     * number when known, otherwise the business-scoped user ID (BSUID)
     * for users who message with a username and hide their number.
     */
    public function recipientId(): string
    {
        if ($this->phone) {
            return ltrim($this->phone, '+');
        }

        return (string) $this->bsuid;
    }

    /** Display name for the conversation list when there is no phone. */
    public function displayName(): string
    {
        if ($this->name && $this->name !== 'عميل '.$this->phone) {
            return $this->name;
        }
        if ($this->phone) {
            return $this->name ?: $this->phone;
        }

        return 'مستخدم واتساب';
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
