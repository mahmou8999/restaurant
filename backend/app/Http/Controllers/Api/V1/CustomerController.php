<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Customer;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;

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

        return response()->json($query->latest()->paginate($request->query('per_page', 25)));
    }

    public function store(Request $request)
    {
        // A customer needs at least one identifier: a phone number, a
        // username (e.g. "mahmoud_rabie.25"), or both. required_without
        // enforces that. The BSUID is Meta's technical id, auto-filled
        // from the webhook when the user messages; it can also be given.
        $data = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'phone' => ['nullable', 'required_without:username', 'string', 'max:20', 'unique:customers,phone'],
            'username' => ['nullable', 'required_without:phone', 'string', 'max:255', 'unique:customers,username'],
            'bsuid' => ['nullable', 'string', 'max:255', 'unique:customers,bsuid'],
            'city' => ['nullable', 'string', 'max:255'],
            'notes' => ['nullable', 'string'],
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
        // phone in. The username (e.g. "mahmoud_rabie.25") and the BSUID
        // are editable too. A customer must still end up with at least one
        // identifier (phone, username, or BSUID).
        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:255'],
            'phone' => ['sometimes', 'nullable', 'string', 'max:20', 'unique:customers,phone,'.$customer->id],
            'username' => ['sometimes', 'nullable', 'string', 'max:255', 'unique:customers,username,'.$customer->id],
            'bsuid' => ['sometimes', 'nullable', 'string', 'max:255', 'unique:customers,bsuid,'.$customer->id],
            'city' => ['nullable', 'string', 'max:255'],
            'notes' => ['nullable', 'string'],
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

    /** Import customers from a CSV file: name,phone,city (header row optional). */
    public function import(Request $request)
    {
        $request->validate(['file' => ['required', 'file', 'mimes:csv,txt', 'max:2048']]);

        $path = $request->file('file')->getRealPath();
        $handle = fopen($path, 'r');
        if (! $handle) {
            return response()->json(['message' => 'تعذر قراءة الملف.'], 422);
        }

        $created = 0;
        $skipped = 0;
        $first = true;
        while (($row = fgetcsv($handle)) !== false) {
            if ($first) {
                $first = false;
                if (isset($row[1]) && ! is_numeric(preg_replace('/\D/', '', $row[1]))) {
                    continue; // header row
                }
            }
            $name = trim($row[0] ?? '');
            $phone = $this->normalizePhone(trim($row[1] ?? ''));
            $city = trim($row[2] ?? '') ?: null;
            if ($name === '' || $phone === '') {
                $skipped++;
                continue;
            }
            $validator = Validator::make(
                ['name' => $name, 'phone' => $phone],
                ['name' => 'required|string|max:255', 'phone' => 'required|string|max:20|unique:customers,phone']
            );
            if ($validator->fails()) {
                $skipped++;
                continue;
            }
            Customer::create([
                'name' => $name,
                'phone' => $phone,
                'city' => $city,
                'marketing_consent_at' => now(),
            ]);
            $created++;
        }
        fclose($handle);

        return response()->json([
            'created' => $created,
            'skipped' => $skipped,
            'message' => "تم استيراد {$created} عميل، وتم تخطي {$skipped}.",
        ]);
    }

    public function export()
    {
        $customers = Customer::orderBy('name')->get(['name', 'phone', 'city']);
        $csv = "name,phone,city\n";
        foreach ($customers as $customer) {
            $csv .= '"'.str_replace('"', '""', $customer->name).'",'.$customer->phone.',"'.str_replace('"', '""', $customer->city ?? '')."\"\n";
        }

        return response($csv, 200, [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="customers.csv"',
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
            // Default to Saudi Arabia country code for bare local numbers.
            $phone = '+966'.ltrim($phone, '0');
        }

        return $phone;
    }
}
