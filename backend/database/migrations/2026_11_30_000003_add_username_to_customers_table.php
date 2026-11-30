<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('customers', function (Blueprint $table) {
            // The human-readable WhatsApp username (e.g. "mahmoud_rabie.25",
            // shown as @mahmoud_rabie.25). Fetched from WhatsApp itself in
            // the webhook (contacts[].profile.username) — it is NOT the
            // BSUID number. The BSUID (bsuid column) is Meta's technical
            // identifier used for sending; the username is for display.
            $table->string('username')->nullable()->unique()->after('bsuid');
        });
    }

    public function down(): void
    {
        Schema::table('customers', function (Blueprint $table) {
            $table->dropUnique(['username']);
            $table->dropColumn('username');
        });
    }
};
