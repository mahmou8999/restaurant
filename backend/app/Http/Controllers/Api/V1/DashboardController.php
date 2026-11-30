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

        $sentThisMonth = WhatsappMessage::where('direction', 'out')
            ->where('created_at', '>=', $monthStart)
            ->count();
        $deliveredThisMonth = WhatsappMessage::where('direction', 'out')
            ->where('created_at', '>=', $monthStart)
            ->whereIn('status', ['delivered', 'read'])
            ->count();
        $readThisMonth = WhatsappMessage::where('direction', 'out')
            ->where('created_at', '>=', $monthStart)
            ->where('status', 'read')
            ->count();
        $inboundThisMonth = WhatsappMessage::where('direction', 'in')
            ->where('created_at', '>=', $monthStart)
            ->count();

        // Only template messages are actually charged by Meta (one utility
        // conversation per template send, 0.0401 SAR + 15% VAT). Free-form
        // text/voice replies inside the 24h customer-service window are
        // free, so they must NOT count toward the cost. Counting every
        // outgoing message here inflated the cost (e.g. 25 free replies
        // showed as 1.15 SAR instead of 0).
        $chargedThisMonth = WhatsappMessage::where('direction', 'out')
            ->where('type', 'template')
            ->where('created_at', '>=', $monthStart)
            ->count();
        $rate = (float) config('whatsapp.utility_rate', 0.0401);
        $vat = (float) config('whatsapp.vat_rate', 0.15);
        $costThisMonth = round($chargedThisMonth * $rate * (1 + $vat), 2);
        $monthlyCap = (float) config('whatsapp.monthly_cap_sar', 50);

        $recentBatches = SendBatch::with('template:id,name,meta_template_name')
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
            'inbound_this_month' => $inboundThisMonth,
            'cost_this_month_sar' => $costThisMonth,
            'monthly_cap_sar' => $monthlyCap,
            'recent_batches' => $recentBatches,
        ]);
    }
}
