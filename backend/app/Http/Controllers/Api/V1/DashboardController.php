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

        $rate = (float) config('whatsapp.utility_rate', 0.0401);
        $vat = (float) config('whatsapp.vat_rate', 0.15);
        $costThisMonth = round($sentThisMonth * $rate * (1 + $vat), 2);
        $monthlyCap = (float) config('whatsapp.monthly_cap_sar', 50);

        $recentBatches = SendBatch::with('template:id,name,meta_template_name')
            ->latest()
            ->take(5)
            ->get();

        return response()->json([
            'customers_total' => Customer::count(),
            'customers_receivable' => Customer::receivable()->count(),
            'sent_this_month' => $sentThisMonth,
            'delivered_this_month' => $deliveredThisMonth,
            'read_this_month' => $readThisMonth,
            'inbound_this_month' => $inboundThisMonth,
            'cost_this_month_sar' => $costThisMonth,
            'monthly_cap_sar' => $monthlyCap,
            'recent_batches' => $recentBatches,
        ]);
    }
}
