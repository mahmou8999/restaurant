<?php

namespace App\Services\WhatsApp;

use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

/**
 * Normalizes an uploaded video into the exact shape Meta accepts on the
 * WhatsApp Cloud API: MP4 container, H.264 video, AAC audio.
 *
 * Camera recordings are not reliably in that shape: browsers produce
 * WebM (VP9/Opus), and some Android WebViews produce MP4 with H.264
 * video but Opus audio, which Meta rejects at delivery time with error
 * 131053 ("audioCodec=opus. Please choose a different file"). So probe
 * the actual codecs and transcode anything that is not already
 * H.264 + AAC (or silent). A gallery video shot by the phone camera is
 * already H.264 + AAC and passes through untouched.
 *
 * The original file is left in place; the caller decides whether to
 * delete it after a successful conversion.
 */
class VideoConverter
{
    /**
     * @return array{path: string, full_path: string, converted: bool}
     */
    public function normalizeForMeta(string $storagePath): array
    {
        $fullPath = Storage::disk('local')->path($storagePath);

        if ($this->isMetaReady($fullPath)) {
            return ['path' => $storagePath, 'full_path' => $fullPath, 'converted' => false];
        }

        $convertedStoragePath = preg_replace('/\.[^.]+$/', '', $storagePath).'_wa.mp4';
        $convertedPath = Storage::disk('local')->path($convertedStoragePath);

        $result = Process::timeout(300)->run([
            'ffmpeg', '-y', '-v', 'error',
            '-i', $fullPath,
            '-map', '0:v:0', '-map', '0:a?',
            // H.264 with yuv420p needs even dimensions.
            '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
            '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', '128k',
            '-movflags', '+faststart',
            $convertedPath,
        ]);

        if (! $result->successful() || ! is_file($convertedPath)) {
            @unlink($convertedPath);
            throw new RuntimeException('تعذّر تحويل الفيديو إلى صيغة يقبلها واتساب. جرّب تصوير فيديو أقصر أو إرساله من المعرض.');
        }

        return ['path' => $convertedStoragePath, 'full_path' => $convertedPath, 'converted' => true];
    }

    /** True only for MP4 + H.264 video + AAC (or no) audio. */
    private function isMetaReady(string $fullPath): bool
    {
        if (! is_file($fullPath) || mime_content_type($fullPath) !== 'video/mp4') {
            return false;
        }

        $probe = Process::timeout(30)->run([
            'ffprobe', '-v', 'error',
            '-show_entries', 'stream=codec_type,codec_name',
            '-of', 'json',
            $fullPath,
        ]);

        if (! $probe->successful()) {
            return false;
        }

        $streams = json_decode($probe->output(), true)['streams'] ?? [];
        $videoOk = false;
        foreach ($streams as $stream) {
            if (($stream['codec_type'] ?? '') === 'video') {
                $videoOk = ($stream['codec_name'] ?? '') === 'h264';
            }
            if (($stream['codec_type'] ?? '') === 'audio'
                && ($stream['codec_name'] ?? '') !== 'aac') {
                return false;
            }
        }

        return $videoOk;
    }
}
