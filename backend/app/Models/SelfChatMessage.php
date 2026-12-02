<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class SelfChatMessage extends Model
{
    protected $fillable = [
        'user_id',
        'type',
        'body',
        'caption',
        'media_path',
        'media_type',
    ];
}
