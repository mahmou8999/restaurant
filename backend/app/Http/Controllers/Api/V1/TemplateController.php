<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\MessageTemplate;
use Illuminate\Http\Request;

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

    public function store(Request $request)
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:255', 'unique:message_templates,name'],
            'meta_template_name' => ['required', 'string', 'max:255', 'unique:message_templates,meta_template_name'],
            'language' => ['nullable', 'string', 'max:5'],
            'category' => ['nullable', 'string', 'in:utility,marketing,authentication'],
            'body' => ['required', 'string'],
            'status' => ['nullable', 'string', 'in:active,draft'],
        ]);
        $data['language'] = $data['language'] ?? 'ar';
        $data['category'] = $data['category'] ?? 'utility';
        $data['status'] = $data['status'] ?? 'active';

        return response()->json(MessageTemplate::create($data), 201);
    }

    public function update(Request $request, MessageTemplate $template)
    {
        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:255', 'unique:message_templates,name,'.$template->id],
            'meta_template_name' => ['sometimes', 'required', 'string', 'max:255', 'unique:message_templates,meta_template_name,'.$template->id],
            'language' => ['nullable', 'string', 'max:5'],
            'category' => ['nullable', 'string', 'in:utility,marketing,authentication'],
            'body' => ['sometimes', 'required', 'string'],
            'status' => ['nullable', 'string', 'in:active,draft'],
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
}
