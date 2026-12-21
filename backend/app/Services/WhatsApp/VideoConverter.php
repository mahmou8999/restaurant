<?php

namespace App\Services\WhatsApp;

use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

/**
 * Converts a browser/app camera recording (WebM) into MP4, the video
 * format Meta accepts on the WhatsApp Cloud API. Other formats pass
 * through untouched. The original WebM is left in place; the caller
 * decides whether to delete it after a successful conversion.
 */
class VideoConverter
{
    /**
     * @return array{path: string, full_path: string, converted: bool}
     */
    public function convertWebmToMp4(string $storagePath): array
    {
        $fullPath = Storage::disk('local')->path($storagePath);
        $mimeType = is_file($fullPath) ? (mime_content_type($fullPath) ?: '') : '';
        $isWebm = in_array($mimeType, ['video/webm', 'audio/webm'], true)
            || strtolower(pathinfo($fullPath, PATHINFO_EXTENSION)) === 'webm';

        if (! $isWebm) {
            return ['path' => $storagePath, 'full_path' => $fullPath, 'converted' => false];
        }

        $convertedStoragePath = preg_replace('/\.webm$/i', '.mp4', $storagePath);
        if ($convertedStoragePath === $storagePath) {
            $convertedStoragePath = $storagePath.'.mp4';
        }
        $convertedPath = Storage::disk('local')->path($convertedStoragePath);

        $result = Process::timeout(300)->run([
            'ffmpeg', '-y', '-v', 'error',
            '-i', $fullPath,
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
}
