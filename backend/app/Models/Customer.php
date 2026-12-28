<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Customer extends Model
{
    protected $fillable = [
        'name', 'phone', 'city', 'notes', 'blocked', 'bsuid', 'username',
        'marketing_consent_at', 'consent_revoked_at', 'last_read_at', 'is_vip',
    ];

    protected function casts(): array
    {
        return [
            'blocked' => 'boolean',
            'is_vip' => 'boolean',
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

    /**
     * Name to use inside a template greeting ({{1}}): the name the user
     * registered, else the WhatsApp @username (without @), else the phone.
     * Auto-generated placeholder names do NOT count as a registered name.
     */
    public function templateName(): string
    {
        $name = (string) ($this->name ?? '');
        $isAuto = $name === ''
            || $name === 'مستخدم واتساب'
            || str_starts_with($name, 'عميل ')
            || ($this->username && $name === '@'.$this->username);
        if (! $isAuto) {
            return $name;
        }
        if ($this->username) {
            return $this->username;
        }
        if ($this->phone) {
            return $this->phone;
        }

        return 'عميلنا';
    }

    /**
     * Customers who may receive template/bulk sends: they consented
     * (marketing_consent_at set — imported, manually added, approved,
     * or messaged the restaurant first) and never opted out.
     * Phone-contacts sync creates customers WITHOUT consent, so a
     * family member or supplier saved on the phone is never swept
     * into a bulk send.
     */
    public function scopeReceivable($query)
    {
        return $query->whereNull('consent_revoked_at')
            ->whereNotNull('marketing_consent_at');
    }

    /** VIP customers (العملاء المميزين), regardless of consent. */
    public function scopeVip($query)
    {
        return $query->where('is_vip', true);
    }

    public function hasConsented(): bool
    {
        return $this->consent_revoked_at === null
            && $this->marketing_consent_at !== null;
    }

    public function messages(): HasMany
    {
        return $this->hasMany(WhatsappMessage::class);
    }
}
