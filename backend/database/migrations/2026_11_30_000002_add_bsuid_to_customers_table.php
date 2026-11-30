<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('customers', function (Blueprint $table) {
            // Business-scoped user ID (BSUID): Meta sends this instead of the
            // phone number for users who message with a username and hide
            // their number. It is the stable identity for such customers.
            $table->string('bsuid')->nullable()->unique()->after('phone');
            // A BSUID-only customer has no phone number at all.
            $table->string('phone')->nullable()->change();
        });
    }

    public function down(): void
    {
        Schema::table('customers', function (Blueprint $table) {
            $table->dropUnique(['bsuid']);
            $table->dropColumn('bsuid');
            $table->string('phone')->nullable(false)->change();
        });
    }
};
