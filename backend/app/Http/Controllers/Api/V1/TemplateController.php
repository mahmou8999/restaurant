<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\MessageTemplate;
use App\Services\WhatsApp\MetaClient;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

class TemplateController extends Controller
{
    public function index()
    {
        // Templates deleted on Meta (status 'deleted') stay in the table
        // only because old send batches reference them — they are gone
        // for every practical purpose and never shown.
        return response()->json(
            MessageTemplate::withCount('sendBatches')
                ->where('status', '!=', 'deleted')
                ->orderBy('name')->get()
                ->map(fn ($template) => $this->present($template))
        );
    }

    public function show(MessageTemplate $template)
    {
        return response()->json($this->present($template));
    }

    /** Stream a template's stored header image/video for UI preview. */
    public function headerMedia(MessageTemplate $template)
    {
        if (! $template->header_media_path
            || ! Storage::disk('local')->exists($template->header_media_path)) {
            abort(404);
        }

        return Storage::disk('local')->response($template->header_media_path);
    }

    /**
     * Create a template and submit it to Meta for approval.
     * The local record is created with status `pending` (waiting for Meta).
     * It is NOT usable for sending until Meta approves it. When Meta
     * rejects the submission, nothing is saved and the error is returned.
     *
     * Optional header (exactly one, Meta's rule): header_type is 'text'
     * (header_text, one {{1}} variable max), 'image' or 'video'
     * (header_file upload). Media is stored locally and uploaded to Meta
     * for a header handle before the template is submitted.
     */
    public function store(Request $request)
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:255', 'unique:message_templates,name'],
            'meta_template_name' => [
                'required', 'string', 'max:255', 'unique:message_templates,meta_template_name',
                'regex:/^[a-z0-9_]+$/',
            ],
            'language' => ['nullable', 'string', 'max:5'],
            'category' => ['nullable', 'string', 'in:utility,marketing'],
            'body' => ['required', 'string'],
            'header_type' => ['nullable', 'string', 'in:text,image,video'],
            'header_text' => ['nullable', 'required_if:header_type,text', 'string', 'max:60'],
            'header_file' => ['nullable', 'required_if:header_type,image,video', 'file', 'max:16384'],
        ], [
            'meta_template_name.regex' => 'اسم قالب Meta يجب أن يحتوي أحرفاً إنجليزية صغيرة وأرقاماً وشرطة سفلية فقط.',
            'header_text.required_if' => 'اكتب نص الهيدر.',
            'header_file.required_if' => 'اختر ملف الصورة أو الفيديو للهيدر.',
        ]);
        $data['language'] = $data['language'] ?? 'ar';
        // Category comes from the request; marketing templates (price list,
        // offers) are submitted as marketing — Meta re-classifies them
        // anyway, and submitting the honest category avoids a mismatch.
        $data['category'] = $data['category'] ?? 'utility';

        $headerError = $this->validateHeader($request, $data);
        if ($headerError !== null) {
            return $headerError;
        }

        // Store the header media locally first so it can be previewed and
        // re-uploaded at send time; removed again if Meta refuses.
        $storedPath = null;
        if (in_array($data['header_type'] ?? null, ['image', 'video'], true)) {
            $storedPath = $request->file('header_file')->store('template-headers', 'local');
            $data['header_media_path'] = $storedPath;
        }
        unset($data['header_file']);
        if (($data['header_type'] ?? null) !== 'text') {
            $data['header_text'] = null;
        }

        $result = $this->submitToMeta($data);
        if ($result instanceof \Illuminate\Http\JsonResponse) {
            if ($storedPath) {
                Storage::disk('local')->delete($storedPath);
            }

            return $result;
        }

        $template = MessageTemplate::create(array_merge($data, [
            'status' => 'pending',
            'meta_template_id' => $result['id'] ?? null,
            'header_media_handle' => $result['header_handle'] ?? null,
        ]));

        return response()->json($this->present($template), 201);
    }

    /** Submit a draft/rejected template to Meta for approval. */
    public function submit(MessageTemplate $template)
    {
        if (! in_array($template->status, ['draft', 'rejected'], true)) {
            return response()->json(['message' => 'هذا القالب أُرسل إلى Meta من قبل.'], 422);
        }

        $result = $this->submitToMeta($template->only([
            'meta_template_name', 'category', 'language', 'body',
            'header_type', 'header_text', 'header_media_path',
        ]));
        if ($result instanceof \Illuminate\Http\JsonResponse) {
            return $result;
        }

        $template->update([
            'status' => 'pending',
            'rejection_reason' => null,
            'meta_template_id' => $result['id'] ?? $template->meta_template_id,
            'header_media_handle' => $result['header_handle'] ?? $template->header_media_handle,
        ]);

        return response()->json($this->present($template));
    }

    /** Refresh this template's approval status from Meta. */
    public function sync(MessageTemplate $template)
    {
        try {
            $remote = (new MetaClient)->getTemplateStatus($template->meta_template_name);
        } catch (RuntimeException $e) {
            return response()->json(['message' => 'تعذّر الاتصال بـ Meta: '.$e->getMessage()], 422);
        }

        if ($remote === null) {
            return response()->json(['message' => 'القالب غير موجود في Meta بعد — أرسله للاعتماد أولاً.'], 422);
        }

        $template->update($this->mapRemoteStatus($remote));

        return response()->json($this->present($template));
    }

    public function update(Request $request, MessageTemplate $template)
    {
        // Status and category are managed by the Meta approval flow, not here.
        // Header fields are editable so a rejected template can be fixed
        // before re-submitting; editing an approved template locally does
        // not change what Meta has approved.
        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:255', 'unique:message_templates,name,'.$template->id],
            'meta_template_name' => [
                'sometimes', 'required', 'string', 'max:255',
                'unique:message_templates,meta_template_name,'.$template->id,
                'regex:/^[a-z0-9_]+$/',
            ],
            'language' => ['nullable', 'string', 'max:5'],
            'body' => ['sometimes', 'required', 'string'],
            'header_type' => ['sometimes', 'nullable', 'string', 'in:text,image,video'],
            'header_text' => ['sometimes', 'nullable', 'string', 'max:60'],
            'header_file' => ['sometimes', 'nullable', 'file', 'max:16384'],
        ], [
            'meta_template_name.regex' => 'اسم قالب Meta يجب أن يحتوي أحرفاً إنجليزية صغيرة وأرقاماً وشرطة سفلية فقط.',
        ]);

        $merged = array_merge($template->only(['header_type', 'header_text']), $data);
        $headerError = $this->validateHeader($request, $merged, $template);
        if ($headerError !== null) {
            return $headerError;
        }

        if ($request->hasFile('header_file')) {
            if ($template->header_media_path) {
                Storage::disk('local')->delete($template->header_media_path);
            }
            $data['header_media_path'] = $request->file('header_file')->store('template-headers', 'local');
            // A new file needs a fresh Meta handle and media id.
            $data['header_media_handle'] = null;
            $data['header_media_id'] = null;
            $data['header_media_id_at'] = null;
        }
        unset($data['header_file']);
        if (array_key_exists('header_type', $data) && $data['header_type'] === null) {
            // Header removed: clear its text and stored media too.
            $data['header_text'] = null;
            if ($template->header_media_path && ! isset($data['header_media_path'])) {
                Storage::disk('local')->delete($template->header_media_path);
            }
            $data['header_media_path'] = null;
            $data['header_media_handle'] = null;
            $data['header_media_id'] = null;
            $data['header_media_id_at'] = null;
        }
        $template->update($data);

        return response()->json($this->present($template));
    }

    public function destroy(MessageTemplate $template)
    {
        if ($template->sendBatches()->exists()) {
            return response()->json(['message' => 'لا يمكن حذف قالب تم استخدامه في إرسال سابق.'], 422);
        }
        if ($template->header_media_path) {
            Storage::disk('local')->delete($template->header_media_path);
        }
        $template->delete();

        return response()->json(['message' => 'تم حذف القالب.']);
    }

    /**
     * Header rules Meta enforces, checked locally for a clear Arabic
     * error: text header max 60 chars with at most one {{1}} variable;
     * image header JPEG/PNG up to 5 MB; video header MP4 up to 16 MB.
     * Returns a 422 response, or null when the header is fine.
     */
    private function validateHeader(Request $request, array $data, ?MessageTemplate $existing = null)
    {
        $type = $data['header_type'] ?? null;
        if ($type === 'text') {
            $text = trim((string) ($data['header_text'] ?? ''));
            if ($text === '') {
                return response()->json(['message' => 'اكتب نص الهيدر.'], 422);
            }
            preg_match_all('/\{\{(\d+)\}\}/', $text, $matches);
            if (count($matches[1]) > 1 || ($matches[1] !== [] && $matches[1][0] !== '1')) {
                return response()->json(['message' => 'هيدر النص يقبل متغيراً واحداً فقط وهو {{1}}.'], 422);
            }
        }
        if ($type === 'image' || $type === 'video') {
            $file = $request->file('header_file');
            if ($file === null) {
                // Update without a new file is fine when one is stored.
                if ($existing === null || ! $existing->header_media_path) {
                    return response()->json(['message' => 'اختر ملف الصورة أو الفيديو للهيدر.'], 422);
                }

                return null;
            }
            $mime = $file->getMimeType() ?: '';
            if ($type === 'image') {
                if (! in_array($mime, ['image/jpeg', 'image/png'], true)) {
                    return response()->json(['message' => 'صورة الهيدر يجب أن تكون JPEG أو PNG.'], 422);
                }
                if ($file->getSize() > 5 * 1024 * 1024) {
                    return response()->json(['message' => 'صورة الهيدر أكبر من 5 ميجا — صغّرها وحاول مرة أخرى.'], 422);
                }
            } else {
                if ($mime !== 'video/mp4') {
                    return response()->json(['message' => 'فيديو الهيدر يجب أن يكون MP4.'], 422);
                }
                if ($file->getSize() > 16 * 1024 * 1024) {
                    return response()->json(['message' => 'فيديو الهيدر أكبر من 16 ميجا — صغّره وحاول مرة أخرى.'], 422);
                }
            }
        }

        return null;
    }

    /**
     * Submit template data to Meta. For a media header the stored file is
     * uploaded first to get Meta's header handle. Returns Meta's response
     * array (plus 'header_handle' when uploaded) on success, or a 422
     * JSON response (Arabic) on failure.
     */
    private function submitToMeta(array $data)
    {
        $client = new MetaClient;
        $header = null;
        $handle = null;
        try {
            $type = $data['header_type'] ?? null;
            if ($type === 'text') {
                $header = ['type' => 'text', 'text' => trim((string) ($data['header_text'] ?? ''))];
            } elseif ($type === 'image' || $type === 'video') {
                $path = $data['header_media_path'] ?? null;
                $fullPath = $path ? Storage::disk('local')->path($path) : null;
                if (! $fullPath || ! is_file($fullPath)) {
                    return response()->json(['message' => 'ملف هيدر القالب غير موجود على السيرفر — ارفعه من جديد.'], 422);
                }
                $handle = $client->uploadTemplateMedia(
                    $fullPath,
                    basename($fullPath),
                    mime_content_type($fullPath) ?: 'application/octet-stream'
                );
                $header = ['type' => $type, 'handle' => $handle];
            }

            $result = $client->createTemplate(
                $data['meta_template_name'],
                $data['category'] ?? 'utility',
                $data['language'] ?? 'ar',
                $data['body'],
                $header
            );
            if ($handle !== null) {
                $result['header_handle'] = $handle;
            }

            return $result;
        } catch (RuntimeException $e) {
            return response()->json([
                'message' => 'تعذّر إرسال القالب إلى Meta: '.$e->getMessage(),
            ], 422);
        }
    }

    /** Template JSON with the computed fields the UI needs. */
    private function present(MessageTemplate $template): MessageTemplate
    {
        $template->variable_count = $template->variableCount();
        $template->variables = $template->variables();
        $template->header_has_variable = $template->headerHasVariable();
        // The local media path/handle/id are server internals; the UI only
        // needs to know a preview exists (fetched via header-media).
        $template->has_header_media = $template->header_media_path !== null;
        $template->makeHidden(['header_media_path', 'header_media_handle', 'header_media_id', 'header_media_id_at']);

        return $template;
    }

    /** Map a Meta template record to local status fields. */
    private function mapRemoteStatus(array $remote): array
    {
        $status = strtolower((string) ($remote['status'] ?? ''));
        $map = ['approved' => 'approved', 'rejected' => 'rejected', 'pending' => 'pending'];

        if (! isset($map[$status])) {
            return [];
        }

        $updates = ['status' => $map[$status]];
        if ($map[$status] === 'rejected') {
            $reason = $remote['rejected_reason'] ?? $remote['reason'] ?? null;
            $updates['rejection_reason'] = is_string($reason)
                ? $reason
                : (is_array($reason) ? ($reason['description'] ?? json_encode($reason, JSON_UNESCAPED_UNICODE)) : null);
        } else {
            $updates['rejection_reason'] = null;
        }

        return $updates;
    }
}
