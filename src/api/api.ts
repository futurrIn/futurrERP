import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn('Supabase URL or Anon Key is missing. Check your .env file.');
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

const recalculateSaleStatus = async (saleId: number) => {
  const { data: sale } = await supabase
    .from('sales')
    .select('final_amount, status, dynamic_fields')
    .eq('id', saleId)
    .single();
  if (!sale) return;

  const { data: allPayments } = await supabase
    .from('payments')
    .select('amount, status')
    .eq('sale_id', saleId);

  const totalPaid = (allPayments || [])
    .filter((p: any) => p.status !== 'Failed')
    .reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);

  const finalAmount = Number(sale.final_amount) || 0;
  const isQuote = sale.status === 'Quotation' && sale.dynamic_fields?.mode === 'quotation';
  let status = sale.status || 'Pending';
  if (totalPaid >= finalAmount && finalAmount > 0) {
    status = 'Paid';
  } else if (totalPaid > 0) {
    status = 'Partially Paid';
  } else if (isQuote) {
    status = 'Quotation';
  } else {
    status = 'Pending';
  }

  await supabase.from('sales').update({ status }).eq('id', saleId);
};

const recalculateVendorBillStatus = async (billId: number) => {
  const { data: bill } = await supabase
    .from('vendor_bills')
    .select('total_amount, status')
    .eq('id', billId)
    .single();
  if (!bill || bill.status === 'Cancelled') return;

  const { data: payments } = await supabase
    .from('vendor_payments')
    .select('amount')
    .eq('bill_id', billId);

  const totalPaid = (payments || []).reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);
  const totalAmount = Number(bill.total_amount) || 0;
  let status = 'Pending';
  if (totalPaid >= totalAmount && totalAmount > 0) {
    status = 'Paid';
  } else if (totalPaid > 0) {
    status = 'Partially Paid';
  }

  await supabase
    .from('vendor_bills')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', billId);
};

