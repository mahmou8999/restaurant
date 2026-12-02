<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * The owner's private "my chat" — messages to himself, stored only in
     * this system and never sent through WhatsApp (so they are always
     * free and always available, with no 24h window).
     */
    public function up(): void
    {
        Schema::create('self_chat_messages', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('type', 20); // text, image, video, document, audio
            $table->text('body')->nullable();
            $table->string('caption', 1000)->nullable();
            $table->string('media_path')->nullable();
            $table->string('media_type', 20)->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('self_chat_messages');
    }
};
