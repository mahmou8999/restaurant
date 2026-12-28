<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Customer;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use PhpOffice\PhpSpreadsheet\IOFactory;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;

class CustomerController extends Controller
{
    public function index(Request $request)
    {
        $query = Customer::query();
        if ($search = $request->query('search')) {
            $query->where(function ($q) use ($search) {
                $q->where('name', 'like', "%{$search}%")
                    ->orWhere('phone', 'like', "%{$search}%")
                    ->orWhere('city', 'like', "%{$search}%");
            });
        }
        if ($request->query('receivable') === '1') {
            $query->receivable();
        }
        if ($request->query('vip') === '1') {
            $query->vip();
        }

        // Alphabetical by name everywhere this list is used (Customers
        // page, Send page recipients, VIP list); phone/id break ties.
        return response()->json($query->orderBy('name')->orderBy('phone')->orderBy('id')
            ->paginate(max(1, min((int) $request->query('per_page', 25), 100))));
    }

    public function store(Request $request)
    {
        // A customer needs at least one identifier: a phone number, a
        // username (e.g. "@username"), or both. required_without
        // enforces that. The BSUID is Meta's technical id, auto-filled
        // from the webhook when the user messages; it can also be given.
        $data = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'phone' => ['nullable', 'required_without:username', 'string', 'max:20', 'unique:customers,phone'],
            'username' => ['nullable', 'required_without:phone', 'string', 'max:255', 'unique:customers,username'],
            'bsuid' => ['nullable', 'string', 'max:255', 'unique:customers,bsuid'],
            'city' => ['nullable', 'string', 'max:255'],
            'notes' => ['nullable', 'string'],
            'is_vip' => ['nullable', 'boolean'],
        ]);
        if (! empty($data['username'])) {
            $data['username'] = ltrim($data['username'], '@');
        }
        if (! empty($data['phone'])) {
            $data['phone'] = $this->normalizePhone($data['phone']);
        }
        $data['marketing_consent_at'] = now();

        return response()->json(Customer::create($data), 201);
    }

    public function show(Customer $customer)
    {
        return response()->json($customer);
    }

    public function update(Request $request, Customer $customer)
    {
        // Phone is optional here: a username-only customer has no phone
        // number, and the edit form must be able to save without forcing a
        // phone in. The username (e.g. "@username") and the BSUID
        // are editable too. A customer must still end up with at least one
        // identifier (phone, username, or BSUID).
        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:255'],
            'phone' => ['sometimes', 'nullable', 'string', 'max:20', 'unique:customers,phone,'.$customer->id],
            'username' => ['sometimes', 'nullable', 'string', 'max:255', 'unique:customers,username,'.$customer->id],
            'bsuid' => ['sometimes', 'nullable', 'string', 'max:255', 'unique:customers,bsuid,'.$customer->id],
            'city' => ['nullable', 'string', 'max:255'],
            'notes' => ['nullable', 'string'],
            'is_vip' => ['sometimes', 'boolean'],
        ]);
        if (isset($data['username'])) {
            $data['username'] = $data['username'] !== null ? ltrim($data['username'], '@') : null;
        }
        if (isset($data['phone'])) {
            $data['phone'] = $this->normalizePhone($data['phone']);
        }
        $phoneAfter = $data['phone'] ?? $customer->phone;
        $usernameAfter = $data['username'] ?? $customer->username;
        $bsuidAfter = $data['bsuid'] ?? $customer->bsuid;
        if (empty($phoneAfter) && empty($usernameAfter) && empty($bsuidAfter)) {
            return response()->json(['message' => 'يجب إدخال رقم الجوال أو اليوزر — واحد منهم على الأقل.'], 422);
        }
        $customer->update($data);

        return response()->json($customer);
    }

    public function destroy(Customer $customer)
    {
        $customer->delete();

        return response()->json(['message' => 'تم حذف العميل.']);
    }

    /** Revoke consent (opt-out) or restore it. */
    public function consent(Request $request, Customer $customer)
    {
        $data = $request->validate(['revoked' => ['required', 'boolean']]);
        if ($data['revoked']) {
            $customer->update(['consent_revoked_at' => now(), 'marketing_consent_at' => null]);
        } else {
            $customer->update(['consent_revoked_at' => null, 'marketing_consent_at' => now()]);
        }

        return response()->json($customer);
    }

    /**
     * Receivable VIP customers for the Send page's
     * «تحديد العملاء المميزين» button: ids + count. VIPs who opted
     * out or were excluded (no marketing consent) are never included.
     */
    public function vip()
    {
        $ids = Customer::vip()->receivable()->orderBy('name')->orderBy('phone')->orderBy('id')->pluck('id');

        return response()->json(['count' => $ids->count(), 'ids' => $ids->values()]);
    }

    /** Add a customer to the VIP list or remove him from it. */
    public function toggleVip(Request $request, Customer $customer)
    {
        $data = $request->validate(['is_vip' => ['nullable', 'boolean']]);
        $customer->update(['is_vip' => $data['is_vip'] ?? ! $customer->is_vip]);

        return response()->json($customer);
    }

    /** Import customers from a spreadsheet: xlsx, xls, csv, ods, or txt.
     * Columns: الاسم (name), الجوال (phone), اليوزر (username), المدينة (city).
     * The header row is optional and is recognized in Arabic or English;
     * without a header the columns are assumed in that order. A row needs
     * at least one of phone / username; the name is auto-filled when empty. */
    public function import(Request $request)
    {
        $request->validate(['file' => ['required', 'file', 'mimes:xlsx,xls,csv,ods,txt', 'max:5120']]);

        try {
            $sheet = IOFactory::load($request->file('file')->getRealPath())->getActiveSheet();
        } catch (\Throwable $e) {
            return response()->json(['message' => 'تعذر قراءة الملف. تأكد أنه ملف إكسل أو CSV سليم.'], 422);
        }

        $rows = $sheet->toArray(null, true, true, false);
        if (empty($rows)) {
            return response()->json(['message' => 'الملف فارغ.'], 422);
        }

        // Map header cells (Arabic or English) to fields; fall back to the
        // default column order when the first row is not a header.
        $headerMap = ['name' => null, 'phone' => null, 'username' => null, 'city' => null];
        $headerWords = [
            'name' => ['الاسم', 'name', 'الاسم الكامل', 'اسم العميل', 'العميل', 'customer'],
            'phone' => ['الجوال', 'phone', 'رقم الجوال', 'الهاتف', 'رقم الهاتف', 'التليفون', 'رقم التليفون', 'رقم الموبايل', 'الموبايل', 'رقم الواتساب', 'mobile', 'الرقم'],
            'username' => ['اليوزر', 'username', 'اسم المستخدم', 'يوزر', 'user'],
            'city' => ['المدينة', 'city', 'المدينه', 'المحافظة'],
        ];
        $firstRow = $rows[0];
        $hasHeader = false;
        foreach ($firstRow as $col => $cell) {
            $label = mb_strtolower(trim((string) $cell));
            if ($label === '') {
                continue;
            }
            foreach ($headerWords as $field => $words) {
                if (in_array($label, $words, true)) {
                    $headerMap[$field] = $col;
                    $hasHeader = true;
                }
            }
        }
        // Fallback: match a header by substring when it was not listed
        // exactly (e.g. "رقم تليفون العميل" contains "التليفون"). Only for
        // fields still unmapped, and never steal a column another field
        // already claimed. Username is checked before name so a "username"
        // header is not mistaken for "name" (it contains "name").
        if ($hasHeader) {
            foreach (['username', 'phone', 'city', 'name'] as $field) {
                if ($headerMap[$field] !== null) {
                    continue;
                }
                foreach ($firstRow as $col => $cell) {
                    if (in_array($col, array_values(array_filter($headerMap, fn ($v) => $v !== null)), true)) {
                        continue;
                    }
                    $label = mb_strtolower(trim((string) $cell));
                    if ($label === '') {
                        continue;
                    }
                    foreach ($headerWords[$field] as $word) {
                        // Match the word itself or its bare form without the
                        // definite article (e.g. "تليفون" inside "رقم تليفون
                        // العميل", where the list word is "التليفون").
                        $bare = str_starts_with($word, 'ال') ? mb_substr($word, 2) : $word;
                        if (str_contains($label, $word) || str_contains($label, $bare)) {
                            $headerMap[$field] = $col;
                            break 2;
                        }
                    }
                }
            }
        }
        if (! $hasHeader) {
            $headerMap = ['name' => 0, 'phone' => 1, 'username' => 2, 'city' => 3];
        }

        $created = 0;
        $skipped = 0;
        $start = $hasHeader ? 1 : 0;
        for ($i = $start; $i < count($rows); $i++) {
            $row = $rows[$i];
            $name = trim((string) ($row[$headerMap['name']] ?? ''));
            $rawPhone = trim((string) ($row[$headerMap['phone']] ?? ''));
            $phone = $rawPhone !== '' ? $this->normalizePhone($rawPhone) : '';
            $username = ltrim(trim((string) ($row[$headerMap['username']] ?? '')), '@');
            $city = trim((string) ($row[$headerMap['city']] ?? '')) ?: null;
            if ($phone === '' && $username === '') {
                $skipped++;
                continue;
            }
            if ($name === '') {
                $name = $phone !== '' ? 'عميل '.$phone : '@'.$username;
            }
            if (($phone !== '' && Customer::where('phone', $phone)->exists())
                || ($username !== '' && Customer::where('username', $username)->exists())) {
                $skipped++;
                continue;
            }
            Customer::create([
                'name' => $name,
                'phone' => $phone !== '' ? $phone : null,
                'username' => $username !== '' ? $username : null,
                'city' => $city,
                'marketing_consent_at' => now(),
            ]);
            $created++;
        }

        return response()->json([
            'created' => $created,
            'skipped' => $skipped,
            'message' => "تم استيراد {$created} عميل، وتم تخطي {$skipped}.",
        ]);
    }

    /**
     * Sync the phone's contacts (sent by the Android app) into customers.
     * A number that already exists gets the name it is saved under on the
     * phone; an unknown valid number becomes a new customer with the same
     * defaults as a spreadsheet import. Consent is never touched: an
     * existing opt-out (consent_revoked_at) stays revoked, and syncing a
     * contact never re-subscribes anyone.
     */
    public function syncContacts(Request $request)
    {
        $data = $request->validate([
            'contacts' => ['required', 'array', 'max:5000'],
            'contacts.*.name' => ['nullable', 'string', 'max:255'],
            'contacts.*.phone' => ['required', 'string', 'max:32'],
        ]);

        // Normalize + dedupe the payload first (a contact saved twice, or
        // with two numbers, must not create duplicates). Keep the first
        // real name seen for each number.
        $byPhone = [];
        $skipped = 0;
        foreach ($data['contacts'] as $contact) {
            $phone = $this->normalizePhone((string) $contact['phone']);
            if (! preg_match('/^\+\d{7,15}$/', $phone)) {
                $skipped++;
                continue;
            }
            $name = trim((string) ($contact['name'] ?? ''));
            if (isset($byPhone[$phone])) {
                if ($byPhone[$phone] === '' && $name !== '') {
                    $byPhone[$phone] = $name;
                }
                $skipped++;
                continue;
            }
            $byPhone[$phone] = $name;
        }

        $existing = Customer::whereIn('phone', array_keys($byPhone))
            ->get()
            ->keyBy('phone');

        $created = 0;
        $updated = 0;
        foreach ($byPhone as $phone => $name) {
            $customer = $existing->get($phone);
            if ($customer) {
                // The name saved on the phone wins — but never overwrite
                // with an empty or auto-placeholder name.
                if ($name !== '' && ! $this->isAutoName($name, $customer) && $customer->name !== $name) {
                    $customer->update(['name' => $name]);
                    $updated++;
                }
                continue;
            }
            Customer::create([
                'name' => $name !== '' ? $name : 'عميل '.$phone,
                'phone' => $phone,
                // No marketing consent: being saved on the phone does
                // not make someone a customer who agreed to offers.
                // They join bulk sends only after messaging the
                // restaurant first or being approved manually.
                'marketing_consent_at' => null,
            ]);
            $created++;
        }

        return response()->json([
            'created' => $created,
            'updated' => $updated,
            'skipped' => $skipped,
            'message' => "تمت مزامنة جهات الاتصال: أُضيف {$created}، وحُدّث {$updated}، وتُخطّي {$skipped}.",
        ]);
    }

    /** Auto-generated placeholder names never count as a saved name. */
    private function isAutoName(string $name, ?Customer $customer = null): bool
    {
        return $name === 'مستخدم واتساب'
            || str_starts_with($name, 'عميل ')
            || ($customer?->username && $name === '@'.$customer->username);
    }

    /** Export all customers on the system as an xlsx file. */
    public function export()
    {
        $customers = Customer::orderBy('name')->get(['name', 'phone', 'username', 'city']);
        $spreadsheet = new Spreadsheet();
        $sheet = $spreadsheet->getActiveSheet();
        $sheet->setRightToLeft(true);
        $sheet->fromArray(['الاسم', 'الجوال', 'اليوزر', 'المدينة'], null, 'A1');
        $sheet->getStyle('A1:D1')->getFont()->setBold(true);
        $row = 2;
        foreach ($customers as $customer) {
            // Write as explicit strings so Excel keeps the leading "+" on
            // phone numbers instead of turning them into plain numbers.
            $sheet->setCellValueExplicit('A'.$row, $customer->name, \PhpOffice\PhpSpreadsheet\Cell\DataType::TYPE_STRING);
            $sheet->setCellValueExplicit('B'.$row, $customer->phone ?? '', \PhpOffice\PhpSpreadsheet\Cell\DataType::TYPE_STRING);
            $sheet->setCellValueExplicit('C'.$row, $customer->username ? '@'.$customer->username : '', \PhpOffice\PhpSpreadsheet\Cell\DataType::TYPE_STRING);
            $sheet->setCellValueExplicit('D'.$row, $customer->city ?? '', \PhpOffice\PhpSpreadsheet\Cell\DataType::TYPE_STRING);
            $row++;
        }
        foreach (range('A', 'D') as $col) {
            $sheet->getColumnDimension($col)->setAutoSize(true);
        }

        return $this->xlsxResponse($spreadsheet, 'customers.xlsx');
    }

    /** Export an empty xlsx template (headers only) to fill in and upload. */
    public function exportTemplate()
    {
        $spreadsheet = new Spreadsheet();
        $sheet = $spreadsheet->getActiveSheet();
        $sheet->setRightToLeft(true);
        $sheet->fromArray(['الاسم', 'الجوال', 'اليوزر', 'المدينة'], null, 'A1');
        $sheet->getStyle('A1:D1')->getFont()->setBold(true);
        foreach (range('A', 'D') as $col) {
            $sheet->getColumnDimension($col)->setAutoSize(true);
        }

        return $this->xlsxResponse($spreadsheet, 'customers-template.xlsx');
    }

    private function xlsxResponse(Spreadsheet $spreadsheet, string $filename)
    {
        $writer = new Xlsx($spreadsheet);
        $tmp = tempnam(sys_get_temp_dir(), 'xlsx');
        $writer->save($tmp);
        $contents = file_get_contents($tmp);
        unlink($tmp);

        return response($contents, 200, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition' => 'attachment; filename="'.$filename.'"',
        ]);
    }

    public function messages(Customer $customer)
    {
        return response()->json(
            $customer->messages()->latest()->paginate(50)
        );
    }

    private function normalizePhone(string $phone): string
    {
        $phone = preg_replace('/[\s\-()]/', '', trim($phone));
        if (str_starts_with($phone, '00')) {
            $phone = '+'.substr($phone, 2);
        }
        if (! str_starts_with($phone, '+')) {
            // A number that already starts with a country code (966 Saudi,
            // 20 Egypt) only needs the "+" — don't prepend the code again.
            if (preg_match('/^(966|20)\d{9,}$/', $phone)) {
                $phone = '+'.$phone;
            } else {
                // Default to Saudi Arabia country code for bare local numbers.
                $phone = '+966'.ltrim($phone, '0');
            }
        }

        return $phone;
    }
}
