<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Jobs\SendBatchMessage;
use App\Models\Customer;
use App\Models\MessageTemplate;
use App\Models\SendBatch;
use App\Models\WhatsappMessage;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class SendController extends Controller
{
    public function index(Request $request)
    {
        return response()->json(
            SendBatch::with('template:id,name,meta_template_name,category')
                ->latest()
                ->paginate(max(1, min((int) $request->query('per_page', 20), 100)))
        );
    }

    /** Cost/recipient preview without creating a batch. */
    public function preview(Request $request)
    {
        $data = $request->validate([
            'template_id' => ['required', 'exists:message_templates,id'],
            'customer_ids' => ['nullable', 'array'],
            'customer_ids.*' => ['integer', 'exists:customers,id'],
            'all' => ['nullable', 'boolean'],
            // With all=true: customers the user unchecked after "select all".
            'exclude_ids' => ['nullable', 'array'],
            'exclude_ids.*' => ['integer'],
        ]);

        $recipients = $this->resolveRecipients($data);
        $template = MessageTemplate::findOrFail($data['template_id']);

        return response()->json($this->costPreview($recipients->count(), $template));
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'template_id' => ['required', 'exists:message_templates,id'],
            'variables' => ['nullable', 'array'],
            // Value for a text header's {{1}} variable (may be the
            // auto-customer-name sentinel, resolved per recipient).
            'header_variable' => ['nullable', 'string', 'max:255'],
            'customer_ids' => ['nullable', 'array'],
            'customer_ids.*' => ['integer', 'exists:customers,id'],
            'all' => ['nullable', 'boolean'],
            // With all=true: customers the user unchecked after "select all".
            'exclude_ids' => ['nullable', 'array'],
            'exclude_ids.*' => ['integer'],
        ]);

        $template = MessageTemplate::findOrFail($data['template_id']);
        if ($template->status !== 'approved') {
            $messages = [
                'pending' => 'القالب غير معتمد بعد — في انتظار موافقة Meta.',
                'draft' => 'القالب لم يُرسل إلى Meta بعد — أرسله للاعتماد أولاً.',
                'rejected' => 'القالب مرفوض من Meta. راجع سبب الرفض وأعد إرساله.',
                'deleted' => 'هذا القالب محذوف ولم يعد متاحاً للإرسال.',
            ];

            return response()->json([
                'message' => $messages[$template->status] ?? 'القالب غير معتمد من Meta.',
            ], 422);
        }

        $recipients = $this->resolveRecipients($data);
        if ($recipients->isEmpty()) {
            return response()->json(['message' => 'لا يوجد عملاء مستلمون (تحقق من الموافقة).'], 422);
        }

        $preview = $this->costPreview($recipients->count(), $template);
        $spentThisMonth = $this->spentThisMonth();
        $cap = (float) config('whatsapp.monthly_cap_sar', 50);
        if ($spentThisMonth + $preview['cost_sar'] > $cap) {
            return response()->json([
                'message' => "هذا الإرسال سيتجاوز حد الإنفاق الشهري ({$cap} ريال). المصروف هذا الشهر: {$spentThisMonth} ريال.",
                'cost_sar' => $preview['cost_sar'],
                'spent_this_month_sar' => $spentThisMonth,
                'monthly_cap_sar' => $cap,
            ], 422);
        }

        $variables = $this->normalizeVariables($template, $data['variables'] ?? []);
        if ($template->headerHasVariable()) {
            // Stored alongside the body variables; the send job resolves
            // the auto-name sentinel per recipient, like body variables.
            $variables['header'] = $data['header_variable'] ?? '';
        }

        $batch = DB::transaction(function () use ($template, $data, $recipients, $preview, $variables) {
            return SendBatch::create([
                'template_id' => $template->id,
                'variables' => $variables,
                'target' => ! empty($data['all']) ? 'all' : 'selected',
                'customer_ids' => ! empty($data['all']) ? null : $recipients->pluck('id')->values()->all(),
                'status' => 'sending',
                'total' => $recipients->count(),
                'sent' => 0,
                'failed' => 0,
                'cost_sar' => $preview['cost_sar'],
                'created_by' => auth()->id(),
            ]);
        });

        // One queued job per recipient, spaced 2 seconds apart (Meta rate limits).
        foreach ($recipients->values() as $index => $customer) {
            SendBatchMessage::dispatch($batch, $customer, $variables)
                ->delay(now()->addSeconds($index * 2));
        }

        $batch->load('template:id,name,meta_template_name,category');

        return response()->json(array_merge($batch->toArray(), [
            'cost_preview' => $preview,
        ]), 201);
    }

    public function show(SendBatch $send)
    {
        $send->load('template:id,name,meta_template_name,category,body');
        $messages = WhatsappMessage::with('customer:id,name,phone')
            ->where('send_batch_id', $send->id)
            ->latest()
            ->paginate(50);

        return response()->json([
            'batch' => $send,
            'progress' => $send->progress(),
            'messages' => $messages,
        ]);
    }

    /** Only customers who have not opted out. */
    private function resolveRecipients(array $data)
    {
        if (! empty($data['all'])) {
            return Customer::receivable()
                ->when(! empty($data['exclude_ids']), fn ($q) => $q->whereNotIn('id', $data['exclude_ids']))
                ->orderBy('id')
                ->get();
        }

        $ids = $data['customer_ids'] ?? [];

        return Customer::receivable()->whereIn('id', $ids)->orderBy('id')->get();
    }

    private function costPreview(int $count, ?MessageTemplate $template = null): array
    {
        $category = strtolower((string) ($template?->category ?? 'utility'));
        $rate = (float) config("whatsapp.{$category}_rate", config('whatsapp.utility_rate', 0.0401));
        $vat = (float) config('whatsapp.vat_rate', 0.15);
        $subtotal = round($count * $rate, 2);
        $total = round($subtotal * (1 + $vat), 2);

        return [
            'recipients' => $count,
            'category' => $category,
            'rate_sar' => $rate,
            'subtotal_sar' => $subtotal,
            'vat_sar' => round($total - $subtotal, 2),
            'cost_sar' => $total,
        ];
    }

    /** Actual charged cost this month: delivered/read templates by category rate. */
    private function spentThisMonth(): float
    {
        $vat = (float) config('whatsapp.vat_rate', 0.15);
        $rows = WhatsappMessage::where('whatsapp_messages.direction', 'out')
            ->where('whatsapp_messages.type', 'template')
            ->whereIn('whatsapp_messages.status', ['delivered', 'read'])
            ->where('whatsapp_messages.created_at', '>=', now()->startOfMonth())
            ->leftJoin('send_batches', 'send_batches.id', '=', 'whatsapp_messages.send_batch_id')
            ->leftJoin('message_templates', 'message_templates.id', '=', 'send_batches.template_id')
            ->selectRaw('LOWER(COALESCE(message_templates.category, \'utility\')) as category, COUNT(*) as c')
            ->groupBy('category')
            ->get();

        return round($rows->sum(fn ($r) => $r->c
            * (float) config("whatsapp.{$r->category}_rate", config('whatsapp.utility_rate', 0.0401))
            * (1 + $vat)), 2);
    }

    /** Keep only the variables the template declares ({{1}}, {{2}}, ...). */
    private function normalizeVariables(MessageTemplate $template, array $variables): array
    {
        $out = [];
        foreach ($template->variables() as $index) {
            $out[$index] = $variables[$index] ?? $variables['var'.$index] ?? '';
        }

        return $out;
    }
}
