<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('send_batches', function (Blueprint $table) {
            $table->id();
            $table->foreignId('template_id')->constrained('message_templates');
            $table->json('variables')->nullable();
            $table->string('target', 20)->default('selected'); // all | selected
            $table->json('customer_ids')->nullable();
            $table->string('status', 20)->default('sending'); // sending | completed | failed
            $table->unsignedInteger('total')->default(0);
            $table->unsignedInteger('sent')->default(0);
            $table->unsignedInteger('failed')->default(0);
            $table->decimal('cost_sar', 10, 2)->default(0);
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('send_batches');
    }
};
