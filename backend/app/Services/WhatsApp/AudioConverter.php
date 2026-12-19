<?php

namespace App\Services\WhatsApp;

use Illuminate\Support\Facades\Process;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

/**
 * Converts a browser/app voice recording (WebM) into a format Meta
 * accepts. Shared by the chat reply path and by forwarding a voice note
 * out of "my chat" (محادثتي), where recordings are stored unconverted.
 */
class AudioConverter
{
    /**
     * Convert the stored audio file at $storagePath (local disk) when it
     * is WebM; other formats pass through untouched.
     *
     * The conversion is TWO steps (WebM -> WAV -> OGG/MP3), not one. The
     * MediaRecorder's WebM carries a negative start time (a real app
     * recording measured -0.0735s), which a single ffmpeg pass copies
     * into the OGG — and Meta's media scrutiny rejects such a file with
     * 131053 ("Media file scrutiny failed"). A single-pass
     * '-avoid_negative_ts make_zero' did NOT fix a real app recording (it
     * only fixed clean test files). Decoding to raw WAV first throws away
     * ALL timestamp information, so the Opus/MP3 encode starts cleanly at
     * zero and Meta accepts it.
     *
     * Exception: to a BSUID-only customer (username, no phone number)
     * Meta's media scrutiny rejects OGG/Opus with error 131053, while MP3
     * delivers fine. So BSUID recipients get MP3, phone-number recipients
     * get OGG/Opus (the native WhatsApp voice-note format) with explicit,
     * safe Opus settings — a plain libopus pass-through of the browser's
     * MediaRecorder stream produces a file Meta accepts on upload but
     * then fails to deliver (status "failed").
     *
     * Returns ['path' => storage path, 'full_path' => absolute path,
     * 'converted' => bool]. When converted, the ORIGINAL file is left in
     * place (the caller decides whether to delete it — the reply path
     * does, the my-chat forward path must not, the note stays saved).
     */
    public function convertForMeta(string $storagePath, bool $recipientHasPhone): array
    {
        $fullPath = Storage::disk('local')->path($storagePath);
        $mimeType = is_file($fullPath) ? (mime_content_type($fullPath) ?: '') : '';
        if (! in_array($mimeType, ['video/webm', 'audio/webm'], true)) {
            return ['path' => $storagePath, 'full_path' => $fullPath, 'converted' => false];
        }

        $wavPath = $fullPath.'.wav';
        $decode = Process::run(['ffmpeg', '-y', '-v', 'error', '-i', $fullPath, $wavPath]);
        if (! $decode->successful() || ! is_file($wavPath)) {
            throw new RuntimeException('تعذّر تحويل التسجيل الصوتي. حاول مرة أخرى.');
        }

        if ($recipientHasPhone) {
            $convertedPath = $fullPath.'.ogg';
            $convertedStoragePath = $storagePath.'.ogg';
            $ffmpegArgs = ['ffmpeg', '-y', '-v', 'error', '-i', $wavPath, '-c:a', 'libopus', '-b:a', '32k', '-ar', '48000', '-ac', '1', '-application', 'voip', $convertedPath];
        } else {
            $convertedPath = $fullPath.'.mp3';
            $convertedStoragePath = $storagePath.'.mp3';
            $ffmpegArgs = ['ffmpeg', '-y', '-v', 'error', '-i', $wavPath, '-c:a', 'libmp3lame', '-b:a', '64k', '-ar', '44100', '-ac', '1', $convertedPath];
        }
        $result = Process::run($ffmpegArgs);
        @unlink($wavPath);
        if (! $result->successful() || ! is_file($convertedPath)) {
            throw new RuntimeException('تعذّر تحويل التسجيل الصوتي. حاول مرة أخرى.');
        }

        return ['path' => $convertedStoragePath, 'full_path' => $convertedPath, 'converted' => true];
    }
}
