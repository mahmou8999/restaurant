<?php

namespace Database\Seeders;

use App\Models\MessageTemplate;
use Illuminate\Database\Seeder;

/** The 4 utility templates (Arabic, category utility). Approve the same
 *  templates in Meta WhatsApp Manager before sending. */
class TemplateSeeder extends Seeder
{
    public function run(): void
    {
        $templates = [
            [
                'name' => 'تأكيد الطلب',
                'meta_template_name' => 'order_confirmation_ar',
                'body' => 'مرحباً {{1}}، تم تأكيد طلبك رقم {{2}} من مطعمنا. سنعلمك فور جاهزيته. شكراً لثقتك.',
            ],
            [
                'name' => 'الطلب جاهز',
                'meta_template_name' => 'order_ready_ar',
                'body' => 'مرحباً {{1}}، طلبك رقم {{2}} أصبح جاهزاً للاستلام. ننتظرك.',
            ],
            [
                'name' => 'تذكير بالحجز',
                'meta_template_name' => 'booking_reminder_ar',
                'body' => 'مرحباً {{1}}، نذكّرك بحجزك يوم {{2}} الساعة {{3}}. نتطلع لاستقبالك.',
            ],
            [
                'name' => 'عرض اليوم والسعر',
                'meta_template_name' => 'daily_offer_ar',
                'body' => 'عرض اليوم: {{1}} — السعر {{2}} ريال. للطلب تواصل معنا.',
            ],
        ];

        foreach ($templates as $template) {
            MessageTemplate::updateOrCreate(
                ['meta_template_name' => $template['meta_template_name']],
                array_merge($template, ['language' => 'ar', 'category' => 'utility', 'status' => 'active'])
            );
        }
    }
}
