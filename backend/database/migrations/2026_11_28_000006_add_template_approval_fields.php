<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Template approval flow: a template is only usable for sending once
     * Meta approves it. Local statuses: draft → pending → approved/rejected.
     * Existing 'active' rows were never actually approved in Meta, so they
     * become 'draft' and must be submitted (or re-submitted) for approval.
     */
    public function up(): void
    {
        Schema::table('message_templates', function (Blueprint $table) {
            $table->string('meta_template_id')->nullable()->after('meta_template_name');
            $table->text('rejection_reason')->nullable()->after('status');
        });

        DB::table('message_templates')->where('status', 'active')->update(['status' => 'draft']);
    }

    public function down(): void
    {
        Schema::table('message_templates', function (Blueprint $table) {
            $table->dropColumn(['meta_template_id', 'rejection_reason']);
        });
    }
};
