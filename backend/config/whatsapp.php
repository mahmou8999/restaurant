<?php

// WhatsApp Cloud API (Meta) settings — official API only.
// Credentials can live in .env or be saved from the Settings page
// (stored in the settings table, which takes precedence over .env).
return [
    'access_token' => env('WHATSAPP_ACCESS_TOKEN'),
    'phone_number_id' => env('WHATSAPP_PHONE_NUMBER_ID'),
    'business_account_id' => env('WHATSAPP_BUSINESS_ACCOUNT_ID'),
    'app_id' => env('WHATSAPP_APP_ID'),
    'verify_token' => env('WHATSAPP_VERIFY_TOKEN'),
    'app_secret' => env('WHATSAPP_APP_SECRET'),
    'graph_version' => env('WHATSAPP_API_VERSION', 'v21.0'),

    // Pricing (SAR per delivered template, before VAT) — Saudi Arabia,
    // Meta rate card. Marketing is ~5.4x utility; using the utility
    // rate for a marketing template understates cost badly.
    'marketing_rate' => 0.2159,
    'utility_rate' => 0.0401,
    'authentication_rate' => 0.0401,
    'vat_rate' => 0.15,
    // Monthly spend cap (SAR, incl. VAT). Sends that would exceed it are refused.
    'monthly_cap_sar' => (float) env('WHATSAPP_MONTHLY_CAP_SAR', 50),
];
