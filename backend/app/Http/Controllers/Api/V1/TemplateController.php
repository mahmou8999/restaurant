<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\MessageTemplate;
use App\Services\WhatsApp\MetaClient;
use Illuminate\Http\Request;
use RuntimeException;

class TemplateController extends Controller
{
    public function index()
    {
        return response()->json(
            MessageTemplate::withCount('sendBatches')->orderBy('name')->get()
                ->map(function ($template) {
                    $template->variable_count = $template->variableCount();
                    $template->variables = $template->variables();

                    return $template;
                })
        );
    }

    public function show(MessageTemplate $template)
    {
        $template->variable_count = $template->variableCount();
        $template->variables = $template->variables();

        return response()->json($template);
    }

    /**
     * Create a template and submit it to Meta for approval.
     * The local record is created with status `pending` (waiting for Meta).
     * It is NOT usable for sending until Meta approves it. When Meta
     * rejects the submission, nothing is saved and the error is returned.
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
        ], [
            'meta_template_name.regex' => 'اسم قالب Meta يجب أن يحتوي أحرفاً إنجليزية صغيرة وأرقاماً وشرطة سفلية فقط.',
        ]);
        $data['language'] = $data['language'] ?? 'ar';
        // Category comes from the request; marketing templates (price list,
        // offers) are submitted as marketing — Meta re-classifies them
        // anyway, and submitting the honest category avoids a mismatch.
        $data['category'] = $data['category'] ?? 'utility';

        $result = $this->submitToMeta($data);
        if ($result instanceof \Illuminate\Http\JsonResponse) {
            return $result;
        }

        $template = MessageTemplate::create(array_merge($data, [
            'status' => 'pending',
            'meta_template_id' => $result['id'] ?? null,
        ]));
        $template->variable_count = $template->variableCount();
        $template->variables = $template->variables();

        return response()->json($template, 201);
    }

    /** Submit a draft/rejected template to Meta for approval. */
    public function submit(MessageTemplate $template)
    {
        if (! in_array($template->status, ['draft', 'rejected'], true)) {
            return response()->json(['message' => 'هذا القالب أُرسل إلى Meta من قبل.'], 422);
        }

        $result = $this->submitToMeta($template->only(['meta_template_name', 'category', 'language', 'body']));
        if ($result instanceof \Illuminate\Http\JsonResponse) {
            return $result;
        }

        $template->update([
            'status' => 'pending',
            'rejection_reason' => null,
            'meta_template_id' => $result['id'] ?? $template->meta_template_id,
        ]);

        return response()->json($template);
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

        return response()->json($template);
    }

    public function update(Request $request, MessageTemplate $template)
    {
        // Status and category are managed by the Meta approval flow, not here.
        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:255', 'unique:message_templates,name,'.$template->id],
            'meta_template_name' => [
                'sometimes', 'required', 'string', 'max:255',
                'unique:message_templates,meta_template_name,'.$template->id,
                'regex:/^[a-z0-9_]+$/',
            ],
            'language' => ['nullable', 'string', 'max:5'],
            'body' => ['sometimes', 'required', 'string'],
        ], [
            'meta_template_name.regex' => 'اسم قالب Meta يجب أن يحتوي أحرفاً إنجليزية صغيرة وأرقاماً وشرطة سفلية فقط.',
        ]);
        $template->update($data);

        return response()->json($template);
    }

    public function destroy(MessageTemplate $template)
    {
        if ($template->sendBatches()->exists()) {
            return response()->json(['message' => 'لا يمكن حذف قالب تم استخدامه في إرسال سابق.'], 422);
        }
        $template->delete();

        return response()->json(['message' => 'تم حذف القالب.']);
    }

    /**
     * Submit template data to Meta. Returns Meta's response array on
     * success, or a 422 JSON response (Arabic) on failure.
     */
    private function submitToMeta(array $data)
    {
        try {
            return (new MetaClient)->createTemplate(
                $data['meta_template_name'],
                $data['category'] ?? 'utility',
                $data['language'] ?? 'ar',
                $data['body']
            );
        } catch (RuntimeException $e) {
            return response()->json([
                'message' => 'تعذّر إرسال القالب إلى Meta: '.$e->getMessage(),
            ], 422);
        }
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
