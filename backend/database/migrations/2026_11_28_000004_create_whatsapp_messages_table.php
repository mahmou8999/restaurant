<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('whatsapp_messages', function (Blueprint $table) {
            $table->id();
            $table->foreignId('customer_id')->constrained('customers')->cascadeOnDelete();
            $table->foreignId('send_batch_id')->nullable()->constrained('send_batches')->nullOnDelete();
            $table->string('direction', 10); // in | out
            $table->string('type', 20)->default('text'); // text | template | audio | image | video | document
            $table->text('body')->nullable();
            $table->string('media_type', 20)->nullable();
            $table->string('media_id')->nullable();
            $table->string('media_path')->nullable();
            $table->string('meta_message_id')->nullable()->unique();
            $table->string('status', 20)->default('sent'); // sent | delivered | read | failed
            $table->json('meta_payload')->nullable();
            $table->timestamps();
            $table->index(['customer_id', 'created_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('whatsapp_messages');
    }
};
