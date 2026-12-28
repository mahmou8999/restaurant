<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Customer;
use App\Models\SendBatch;
use App\Models\WhatsappMessage;
use Illuminate\Support\Facades\DB;

class DashboardController extends Controller
{
    public function index()
    {
        $now = now();
        $monthStart = $now->copy()->startOfMonth();

        // Template metrics only — free-form/service replies inside the
        // 24h window are a different thing and must not inflate these.
        $templateCounts = WhatsappMessage::where('direction', 'out')
            ->where('type', 'template')
            ->where('created_at', '>=', $monthStart)
            ->selectRaw('status, COUNT(*) as c')
            ->groupBy('status')
            ->pluck('c', 'status');
        $deliveredThisMonth = (int) ($templateCounts['delivered'] ?? 0);
        $readThisMonth = (int) ($templateCounts['read'] ?? 0);
        $failedThisMonth = (int) ($templateCounts['failed'] ?? 0);
        $pendingThisMonth = (int) ($templateCounts['sent'] ?? 0);
        $sentThisMonth = $deliveredThisMonth + $readThisMonth + $failedThisMonth + $pendingThisMonth;
        $freeFormThisMonth = WhatsappMessage::where('direction', 'out')
            ->where('type', '!=', 'template')
            ->where('created_at', '>=', $monthStart)
            ->count();
        $inboundThisMonth = WhatsappMessage::where('direction', 'in')
            ->where('created_at', '>=', $monthStart)
            ->count();

        // Meta charges DELIVERED templates only, at the template's own
        // category rate (marketing 0.2159 / utility 0.0401 SAR + 15% VAT).
        // Failed/pending templates and free-form 24h-window replies are
        // not charged and must not count here.
        $vat = (float) config('whatsapp.vat_rate', 0.15);
        $chargedRows = WhatsappMessage::where('whatsapp_messages.direction', 'out')
            ->where('whatsapp_messages.type', 'template')
            ->whereIn('whatsapp_messages.status', ['delivered', 'read'])
            ->where('whatsapp_messages.created_at', '>=', $monthStart)
            ->leftJoin('send_batches', 'send_batches.id', '=', 'whatsapp_messages.send_batch_id')
            ->leftJoin('message_templates', 'message_templates.id', '=', 'send_batches.template_id')
            ->selectRaw('LOWER(COALESCE(message_templates.category, \'utility\')) as category, COUNT(*) as c')
            ->groupBy('category')
            ->get();
        $chargedThisMonth = (int) $chargedRows->sum('c');
        $costThisMonth = round($chargedRows->sum(fn ($r) => $r->c
            * (float) config("whatsapp.{$r->category}_rate", config('whatsapp.utility_rate', 0.0401))
            * (1 + $vat)), 2);
        $monthlyCap = (float) config('whatsapp.monthly_cap_sar', 50);

        $recentBatches = SendBatch::with('template:id,name,meta_template_name,category')
            ->latest()
            ->take(5)
            ->get();

        return response()->json([
            'customers_total' => Customer::count(),
            'customers_receivable' => Customer::receivable()->count(),
            'sent_this_month' => $sentThisMonth,
            'charged_this_month' => $chargedThisMonth,
            'delivered_this_month' => $deliveredThisMonth,
            'read_this_month' => $readThisMonth,
            'reached_this_month' => $deliveredThisMonth + $readThisMonth,
            'failed_this_month' => $failedThisMonth,
            'pending_this_month' => $pendingThisMonth,
            'free_form_this_month' => $freeFormThisMonth,
            'inbound_this_month' => $inboundThisMonth,
            'cost_this_month_sar' => $costThisMonth,
            'monthly_cap_sar' => $monthlyCap,
            'recent_batches' => $recentBatches,
        ]);
    }
}
