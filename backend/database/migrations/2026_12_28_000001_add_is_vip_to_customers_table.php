<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('customers', function (Blueprint $table) {
            // VIP (العملاء المميزين) list flag, managed by the shop from
            // the Customers page. Independent of marketing consent:
            // a VIP who opted out / was excluded still never receives
            // bulk sends (receivable scope decides that).
            $table->boolean('is_vip')->default(false)->index()->after('blocked');
        });
    }

    public function down(): void
    {
        Schema::table('customers', function (Blueprint $table) {
            $table->dropColumn('is_vip');
        });
    }
};