export const api = {
  // --- Auth ---
  signIn: async ({ email, password }: any) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data;
  },

  signUp: async ({ email, password, fullName, phone, role, department, jobPosition }: any) => {
    const { data: authData, error: authError } = await supabase.auth.signUp({ 
      email, 
      password,
      options: {
        data: { fullName, phone, role, department, jobPosition }
      }
    });
    
    if (authError) throw authError;
    return authData;
  },

  signOut: async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
  },

  getProfile: async () => {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      await supabase.auth.signOut();
      return null;
    }

    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();
    
    if (error) throw error;
    
    if (!data) {
      // The database was wiped, but the auth session remains in local storage.
      // Force sign out so the user can register again.
      await supabase.auth.signOut();
      window.location.reload();
      return null;
    }
    
    return data;
  },

  // --- Settings ---
  getSettings: async () => {
    try {
      const { data, error } = await supabase
        .from('settings')
        .select('*')
        .eq('id', 1)
        .single();
      
      if (error) throw error;
      return data;
    } catch (err) {
      return {
        id: 1,
        companyName: 'Futurr',
        companyAddress: 'Mumbai, Maharashtra',
        tagline: 'Advanced Humanoid & Quadruped Robotics, High-Tech Stage Deployments & Automation',
        bank_name: 'HDFC Bank Ltd',
        bank_account: '50200088921044',
        bank_ifsc: 'HDFC0001234',
        bank_upi: 'futurr@upi',
        primaryColor: '#4f46e5',
        secondaryColor: '#9333ea',
        monthlyBudget: 500000,
        categories: ['Internship', 'Online Course', 'Workshop', 'Certification', 'Training Program'],
        departments: ['Finance', 'Sales', 'Academics', 'HR', 'Technical'],
        crm_lead_sources: ['Website', 'Referral', 'Cold Call', 'Social Media', 'Other'],
        crm_services: ['Consulting', 'Software Development', 'Marketing', 'Support'],
        crm_pipeline_stages: ['New', 'Contacted', 'Proposal Sent', 'Converted', 'Lost'],
        finance_payment_methods: ['Cash', 'Bank Transfer', 'Credit Card', 'UPI'],
        default_tax_rate: 0
      };
    }
  },

  updateSettings: async (settings: any) => {
    const { id, ...updates } = settings;
    const { data, error } = await supabase
      .from('settings')
      .upsert({ id: 1, ...updates })
      .select()
      .single();
    
    if (error) throw error;
    return data;
  },

  // --- User Management (Admins Only) ---
  getAllUsers: async () => {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .order('role', { ascending: true });
    if (error) throw error;
    return data || [];
  },

  updateUserStatus: async (userId: string, is_active: boolean) => {
    const { data, error } = await supabase
      .from('profiles')
      .update({ is_active })
      .eq('id', userId)
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  updateUserRoleAndDept: async (userId: string, role: string, department: string) => {
    const { data, error } = await supabase
      .from('profiles')
      .update({ role, department })
      .eq('id', userId)
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  // --- Receipts (Admins) ---
  getReceipts: async () => {
    const { data: receipts, error } = await supabase
      .from('receipts')
      .select('*')
      .order('createdAt', { ascending: false });
    
    if (error) throw error;
    
    const { data: profiles, error: profError } = await supabase
      .from('profiles')
      .select('id, fullName, role');
      
    if (!profError && profiles) {
      return receipts.map(r => {
        const creator = profiles.find(p => p.id === r.createdBy);
        return { 
          ...r, 
          creatorName: creator?.fullName || 'Unknown', 
          creatorRole: creator?.role || 'Unknown' 
        };
      });
    }

    return receipts || [];
  },

  createReceipt: async (receipt: any) => {
    const { data: { user } } = await supabase.auth.getUser();
    const { id, ...data } = receipt;
    const { data: newReceipt, error } = await supabase
      .from('receipts')
      .insert([{ ...data, createdBy: user?.id }])
      .select()
      .single();
    
    if (error) throw error;
    return newReceipt;
  },

  // --- Expenses (Employees) ---
  getExpenses: async () => {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from('expenses')
      .select('*')
      .eq('createdBy', user?.id)
      .order('date', { ascending: false });
    
    if (error) throw error;
    return data || [];
  },

  createExpense: async (expense: any) => {
    const { data: { user } } = await supabase.auth.getUser();
    
    const { data: profile } = await supabase
      .from('profiles')
      .select('fullName, email, jobPosition, department')
      .eq('id', user?.id)
      .single();

    const payload = { 
      ...expense, 
      createdBy: user?.id,
      employeeName: profile?.fullName,
      employeeEmail: profile?.email,
      employeeJobPosition: profile?.jobPosition,
      employeeDepartment: profile?.department
    };

    const { data, error } = await supabase
      .from('expenses')
      .insert([payload])
      .select()
      .single();
    
    if (error) throw error;
    return data;
  },

  updateExpense: async (id: number, expense: any) => {
    const { id: _, ...data } = expense;
    const { data: updatedExpense, error } = await supabase
      .from('expenses')
      .update(data)
      .eq('id', id)
      .select()
      .single();
    
    if (error) throw error;
    return updatedExpense;
  },

  getTeamExpenses: async () => {
    const { data: expenses, error: expError } = await supabase
      .from('expenses')
      .select('*')
      .order('createdAt', { ascending: false });
    
    if (expError) throw expError;

    const { data: profiles, error: profError } = await supabase
      .from('profiles')
      .select('id, fullName, department, role');
      
    if (profError) throw profError;

    const enrichedExpenses = expenses.map(exp => {
      const profile = profiles.find(p => p.id === exp.createdBy);
      return {
        ...exp,
        employee: profile || null
      };
    });

    return enrichedExpenses;
  },

  updateExpenseStatus: async (id: number, status: string) => {
    const { data, error } = await supabase
      .from('expenses')
      .update({ status })
      .eq('id', id)
      .select()
      .single();
    
    if (error) throw error;

    if (status === 'Approved' && data.advance_id) {
       await api.updateAdvanceRemaining(data.advance_id, data.totalAmount, id);
    }

    return data;
  },

  uploadBill: async (file: File) => {
    const fileExt = file.name.split('.').pop();
    const fileName = `${Math.random()}.${fileExt}`;
    const filePath = `bills/${fileName}`;

    const { error: uploadError } = await supabase.storage
      .from('expense-attachments')
      .upload(filePath, file);

    if (uploadError) throw uploadError;

    const { data: { publicUrl } } = supabase.storage
      .from('expense-attachments')
      .getPublicUrl(filePath);

    return publicUrl;
  },

  updateReceipt: async (id: number, receipt: any) => {
    const { id: _, ...data } = receipt;
    const { data: updatedReceipt, error } = await supabase
      .from('receipts')
      .update(data)
      .eq('id', id)
      .select()
      .single();
    
    if (error) throw error;
    return updatedReceipt;
  },

  deleteReceipt: async (id: number) => {
    const { error } = await supabase
      .from('receipts')
      .delete()
      .eq('id', id);
    
    if (error) throw error;
    return { success: true };
  },

  // --- Employee Advances ---
  getAllAdvances: async () => {
    const { data: advances, error } = await supabase
      .from('employee_advances')
      .select('*')
      .order('created_at', { ascending: false });
    
    if (error) throw error;
    
    // fetch profiles to attach employee details
    const { data: profiles } = await supabase.from('profiles').select('id, fullName, department');
    if (profiles) {
      return advances.map(adv => ({
        ...adv,
        employee: profiles.find(p => p.id === adv.employee_id) || null
      }));
    }
    return advances || [];
  },

  getMyAdvances: async () => {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from('employee_advances')
      .select('*')
      .eq('employee_id', user?.id)
      .order('created_at', { ascending: false });
    
    if (error) throw error;
    return data || [];
  },

  createAdvance: async (advance: any) => {
    const { data: { user } } = await supabase.auth.getUser();
    let { data, error } = await supabase
      .from('employee_advances')
      .insert([{ ...advance, created_by: user?.id }])
      .select()
      .single();

    if (error && 'bank_account_id' in advance) {
      const { bank_account_id, ...fallbackAdvance } = advance;
      const fb = await supabase
        .from('employee_advances')
        .insert([{ ...fallbackAdvance, created_by: user?.id }])
        .select()
        .single();
      data = fb.data;
      error = fb.error;
    }

    if (error) throw error;

    await supabase.from('advance_transactions').insert([{
      advance_id: data.id,
      type: 'Transfer',
      amount: data.amount,
      remarks: 'Initial Transfer',
      created_by: user?.id
    }]);

    return data;
  },

  updateAdvanceRemaining: async (id: number, amountToSubtract: number, expenseId?: number) => {
    const { data: { user } } = await supabase.auth.getUser();
    
    const { data: current, error: getErr } = await supabase
      .from('employee_advances')
      .select('remaining_amount, amount')
      .eq('id', id)
      .single();
    if (getErr) throw getErr;

    const newRemaining = Math.max(0, current.remaining_amount - amountToSubtract);
    const newStatus = newRemaining === 0 ? 'Settled' : (newRemaining < current.amount ? 'Partially Settled' : 'Transferred');

    const { data, error } = await supabase
      .from('employee_advances')
      .update({ remaining_amount: newRemaining, status: newStatus })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;

    await supabase.from('advance_transactions').insert([{
      advance_id: id,
      type: 'Expense',
      amount: amountToSubtract,
      reference_id: expenseId?.toString(),
      remarks: 'Expense Approved',
      created_by: user?.id
    }]);

    return data;
  },

  recordAdvanceReturn: async (id: number, amountReturned: number) => {
    const { data: { user } } = await supabase.auth.getUser();
    
    const { data: current, error: getErr } = await supabase
      .from('employee_advances')
      .select('remaining_amount')
      .eq('id', id)
      .single();
    if (getErr) throw getErr;

    const newRemaining = Math.max(0, current.remaining_amount - amountReturned);
    const newStatus = newRemaining === 0 ? 'Settled' : 'Partially Settled';

    const { data, error } = await supabase
      .from('employee_advances')
      .update({ remaining_amount: newRemaining, status: newStatus })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;

    await supabase.from('advance_transactions').insert([{
      advance_id: id,
      type: 'Return',
      amount: amountReturned,
      remarks: 'Amount Returned',
      created_by: user?.id
    }]);

    return data;
  },

  closeAdvance: async (id: number) => {
    const { data: { user } } = await supabase.auth.getUser();
    const { data: current, error: getErr } = await supabase
      .from('employee_advances')
      .select('remaining_amount, written_off_amount')
      .eq('id', id)
      .single();
    if (getErr) throw getErr;

    const remaining = Number(current?.remaining_amount) || 0;
    const newWrittenOff = (Number(current?.written_off_amount) || 0) + remaining;

    let result;
    const { data, error } = await supabase
      .from('employee_advances')
      .update({ status: 'Settled', remaining_amount: 0, written_off_amount: newWrittenOff })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      // Fallback if written_off_amount migration hasn't been applied yet
      const { data: fallbackData, error: fallbackErr } = await supabase
        .from('employee_advances')
        .update({ status: 'Settled', remaining_amount: 0 })
        .eq('id', id)
        .select()
        .single();
      if (fallbackErr) throw fallbackErr;
      result = fallbackData;
    } else {
      result = data;
    }

    if (remaining > 0) {
      await supabase.from('advance_transactions').insert([{
        advance_id: id,
        type: 'Write-Off',
        amount: remaining,
        remarks: 'Advance closed / unreturned balance written off',
        created_by: user?.id
      }]);
    }

    return result;
  },

  deleteAdvance: async (id: number) => {
    // Delete associated transactions first to maintain referential integrity if foreign keys aren't cascaded
    await supabase.from('advance_transactions').delete().eq('advance_id', id);
    const { error } = await supabase.from('employee_advances').delete().eq('id', id);
    if (error) throw error;
    return { success: true };
  },

  // --- Customers ---
  getCustomers: async () => {
    const { data, error } = await supabase
      .from('customers')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data || [];
  },

  createCustomer: async (customer: any) => {
    const { data, error } = await supabase
      .from('customers')
      .insert([customer])
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  updateCustomer: async (id: number | string, customer: any) => {
    const { id: _, created_at, ...data } = customer;
    const { data: updated, error } = await supabase
      .from('customers')
      .update(data)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return updated;
  },

  // --- Sales ---
  // Lightweight projection for fast list, dashboard, and customer rendering (excludes heavy dynamic_fields/base64 docs)
  getSales: async () => {
    const { data, error } = await supabase
      .from('sales')
      .select(
        'id, customer_id, category, service_product, project_name, assigned_to, description, amount, discount, tax, final_amount, status, created_by, created_at, updated_at, pdf_path, pdf_drive_file_id, pdf_version, pdf_generated_at, df_customer_name:dynamic_fields->>customerName, df_customer_company:dynamic_fields->>customerCompany, df_mode:dynamic_fields->>mode, df_doc_number:dynamic_fields->>documentNumber, df_full_customer_name:dynamic_fields->fullDocData->>customerName, df_full_customer_company:dynamic_fields->fullDocData->>customerCompany, customers(id, name, company, phone, email, gst, customer_type, dynamic_fields)'
      )
      .order('created_at', { ascending: false });
    if (error) {
      // Fallback if Stage 1 PDF columns haven't been migrated yet (still fetches customer name fields)
      const { data: fbData, error: fbError } = await supabase
        .from('sales')
        .select(
          'id, customer_id, category, service_product, project_name, assigned_to, description, amount, discount, tax, final_amount, status, created_by, created_at, updated_at, df_customer_name:dynamic_fields->>customerName, df_customer_company:dynamic_fields->>customerCompany, df_mode:dynamic_fields->>mode, df_doc_number:dynamic_fields->>documentNumber, df_full_customer_name:dynamic_fields->fullDocData->>customerName, df_full_customer_company:dynamic_fields->fullDocData->>customerCompany, customers(id, name, company, phone, email, gst, customer_type, dynamic_fields)'
        )
        .order('created_at', { ascending: false });
      if (fbError) throw fbError;
      return fbData || [];
    }
    return data || [];
  },

  // Full sales query including dynamic_fields (used only by Past Documents Archive)
  getSalesDocuments: async () => {
    const { data, error } = await supabase
      .from('sales')
      .select('*, customers(*)')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data || [];
  },

  // Fetch single sale with full dynamic_fields on demand (for editing or opening Doc Receipt)
  getSaleById: async (id: number) => {
    const { data, error } = await supabase
      .from('sales')
      .select('*, customers(*)')
      .eq('id', id)
      .single();
    if (error) throw error;
    return data;
  },

  createSale: async (sale: any) => {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from('sales')
      .insert([{ ...sale, created_by: user?.id }])
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  updateSale: async (id: number, sale: any) => {
    const { id: _, customers, created_at, created_by, ...data } = sale;
    const { data: updated, error } = await supabase
      .from('sales')
      .update(data)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    await recalculateSaleStatus(id);
    return updated;
  },

  deleteSale: async (id: number) => {
    const { error } = await supabase
      .from('sales')
      .delete()
      .eq('id', id);
    if (error) throw error;
    return { success: true };
  },

  // --- Server-Side Quotation / Document PDFs ---
  generateDocumentPdf: async (id: number) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) {
      throw new Error('Please sign in to generate a PDF.');
    }

    const res = await fetch('/api/quotations/generate-pdf', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`
      },
      body: JSON.stringify({ id })
    });

    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload?.error || `Server PDF generation failed (HTTP ${res.status})`);
    }
    return payload as {
      quotationId: number;
      documentNumber: string;
      pdfPath: string;
      pdfDriveFileId: string;
      pdfVersion: number;
      pdfGeneratedAt: string;
      signedUrl: string;
      expiresIn: number;
      filename: string;
    };
  },

  getDocumentPdfUrl: async (id: number, generateIfMissing = false) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) {
      throw new Error('Please sign in to open this PDF.');
    }

    const params = new URLSearchParams({
      id: String(id),
      ...(generateIfMissing ? { generateIfMissing: 'true' } : {})
    });

    const res = await fetch(`/api/quotations/pdf-url?${params.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${session.access_token}`
      }
    });

    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload?.error || `Could not get signed PDF link (HTTP ${res.status})`);
    }
    return payload as {
      quotationId: number;
      documentNumber: string;
      pdfPath: string;
      pdfDriveFileId: string;
      pdfVersion: number;
      pdfGeneratedAt: string;
      signedUrl: string;
      expiresIn: number;
      filename: string;
    };
  },

  renderDraftPdfPreview: async (docData: any) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) {
      throw new Error('Please sign in to export a PDF.');
    }

    const { logoUrl, signatureDataUrl, ...safeDoc } = docData || {};
    const res = await fetch('/api/quotations/render-preview', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`
      },
      body: JSON.stringify(safeDoc)
    });

    if (!res.ok) {
      const payload = await res.json().catch(() => ({}));
      throw new Error(payload?.error || `Server PDF preview failed (HTTP ${res.status})`);
    }

    const blob = await res.blob();
    const filename = `${(docData?.documentNumber || 'document').replace(/[^A-Za-z0-9_-]+/g, '-')}.pdf`;
    return { blob, filename };
  },

  // --- Document Numbering (strictly database sequence; no random/client fallback) ---
  getNextDocumentNumber: async (mode: 'quotation' | 'invoice' | 'receipt') => {
    const { data, error } = await supabase.rpc('next_document_number', { p_mode: mode });
    if (error || !data) {
      throw new Error(
        `Could not allocate sequential ${mode} number from database: ${error?.message || 'RPC returned empty value'}. Ensure the Stage 2 numbering migration has been applied.`
      );
    }
    return data as string;
  },

  // --- Payments ---
  getPayments: async (saleId?: number) => {
    let query = supabase.from('payments').select('*').order('created_at', { ascending: false });
    if (saleId) {
      query = query.eq('sale_id', saleId);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  },

  createPayment: async (payment: any) => {
    const { data: { user } } = await supabase.auth.getUser();
    const receiptNum = payment.receipt_number || await api.getNextDocumentNumber('receipt');
    const payload = {
      ...payment,
      created_by: user?.id,
      receipt_number: receiptNum,
      payment_date: payment.payment_date || new Date().toISOString().split('T')[0],
      receipt_metadata: payment.receipt_metadata || {}
    };

    const { data, error } = await supabase
      .from('payments')
      .insert([payload])
      .select()
      .single();

    if (error) {
      // Graceful fallback if migration columns haven't been pushed yet
      const { payment_date, receipt_metadata, bank_account_id, ...basePayload } = payload;
      const { data: fbData, error: fbError } = await supabase
        .from('payments')
        .insert([basePayload])
        .select()
        .single();
      if (fbError) throw fbError;
      await recalculateSaleStatus(payment.sale_id);
      return fbData;
    }

    await recalculateSaleStatus(payment.sale_id);

    return data;
  },

  syncReceiptPayment: async (saleId: number, paymentData: { amount: number; receipt_number: string; payment_method?: string; transaction_id?: string }) => {
    const { data: { user } } = await supabase.auth.getUser();
    
    // Check if payment with this receipt_number or linked to this sale_id already exists
    const { data: existingList } = await supabase
      .from('payments')
      .select('*')
      .eq('sale_id', saleId);

    const existing = existingList?.find((p: any) => p.receipt_number === paymentData.receipt_number) || existingList?.[0];

    let result;
    if (existing) {
      const { data, error } = await supabase
        .from('payments')
        .update({
          amount: paymentData.amount,
          receipt_number: paymentData.receipt_number,
          payment_method: paymentData.payment_method || existing.payment_method || 'Bank Transfer',
          transaction_id: paymentData.transaction_id || existing.transaction_id || '',
          status: 'Completed'
        })
        .eq('id', existing.id)
        .select()
        .single();
      if (error) throw error;
      result = data;
    } else {
      const { data, error } = await supabase
        .from('payments')
        .insert([{
          sale_id: saleId,
          amount: paymentData.amount,
          receipt_number: paymentData.receipt_number,
          payment_method: paymentData.payment_method || 'Bank Transfer',
          transaction_id: paymentData.transaction_id || '',
          status: 'Completed',
          created_by: user?.id
        }])
        .select()
        .single();
      if (error) throw error;
      result = data;
    }

    await recalculateSaleStatus(saleId);

    return result;
  },

  updatePayment: async (id: number, payment: any) => {
    const { id: _, created_at, created_by, ...data } = payment;
    const { data: updatedPayment, error } = await supabase
      .from('payments')
      .update(data)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      const { payment_date, receipt_metadata, bank_account_id, ...baseData } = data;
      const { data: fbUpdated, error: fbError } = await supabase
        .from('payments')
        .update(baseData)
        .eq('id', id)
        .select()
        .single();
      if (fbError) throw fbError;
      await recalculateSaleStatus(fbUpdated.sale_id);
      return fbUpdated;
    }

    await recalculateSaleStatus(updatedPayment.sale_id);

    return updatedPayment;
  },

  deletePayment: async (id: number, saleId?: number) => {
    const { error } = await supabase
      .from('payments')
      .delete()
      .eq('id', id);
    if (error) throw error;
    if (saleId) {
      await recalculateSaleStatus(saleId);
    }
    return { success: true };
  },

  // --- Liabilities ---
  getLiabilities: async () => {
    const { data, error } = await supabase
      .from('liabilities')
      .select('*')
      .order('due_date', { ascending: true });
    if (error) throw error;
    return data || [];
  },

  createLiability: async (liability: any) => {
    const { data: { user } } = await supabase.auth.getUser();
    const today = new Date().toISOString().split('T')[0];
    const enriched = {
      ...liability,
      is_loan_repayment: liability.category === 'Loan Repayments',
      paid_date: liability.status === 'Paid' ? (liability.paid_date || today) : null,
      created_by: user?.id
    };

    const { data, error } = await supabase
      .from('liabilities')
      .insert([enriched])
      .select()
      .single();

    if (error) {
      // Fallback to base schema columns if accounting migration hasn't been run yet
      const basePayload = {
        title: liability.title,
        category: liability.category,
        amount: liability.amount,
        due_date: liability.due_date,
        status: liability.status || 'Pending',
        notes: liability.notes || '',
        created_by: user?.id
      };
      const { data: fbData, error: fbError } = await supabase
        .from('liabilities')
        .insert([basePayload])
        .select()
        .single();
      if (fbError) throw fbError;
      return fbData;
    }
    return data;
  },

  updateLiability: async (id: number, liability: any) => {
    const { id: _, created_at, created_by, ...data } = liability;
    const today = new Date().toISOString().split('T')[0];
    const enriched = {
      ...data,
      updated_at: new Date().toISOString(),
      ...(data.category !== undefined ? { is_loan_repayment: data.category === 'Loan Repayments' } : {}),
      ...(data.status === 'Paid' ? { paid_date: data.paid_date || today } : data.status === 'Pending' ? { paid_date: null } : {})
    };

    const { data: updated, error } = await supabase
      .from('liabilities')
      .update(enriched)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      const basePayload: any = {
        updated_at: new Date().toISOString()
      };
      if (data.title !== undefined) basePayload.title = data.title;
      if (data.category !== undefined) basePayload.category = data.category;
      if (data.amount !== undefined) basePayload.amount = data.amount;
      if (data.due_date !== undefined) basePayload.due_date = data.due_date;
      if (data.status !== undefined) basePayload.status = data.status;
      if (data.notes !== undefined) basePayload.notes = data.notes;

      const { data: fbUpdated, error: fbError } = await supabase
        .from('liabilities')
        .update(basePayload)
        .eq('id', id)
        .select()
        .single();
      if (fbError) throw fbError;
      return fbUpdated;
    }
    return updated;
  },

  deleteLiability: async (id: number) => {
    const { error } = await supabase
      .from('liabilities')
      .delete()
      .eq('id', id);
    if (error) throw error;
  },

  // --- Sales CRM ---
  getLeads: async (employeeId?: string) => {
    let query = supabase.from('leads').select('*').order('created_at', { ascending: false });
    if (employeeId) {
      query = query.eq('created_by', employeeId);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data;
  },
  
  getLead: async (id: number) => {
    const { data, error } = await supabase
      .from('leads')
      .select('*')
      .eq('id', id)
      .single();
    if (error) throw error;
    return data;
  },

  createLead: async (lead: any) => {
    const { data: session } = await supabase.auth.getSession();
    const userId = session?.session?.user?.id;
    const { data, error } = await supabase
      .from('leads')
      .insert([{ ...lead, created_by: userId }])
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  updateLead: async (id: number, lead: any) => {
    const { id: _, created_at, created_by, ...data } = lead;
    const { data: updated, error } = await supabase
      .from('leads')
      .update(data)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return updated;
  },

  deleteLead: async (id: number) => {
    const { error } = await supabase
      .from('leads')
      .delete()
      .eq('id', id);
    if (error) throw error;
  },

  getSalesActivities: async (leadId?: number, employeeId?: string) => {
    let query = supabase.from('sales_activities').select('*, leads(*)').order('created_at', { ascending: false });
    if (leadId) {
      query = query.eq('lead_id', leadId);
    }
    if (employeeId) {
      query = query.eq('created_by', employeeId);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data;
  },

  createSalesActivity: async (activity: any) => {
    const { data: session } = await supabase.auth.getSession();
    const userId = session?.session?.user?.id;
    const { data, error } = await supabase
      .from('sales_activities')
      .insert([{ ...activity, created_by: userId }])
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  getSalesFollowups: async (leadId?: number, employeeId?: string) => {
    let query = supabase.from('sales_followups').select('*, leads(*)').order('date', { ascending: true });
    if (leadId) {
      query = query.eq('lead_id', leadId);
    }
    if (employeeId) {
      query = query.eq('created_by', employeeId);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data;
  },

  createSalesFollowup: async (followup: any) => {
    const { data: session } = await supabase.auth.getSession();
    const userId = session?.session?.user?.id;
    const { data, error } = await supabase
      .from('sales_followups')
      .insert([{ ...followup, created_by: userId }])
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  updateSalesFollowup: async (id: number, followup: any) => {
    const { id: _, created_at, created_by, leads, ...data } = followup;
    const { data: updated, error } = await supabase
      .from('sales_followups')
      .update(data)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return updated;
  },

  // --- Investors / Capital ---
  getInvestors: async () => {
    const { data, error } = await supabase
      .from('investors')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data || [];
  },

  createInvestor: async (investor: any) => {
    const { data, error } = await supabase
      .from('investors')
      .insert([investor])
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  updateInvestor: async (id: string, updates: any) => {
    const { data, error } = await supabase
      .from('investors')
      .update(updates)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  deleteInvestor: async (id: string) => {
    const { error } = await supabase
      .from('investors')
      .delete()
      .eq('id', id);
    if (error) throw error;
    return { success: true };
  },

  getCapitalTransactions: async () => {
    const { data, error } = await supabase
      .from('capital_transactions')
      .select('*, investors(*)')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data || [];
  },

  createInvestment: async (investment: any) => {
    const { data: { user } } = await supabase.auth.getUser();
    const { addLiability, due_date, ...capitalData } = investment;

    let { data, error } = await supabase
      .from('capital_transactions')
      .insert([{ ...capitalData, created_by: user?.id }])
      .select('*, investors(*)')
      .single();

    if (error && 'bank_account_id' in capitalData) {
      const { bank_account_id, ...fallbackCapital } = capitalData;
      const fb = await supabase
        .from('capital_transactions')
        .insert([{ ...fallbackCapital, created_by: user?.id }])
        .select('*, investors(*)')
        .single();
      data = fb.data;
      error = fb.error;
    }

    if (error) throw error;

    // If it's a loan or requires repayment, create a liability
    if (addLiability) {
      await supabase.from('liabilities').insert([{
        title: `Loan from ${data.investors?.name || 'Investor'}`,
        category: 'Loan Repayments',
        amount: data.amount,
        due_date: investment.due_date || new Date().toISOString().split('T')[0],
        status: 'Pending',
        notes: `Linked to Capital Transaction #${data.id}`,
        created_by: user?.id
      }]);
    }

    return data;
  },

  updateCapitalTransaction: async (id: number, updates: any) => {
    const { data, error } = await supabase
      .from('capital_transactions')
      .update(updates)
      .eq('id', id)
      .select('*, investors(*)')
      .single();
    if (error) throw error;
    return data;
  },

  deleteCapitalTransaction: async (id: number) => {
    const { error } = await supabase
      .from('capital_transactions')
      .delete()
      .eq('id', id);
    if (error) throw error;
    return { success: true };
  },

  // --- Company Vendors, Vendor Bills & Vendor Payments ---
  uploadVendorBill: async (file: File) => {
    const fileExt = file.name.split('.').pop();
    const fileName = `vendor-bills/${Math.random().toString(36).substring(2)}-${Date.now()}.${fileExt}`;

    const { error: uploadError } = await supabase.storage
      .from('expense-attachments')
      .upload(fileName, file);

    if (uploadError) throw uploadError;

    const { data } = supabase.storage
      .from('expense-attachments')
      .getPublicUrl(fileName);

    return { url: data.publicUrl };
  },

  getVendors: async () => {
    const { data, error } = await supabase
      .from('vendors')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data || [];
  },

  createVendor: async (vendor: any) => {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from('vendors')
      .insert([{ ...vendor, created_by: user?.id }])
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  updateVendor: async (id: string, updates: any) => {
    const { id: _, created_at, created_by, ...data } = updates;
    const { data: updated, error } = await supabase
      .from('vendors')
      .update(data)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return updated;
  },

  deleteVendor: async (id: string) => {
    const { error } = await supabase
      .from('vendors')
      .delete()
      .eq('id', id);
    if (error) throw error;
    return { success: true };
  },

  getVendorBills: async (vendorId?: string) => {
    let query = supabase
      .from('vendor_bills')
      .select('*, vendors(*)')
      .order('bill_date', { ascending: false });
    if (vendorId) {
      query = query.eq('vendor_id', vendorId);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  },

  createVendorBill: async (bill: any) => {
    const { data: { user } } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from('vendor_bills')
      .insert([{ ...bill, created_by: user?.id }])
      .select('*, vendors(*)')
      .single();
    if (error) throw error;
    return data;
  },

  updateVendorBill: async (id: number, updates: any) => {
    const { id: _, vendors, created_at, created_by, ...data } = updates;
    const { data: updated, error } = await supabase
      .from('vendor_bills')
      .update({ ...data, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*, vendors(*)')
      .single();
    if (error) throw error;
    if (updated?.status !== 'Cancelled') {
      await recalculateVendorBillStatus(id);
    }
    return updated;
  },

  deleteVendorBill: async (id: number) => {
    const { error } = await supabase
      .from('vendor_bills')
      .delete()
      .eq('id', id);
    if (error) throw error;
    return { success: true };
  },

  getVendorPayments: async (vendorId?: string) => {
    let query = supabase
      .from('vendor_payments')
      .select('*, vendors(*), vendor_bills(*)')
      .order('payment_date', { ascending: false });
    if (vendorId) {
      query = query.eq('vendor_id', vendorId);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  },

  createVendorPayment: async (payment: any) => {
    const { data: { user } } = await supabase.auth.getUser();
    const payload = {
      ...payment,
      bill_id: payment.bill_id || null,
      payment_date: payment.payment_date || new Date().toISOString().split('T')[0],
      created_by: user?.id
    };
    const { data, error } = await supabase
      .from('vendor_payments')
      .insert([payload])
      .select('*, vendors(*), vendor_bills(*)')
      .single();
    if (error) throw error;
    if (data.bill_id) {
      await recalculateVendorBillStatus(data.bill_id);
    }
    return data;
  },

  updateVendorPayment: async (id: number, updates: any, previousBillId?: number | null) => {
    const { id: _, vendors, vendor_bills, created_at, created_by, ...data } = updates;
    const payload = {
      ...data,
      bill_id: data.bill_id || null
    };
    const { data: updated, error } = await supabase
      .from('vendor_payments')
      .update(payload)
      .eq('id', id)
      .select('*, vendors(*), vendor_bills(*)')
      .single();
    if (error) throw error;
    if (previousBillId && previousBillId !== updated.bill_id) {
      await recalculateVendorBillStatus(previousBillId);
    }
    if (updated.bill_id) {
      await recalculateVendorBillStatus(updated.bill_id);
    }
    return updated;
  },

  deleteVendorPayment: async (id: number, billId?: number | null) => {
    const { error } = await supabase
      .from('vendor_payments')
      .delete()
      .eq('id', id);
    if (error) throw error;
    if (billId) {
      await recalculateVendorBillStatus(billId);
    }
    return { success: true };
  }
};
