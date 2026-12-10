-- Company Vendors, Vendor Bills, Vendor Payments & Bank Account Linking Migration

-- 1. Company Vendors table
CREATE TABLE IF NOT EXISTS public.vendors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  company TEXT,
  category TEXT DEFAULT 'Other',
  phone TEXT,
  email TEXT,
  gstin TEXT,
  pan TEXT,
  address TEXT,
  bank_name TEXT,
  bank_account TEXT,
  bank_ifsc TEXT,
  upi_id TEXT,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 2. Vendor Bills (Invoices received from Company Vendors)
CREATE TABLE IF NOT EXISTS public.vendor_bills (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  vendor_id UUID NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  bill_number TEXT,
  bill_date DATE DEFAULT CURRENT_DATE NOT NULL,
  due_date DATE,
  category TEXT DEFAULT 'Vendor Service',
  description TEXT,
  subtotal FLOAT8 DEFAULT 0 NOT NULL,
  gst_amount FLOAT8 DEFAULT 0 NOT NULL,
  tds_amount FLOAT8 DEFAULT 0 NOT NULL,
  total_amount FLOAT8 NOT NULL,
  status TEXT DEFAULT 'Pending' CHECK (status IN ('Pending', 'Partially Paid', 'Paid', 'Cancelled')),
  bill_url TEXT,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 3. Vendor Payments (Actual payouts from Company Bank Accounts)
CREATE TABLE IF NOT EXISTS public.vendor_payments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  vendor_id UUID NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  bill_id BIGINT REFERENCES public.vendor_bills(id) ON DELETE SET NULL,
  bank_account_id TEXT,
  amount FLOAT8 NOT NULL,
  payment_date DATE DEFAULT CURRENT_DATE NOT NULL,
  payment_method TEXT DEFAULT 'Bank Transfer',
  transaction_id TEXT,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- 4. Link Company Bank Account across existing cash-flow tables
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS bank_account_id TEXT;
ALTER TABLE public.liabilities ADD COLUMN IF NOT EXISTS bank_account_id TEXT;
ALTER TABLE public.employee_advances ADD COLUMN IF NOT EXISTS bank_account_id TEXT;
ALTER TABLE public.capital_transactions ADD COLUMN IF NOT EXISTS bank_account_id TEXT;

-- 5. Enable Row Level Security
ALTER TABLE public.vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_payments ENABLE ROW LEVEL SECURITY;

-- 6. RLS Policies (Admins & Accountants manage all; Managers can view)
DROP POLICY IF EXISTS "Admin/Accountant manage vendors" ON public.vendors;
CREATE POLICY "Admin/Accountant manage vendors" ON public.vendors FOR ALL USING (
  public.get_my_role() IN ('Admin', 'Accountant')
);

DROP POLICY IF EXISTS "Managers can view vendors" ON public.vendors;
CREATE POLICY "Managers can view vendors" ON public.vendors FOR SELECT USING (
  public.get_my_role() = 'Manager'
);

DROP POLICY IF EXISTS "Admin/Accountant manage vendor bills" ON public.vendor_bills;
CREATE POLICY "Admin/Accountant manage vendor bills" ON public.vendor_bills FOR ALL USING (
  public.get_my_role() IN ('Admin', 'Accountant')
);

DROP POLICY IF EXISTS "Managers can view vendor bills" ON public.vendor_bills;
CREATE POLICY "Managers can view vendor bills" ON public.vendor_bills FOR SELECT USING (
  public.get_my_role() = 'Manager'
);

DROP POLICY IF EXISTS "Admin/Accountant manage vendor payments" ON public.vendor_payments;
CREATE POLICY "Admin/Accountant manage vendor payments" ON public.vendor_payments FOR ALL USING (
  public.get_my_role() IN ('Admin', 'Accountant')
);

DROP POLICY IF EXISTS "Managers can view vendor payments" ON public.vendor_payments;
CREATE POLICY "Managers can view vendor payments" ON public.vendor_payments FOR SELECT USING (
  public.get_my_role() = 'Manager'
);
