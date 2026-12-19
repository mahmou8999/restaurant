<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Template headers: a template may carry one header above its body —
     * text (optionally with one {{1}} variable), an image, or a video.
     * For media headers we keep the uploaded file locally (so the system
     * can preview it and re-upload it when sending) plus Meta's resumable
     * upload handle from submission time. header_media_id caches the
     * WhatsApp media id used at send time (valid ~30 days on Meta).
     */
    public function up(): void
    {
        Schema::table('message_templates', function (Blueprint $table) {
            $table->string('header_type', 20)->nullable()->after('body');
            $table->string('header_text')->nullable()->after('header_type');
            $table->string('header_media_path')->nullable()->after('header_text');
            $table->string('header_media_handle')->nullable()->after('header_media_path');
            $table->string('header_media_id')->nullable()->after('header_media_handle');
            $table->timestamp('header_media_id_at')->nullable()->after('header_media_id');
        });
    }

    public function down(): void
    {
        Schema::table('message_templates', function (Blueprint $table) {
            $table->dropColumn([
                'header_type',
                'header_text',
                'header_media_path',
                'header_media_handle',
                'header_media_id',
                'header_media_id_at',
            ]);
        });
    }
};
