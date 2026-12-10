import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/api';
import { format } from 'date-fns';
import {
  CreditCard,
  Receipt,
  PlusCircle,
  X,
  Edit,
  Trash2,
  Loader2,
  Download,
  Printer,
  Search,
  RefreshCw
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import { toast } from 'react-hot-toast';
import { getPaymentEffectiveDate, isUnconvertedQuotation } from '../../utils/accounting';
import DocumentA4Preview from '../document-studio/DocumentA4Preview';
import { DocumentData } from '../document-studio/types';
import { exportA4PDF, triggerA4Print } from '../document-studio/utils/pdfExport';

const PAYMENT_METHODS = ['UPI', 'Cash', 'Bank Transfer', 'Razorpay', 'Card', 'Cheque', 'Other'];

interface PaymentManagerProps {
  defaultSaleId?: number | null;
}

const PaymentManager: React.FC<PaymentManagerProps> = ({ defaultSaleId }) => {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(!!defaultSaleId);
  const [selectedSaleId, setSelectedSaleId] = useState<number | ''>(defaultSaleId || '');
  const [searchTerm, setSearchTerm] = useState('');
  const [editingPaymentId, setEditingPaymentId] = useState<number | null>(null);
  const [previewReceiptDoc, setPreviewReceiptDoc] = useState<{ payment: any; docData: DocumentData } | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  const todayStr = new Date().toISOString().split('T')[0];

  const { register, handleSubmit, reset, watch, setValue } = useForm({
    defaultValues: {
      sale_id: defaultSaleId ? String(defaultSaleId) : '',
      receipt_number: '',
      payment_date: todayStr,
      amount: '',
      payment_method: 'UPI',
      transaction_id: '',
      bankAccountId: '',
      customerName: '',
      customerCompany: '',
      customerAddress: '',
      customerGst: '',
      eventDate: '',
      venue: '',
      notes: ''
    }
  });

  const watchedSaleId = watch('sale_id');

  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: api.getSettings });
  const { data: sales = [], isLoading: salesLoading } = useQuery({ queryKey: ['sales'], queryFn: api.getSales });
  const { data: allPayments = [], isLoading: paymentsLoading } = useQuery({
    queryKey: ['payments'],
    queryFn: () => api.getPayments()
  });

  const bankAccounts: any[] = useMemo(() => {
    if (Array.isArray(settings?.bank_accounts) && settings.bank_accounts.length > 0) {
      return settings.bank_accounts;
    }
    return [
      {
        id: 'bank_primary',
        bankName: settings?.bank_name || 'HDFC Bank Ltd',
        accountNumber: settings?.bank_account || '',
        ifsc: settings?.bank_ifsc || '',
        accountHolder: settings?.companyName || 'Futurr Innovations and Research',
        upiId: settings?.bank_upi || '',
        label: 'Primary Account',
        isDefault: true
      }
    ];
  }, [settings]);

  // Pre-index payments by sale_id (chronological ascending for installment order)
  const paymentsBySale = useMemo(() => {
    const map = new Map<number, any[]>();
    allPayments.forEach((p: any) => {
      if (p.status === 'Failed') return;
      const arr = map.get(p.sale_id) || [];
      arr.push(p);
      map.set(p.sale_id, arr);
    });
    map.forEach((arr, key) => {
      arr.sort((a, b) => getPaymentEffectiveDate(a).getTime() - getPaymentEffectiveDate(b).getTime());
      map.set(key, arr);
    });
    return map;
  }, [allPayments]);

  const saleMap = useMemo(() => {
    const map = new Map<number, any>();
    sales.forEach((s: any) => map.set(s.id, s));
    return map;
  }, [sales]);

  const billableSales = useMemo(
    () => sales.filter((s: any) => !isUnconvertedQuotation(s) || s.id === Number(watchedSaleId)),
    [sales, watchedSaleId]
  );

  const selectedFormSale = watchedSaleId ? saleMap.get(Number(watchedSaleId)) : null;
  const selectedFormPaid = useMemo(() => {
    if (!selectedFormSale) return 0;
    return (paymentsBySale.get(selectedFormSale.id) || []).reduce(
      (sum: number, p: any) => sum + (Number(p.amount) || 0),
      0
    );
  }, [selectedFormSale, paymentsBySale]);
  const selectedFormRemaining = selectedFormSale
    ? Math.max(0, (Number(selectedFormSale.final_amount) || 0) - selectedFormPaid)
    : 0;

  // Shared helper to populate Receipt & Client fields from the selected Sale + Customer
  const syncFieldsFromSaleId = async (saleIdNum: number) => {
    const fullSale = await api.getSaleById(saleIdNum);
    if (!fullSale) return;
    const df = fullSale.dynamic_fields || {};
    const fullDoc = df.fullDocData || {};
    const defaultBank = bankAccounts.find((b: any) => b.isDefault) || bankAccounts[0];
    const itemsText =
      fullSale.service_product ||
      (Array.isArray(df.items) ? df.items.map((i: any) => i.name).filter(Boolean).join(', ') : '');

    setValue('customerName', fullSale.customers?.name || fullDoc.customerName || df.customerName || '');
    setValue('customerCompany', fullSale.customers?.company || fullDoc.customerCompany || df.customerCompany || '');
    setValue(
      'customerAddress',
      fullSale.customers?.dynamic_fields?.address ||
        df.customerAddress ||
        fullDoc.customerAddress ||
        df.venue ||
        ''
    );
    setValue('customerGst', fullSale.customers?.gst || df.customerGst || fullDoc.customerGst || '');
    setValue(
      'eventDate',
      df.dueDate || fullDoc.dueDate || df.deliveryDate || fullSale.created_at?.split('T')[0] || todayStr
    );
    setValue(
      'venue',
      df.venue ||
        fullDoc.venue ||
        fullSale.customers?.dynamic_fields?.address ||
        ''
    );
    setValue('notes', itemsText);
    if (defaultBank?.id && !watch('bankAccountId')) setValue('bankAccountId', defaultBank.id);
  };

  // Auto-populate receipt & client fields when choosing a Sale in Record New Payment mode
  useEffect(() => {
    if (!showForm || editingPaymentId || !watchedSaleId) return;
    let cancelled = false;

    const populateFromSale = async () => {
      try {
        await syncFieldsFromSaleId(Number(watchedSaleId));
        if (!cancelled && !watch('receipt_number')) {
          const nextRec = await api.getNextDocumentNumber('receipt');
          if (!cancelled) setValue('receipt_number', nextRec);
        }
      } catch {
        // Ignore silent prefill error
      }
    };

    populateFromSale();
    return () => {
      cancelled = true;
    };
  }, [watchedSaleId, showForm, editingPaymentId]);

  const displayedPayments = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allPayments.filter((p: any) => {
      if (selectedSaleId && p.sale_id !== selectedSaleId) return false;
      if (!q) return true;
      const sale = saleMap.get(p.sale_id);
      const meta = p.receipt_metadata || {};
      return (
        p.receipt_number?.toLowerCase().includes(q) ||
        p.transaction_id?.toLowerCase().includes(q) ||
        sale?.project_name?.toLowerCase().includes(q) ||
        sale?.customers?.name?.toLowerCase().includes(q) ||
        meta.customerName?.toLowerCase().includes(q) ||
        meta.customerCompany?.toLowerCase().includes(q) ||
        sale?.service_product?.toLowerCase().includes(q)
      );
    });
  }, [allPayments, selectedSaleId, searchTerm, saleMap]);

  const mutation = useMutation({
    mutationFn: (formData: any) => {
      const receipt_metadata = {
        customerName: formData.customerName?.trim() || '',
        customerCompany: formData.customerCompany?.trim() || '',
        customerAddress: formData.customerAddress?.trim() || '',
        customerGst: formData.customerGst?.trim() || '',
        eventDate: formData.eventDate || '',
        venue: formData.venue?.trim() || '',
        bankAccountId: formData.bankAccountId || '',
        notes: formData.notes?.trim() || ''
      };

      const payload = {
        sale_id: Number(formData.sale_id),
        receipt_number: formData.receipt_number?.trim() || undefined,
        payment_date: formData.payment_date || todayStr,
        amount: Number(formData.amount) || 0,
        payment_method: formData.payment_method,
        transaction_id: formData.transaction_id?.trim() || '',
        receipt_metadata
      };

      if (editingPaymentId) {
        return api.updatePayment(editingPaymentId, payload);
      }
      return api.createPayment(payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      queryClient.invalidateQueries({ queryKey: ['sales-documents'] });
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      toast.success(editingPaymentId ? 'Payment & receipt updated!' : 'Payment & receipt recorded!');
      handleCloseForm();
    },
    onError: (err: any) => {
      toast.error('Error saving payment: ' + err.message);
    }
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, saleId }: { id: number; saleId: number }) => api.deletePayment(id, saleId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      queryClient.invalidateQueries({ queryKey: ['sales-documents'] });
      toast.success('Payment receipt deleted and invoice balance recalculated');
    },
    onError: (err: any) => toast.error('Delete failed: ' + err.message)
  });

  const handleCloseForm = () => {
    setShowForm(false);
    setEditingPaymentId(null);
    reset({
      sale_id: selectedSaleId ? String(selectedSaleId) : '',
      receipt_number: '',
      payment_date: todayStr,
      amount: '',
      payment_method: 'UPI',
      transaction_id: '',
      bankAccountId: bankAccounts.find((b: any) => b.isDefault)?.id || bankAccounts[0]?.id || '',
      customerName: '',
      customerCompany: '',
      customerAddress: '',
      customerGst: '',
      eventDate: '',
      venue: '',
      notes: ''
    });
  };

  const handleOpenNewForm = async () => {
    setEditingPaymentId(null);
    const nextRec = await api.getNextDocumentNumber('receipt').catch(() => '');
    reset({
      sale_id: selectedSaleId ? String(selectedSaleId) : '',
      receipt_number: nextRec,
      payment_date: todayStr,
      amount: '',
      payment_method: 'UPI',
      transaction_id: '',
      bankAccountId: bankAccounts.find((b: any) => b.isDefault)?.id || bankAccounts[0]?.id || '',
      customerName: '',
      customerCompany: '',
      customerAddress: '',
      customerGst: '',
      eventDate: '',
      venue: '',
      notes: ''
    });
    setShowForm(true);
  };

  const handleEditPayment = async (payment: any) => {
    setEditingPaymentId(payment.id);
    const baseSale = saleMap.get(payment.sale_id);
    const fullSale = baseSale?.dynamic_fields ? baseSale : await api.getSaleById(payment.sale_id).catch(() => baseSale);
    const df = fullSale?.dynamic_fields || {};
    const fullDoc = df.fullDocData || {};
    const meta = payment.receipt_metadata || {};

    reset({
      sale_id: String(payment.sale_id),
      receipt_number: payment.receipt_number || '',
      payment_date: payment.payment_date || payment.created_at?.split('T')[0] || todayStr,
      amount: String(payment.amount ?? ''),
      payment_method: payment.payment_method || 'UPI',
      transaction_id: payment.transaction_id || '',
      bankAccountId: meta.bankAccountId || bankAccounts.find((b: any) => b.isDefault)?.id || '',
      customerName: meta.customerName || fullSale?.customers?.name || fullDoc.customerName || df.customerName || '',
      customerCompany: meta.customerCompany || fullSale?.customers?.company || fullDoc.customerCompany || df.customerCompany || '',
      customerAddress:
        meta.customerAddress ||
        fullSale?.customers?.dynamic_fields?.address ||
        fullDoc.customerAddress ||
        df.customerAddress ||
        df.venue ||
        '',
      customerGst: meta.customerGst || fullSale?.customers?.gst || fullDoc.customerGst || df.customerGst || '',
      eventDate: meta.eventDate || fullDoc.dueDate || df.dueDate || fullSale?.created_at?.split('T')[0] || '',
      venue: meta.venue || fullDoc.venue || df.venue || '',
      notes: meta.notes || fullSale?.service_product || ''
    });
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const buildReceiptDocumentData = async (payment: any): Promise<DocumentData> => {
    const baseSale = saleMap.get(payment.sale_id);
    const fullSale = baseSale?.dynamic_fields ? baseSale : await api.getSaleById(payment.sale_id).catch(() => baseSale);
    const df = fullSale?.dynamic_fields || {};
    const fullDoc = df.fullDocData || {};
    const meta = payment.receipt_metadata || {};

    const salePayments = paymentsBySale.get(payment.sale_id) || [payment];
    const installmentIndex = Math.max(0, salePayments.findIndex((p: any) => p.id === payment.id));
    const totalInstallments = salePayments.length;
    const paidUpToThis = salePayments
      .slice(0, installmentIndex + 1)
      .reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);

    const invoiceTotal = Number(fullSale?.final_amount) || Number(payment.amount) || 0;
    const balanceRemaining = Math.max(0, invoiceTotal - paidUpToThis);
    const paymentAmount = Number(payment.amount) || 0;
    const isPartialPayment = paymentAmount < invoiceTotal || totalInstallments > 1 || balanceRemaining > 0;
    const invoiceNumber = df.documentNumber || fullSale?.project_name || `INV-${fullSale?.id || payment.sale_id}`;
    const installmentLabel = isPartialPayment
      ? `Installment #${installmentIndex + 1}${totalInstallments > 1 ? ` of ${totalInstallments}` : ''}`
      : 'Full Settlement';

    const chosenBank =
      bankAccounts.find((b: any) => b.id === meta.bankAccountId) ||
      bankAccounts.find((b: any) => b.isDefault) ||
      bankAccounts[0];

    const customerAddress =
      meta.customerAddress ||
      fullSale?.customers?.dynamic_fields?.address ||
      fullDoc.customerAddress ||
      df.customerAddress ||
      '';

    const venue = meta.venue || fullDoc.venue || df.venue || customerAddress;
    const eventDate = meta.eventDate || fullDoc.dueDate || df.dueDate || payment.payment_date || payment.created_at?.split('T')[0] || todayStr;
    const particulars = meta.notes || fullSale?.service_product || 'Services';

    return {
      mode: 'receipt',
      documentNumber: payment.receipt_number || `REC-FUT-${payment.id}`,
      issueDate: payment.payment_date || payment.created_at?.split('T')[0] || todayStr,
      dueDate: eventDate,
      customerId: fullSale?.customer_id || null,
      customerName: meta.customerName || fullSale?.customers?.name || fullDoc.customerName || df.customerName || 'Client',
      customerCompany: meta.customerCompany || fullSale?.customers?.company || fullDoc.customerCompany || df.customerCompany || '',
      customerAddress,
      customerEmail: fullSale?.customers?.email || fullDoc.customerEmail || '',
      customerPhone: fullSale?.customers?.phone || fullDoc.customerPhone || '',
      customerGst: meta.customerGst || fullSale?.customers?.gst || fullDoc.customerGst || df.customerGst || '',
      venue,
      bookingRef: payment.transaction_id || invoiceNumber,
      items: [
        {
          id: `pmt_${payment.id}`,
          name: `${isPartialPayment ? 'Partial Payment Received' : 'Payment Received'} — ${particulars} (Against ${invoiceNumber})`,
          category: installmentLabel,
          quantity: 1,
          rate: paymentAmount,
          amount: paymentAmount
        }
      ],
      transportCharges: 0,
      discount: 0,
      gstType: 'exempt',
      gstRate: 0,
      paymentSummary: {
        isPartialPayment,
        invoiceNumber,
        invoiceTotal,
        paidThisReceipt: paymentAmount,
        totalPaidToDate: paidUpToThis,
        balanceRemaining,
        paymentMethod: payment.payment_method,
        transactionId: payment.transaction_id || '',
        installmentLabel
      },
      logoUrl: settings?.logo || '/logo.svg',
      companyName: settings?.companyName || 'Futurr Innovations and Research',
      companyTagline: settings?.tagline || 'Advanced Humanoid & Quadruped Robotics, High-Tech Stage Deployments & Automation',
      companyAddress: settings?.companyAddress || '',
      brandPreset: fullDoc.brandPreset || 'Neo-Core',
      badgeBg: fullDoc.badgeBg || 'dark',
      signatoryName: fullDoc.signatoryName || 'Albin - Operations Lead',
      signatoryDesignation: fullDoc.signatoryDesignation || 'Authorized Signatory, Futurr Innovations and Research',
      signatureDataUrl: settings?.signature,
      termsAndConditions: `Payment received with thanks against Invoice ${invoiceNumber}. Official payment receipt generated electronically.`,
      bankDetails: chosenBank
        ? {
            id: chosenBank.id,
            label: chosenBank.label,
            bankName: chosenBank.bankName,
            accountNumber: chosenBank.accountNumber,
            ifsc: chosenBank.ifsc,
            accountHolder: chosenBank.accountHolder,
            upiId: chosenBank.upiId
          }
        : {
            bankName: settings?.bank_name || 'HDFC Bank Ltd',
            accountNumber: settings?.bank_account || '',
            ifsc: settings?.bank_ifsc || '',
            accountHolder: settings?.companyName || 'Futurr Innovations and Research',
            upiId: settings?.bank_upi || ''
          }
    };
  };

  const handleOpenPreview = async (payment: any) => {
    const docData = await buildReceiptDocumentData(payment);
    setPreviewReceiptDoc({ payment, docData });
  };

  const handleDownloadPdf = async () => {
    if (!previewReceiptDoc) return;
    setIsExportingPdf(true);
    try {
      await exportA4PDF('document-a4-sheet', previewReceiptDoc.docData.documentNumber);
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <CreditCard className="text-indigo-600" /> Payments &amp; Receipts History
          </h2>
          <p className="text-slate-500 text-sm mt-1">
            Record payments, edit full client/event receipt details, and print or download A4 receipts.
          </p>
        </div>
        <button
          onClick={() => (showForm ? handleCloseForm() : handleOpenNewForm())}
          className="bg-indigo-600 text-white px-5 py-2.5 rounded-xl font-bold flex items-center gap-2 hover:bg-indigo-700 transition-colors shadow-lg shadow-indigo-200"
        >
          {showForm ? <><X size={20} /> Close Form</> : <><PlusCircle size={20} /> Record Payment</>}
        </button>
      </div>

      {showForm && (
        <div className="bg-white p-6 md:p-8 rounded-3xl border border-slate-200 shadow-sm animate-in fade-in slide-in-from-top-4">
          <h3 className="text-lg font-bold text-slate-800 mb-6 border-b border-slate-100 pb-4">
            {editingPaymentId ? 'Edit Payment & Receipt Details' : 'Record New Payment & Generate Receipt'}
          </h3>
          <form onSubmit={handleSubmit((data) => mutation.mutate(data))} className="space-y-6">
            {/* Core Payment Details */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <div className="space-y-1.5 md:col-span-2">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">Invoice / Sale *</label>
                <select
                  {...register('sale_id', { required: true })}
                  disabled={!!editingPaymentId}
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-70"
                >
                  <option value="">-- Choose Invoice / Sale --</option>
                  {billableSales.map((s: any) => {
                    const paid = (paymentsBySale.get(s.id) || []).reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);
                    const due = Math.max(0, (Number(s.final_amount) || 0) - paid);
                    const docRef = s.project_name ? `[${s.project_name}] ` : '';
                    return (
                      <option key={s.id} value={s.id}>
                        {docRef}{s.customers?.name || 'Customer'} - {s.service_product} (Total: ₹{(s.final_amount || 0).toLocaleString('en-IN')} | Due: ₹{due.toLocaleString('en-IN')})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">Receipt # *</label>
                <input
                  {...register('receipt_number', { required: true })}
                  placeholder="REC-FUT-0101"
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500/20 font-mono font-bold"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">Amount Received (₹) *</label>
                  {selectedFormSale && selectedFormRemaining > 0 && !editingPaymentId && (
                    <button
                      type="button"
                      onClick={() => setValue('amount', String(selectedFormRemaining))}
                      className="text-xs font-bold text-indigo-600 hover:underline"
                    >
                      Fill Due (₹{selectedFormRemaining.toLocaleString('en-IN')})
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  step="0.01"
                  {...register('amount', { required: true, min: 0.01 })}
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500/20 font-bold"
                />
                {selectedFormSale && (
                  <p className="text-[11px] text-slate-500">
                    Invoice: ₹{(selectedFormSale.final_amount || 0).toLocaleString('en-IN')} • Paid: ₹{selectedFormPaid.toLocaleString('en-IN')} • Due: <span className="font-bold text-amber-600">₹{selectedFormRemaining.toLocaleString('en-IN')}</span>
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">Payment / Issue Date *</label>
                <input
                  type="date"
                  {...register('payment_date', { required: true })}
                  className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">Payment Method *</label>
                <select {...register('payment_method', { required: true })} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500/20">
                  {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">Transaction ID / UTR</label>
                <input {...register('transaction_id')} placeholder="UTR / Ref No." className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500/20" />
              </div>

              <div className="space-y-1.5 md:col-span-2">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">Settlement Bank Account</label>
                <select {...register('bankAccountId')} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500/20">
                  {bankAccounts.map((acc: any) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.bankName} {acc.label ? `(${acc.label})` : ''} {acc.accountNumber ? `- ${acc.accountNumber}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Receipt & Client Details */}
            <div className="p-5 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-black text-slate-800">Receipt &amp; Client Details</h4>
                  <p className="text-xs text-slate-500">Auto-filled from the selected customer/invoice; edit any field to reflect accurately on the PDF receipt.</p>
                </div>
                {watchedSaleId && (
                  <button
                    type="button"
                    onClick={async () => {
                      await syncFieldsFromSaleId(Number(watchedSaleId));
                      toast.success('Synced client & event fields from Sale / Invoice');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold transition-colors self-start sm:self-auto"
                  >
                    <RefreshCw size={13} /> Sync from Sale / Invoice
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600">Customer / Organization Name</label>
                  <input {...register('customerName')} placeholder="Client name" className="w-full px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm outline-none" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600">Client Company / Department</label>
                  <input {...register('customerCompany')} placeholder="e.g. Operations / Events Dept" className="w-full px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm outline-none" />
                </div>
                <div className="space-y-1.5 md:col-span-2">
                  <label className="text-xs font-bold text-slate-600">Customer Billing Address</label>
                  <input {...register('customerAddress')} placeholder="Full billing address" className="w-full px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm outline-none" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600">Client GSTIN / Tax ID</label>
                  <input {...register('customerGst')} placeholder="e.g. 27AAAAA0000A1Z5 (Optional)" className="w-full px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm outline-none uppercase" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600">Event / Delivery Date</label>
                  <input type="date" {...register('eventDate')} className="w-full px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm outline-none" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600">Location / Venue</label>
                  <input {...register('venue')} placeholder="Event / delivery venue" className="w-full px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm outline-none" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600">Receipt Particulars / Description</label>
                  <input {...register('notes')} placeholder="Service / deployment description" className="w-full px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm outline-none" />
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2 gap-3">
              <button
                type="button"
                onClick={handleCloseForm}
                className="px-6 py-3 rounded-xl font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors"
              >
                Cancel
              </button>
              <button type="submit" disabled={mutation.isPending} className="bg-indigo-600 text-white px-8 py-3 rounded-xl font-bold flex items-center gap-2 hover:bg-indigo-700 transition-colors">
                {mutation.isPending ? 'Saving...' : editingPaymentId ? 'Update Payment & Receipt' : 'Save Payment & Receipt'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Receipts History Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-4">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input
              type="text"
              placeholder="Search receipt #, invoice #, customer..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-lg outline-none text-sm"
            />
          </div>
          <div className="flex items-center gap-3 flex-1 max-w-md">
            <span className="text-xs font-bold text-slate-500 uppercase shrink-0">Invoice:</span>
            <select
              value={selectedSaleId}
              onChange={(e) => setSelectedSaleId(e.target.value ? Number(e.target.value) : '')}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg outline-none text-sm"
            >
              <option value="">All Receipts ({allPayments.length})</option>
              {sales.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.project_name ? `[${s.project_name}] ` : ''}{s.customers?.name} - {s.service_product}
                </option>
              ))}
            </select>
          </div>
        </div>

        {(salesLoading || paymentsLoading) && allPayments.length === 0 ? (
          <div className="p-12 flex items-center justify-center gap-2 text-slate-400 text-sm font-semibold">
            <Loader2 className="animate-spin text-indigo-600" size={20} />
            Loading payments &amp; receipts...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-white border-b border-slate-200">
                <tr>
                  <th className="text-left text-xs font-bold text-slate-500 uppercase p-4">Receipt No.</th>
                  <th className="text-left text-xs font-bold text-slate-500 uppercase p-4">Date</th>
                  <th className="text-left text-xs font-bold text-slate-500 uppercase p-4">Invoice &amp; Customer</th>
                  <th className="text-right text-xs font-bold text-slate-500 uppercase p-4">Paid Amount</th>
                  <th className="text-left text-xs font-bold text-slate-500 uppercase p-4 pl-6">Method</th>
                  <th className="text-right text-xs font-bold text-slate-500 uppercase p-4">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedPayments.map((payment: any) => {
                  const sale = saleMap.get(payment.sale_id);
                  const salePayments = paymentsBySale.get(payment.sale_id) || [];
                  const idx = salePayments.findIndex((p: any) => p.id === payment.id);
                  const invoiceTotal = Number(sale?.final_amount) || 0;
                  const isPartial = (Number(payment.amount) || 0) < invoiceTotal || salePayments.length > 1;
                  const meta = payment.receipt_metadata || {};

                  return (
                    <tr key={payment.id} className="hover:bg-slate-50 transition-colors">
                      <td className="p-4">
                        <div className="font-mono font-bold text-indigo-600 text-sm">{payment.receipt_number}</div>
                        {salePayments.length > 0 && (
                          <span className={`inline-block mt-1 px-2 py-0.5 rounded text-[10px] font-bold ${
                            isPartial ? 'bg-amber-50 text-amber-700 border border-amber-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}>
                            {isPartial ? `Partial #${idx + 1} of ${salePayments.length}` : 'Full Settlement'}
                          </span>
                        )}
                      </td>
                      <td className="p-4 text-sm text-slate-600">
                        {format(getPaymentEffectiveDate(payment), 'dd MMM yyyy')}
                      </td>
                      <td className="p-4">
                        <div className="font-bold text-slate-800">{meta.customerName || sale?.customers?.name || 'Customer'}</div>
                        <div className="text-xs text-slate-500">
                          {sale?.project_name ? <span className="font-mono font-semibold text-slate-700">{sale.project_name} • </span> : null}
                          {meta.notes || sale?.service_product}
                        </div>
                      </td>
                      <td className="p-4 text-right">
                        <div className="text-sm font-black text-emerald-600">
                          ₹{(payment.amount || 0).toLocaleString('en-IN')}
                        </div>
                        {invoiceTotal > 0 && (
                          <div className="text-[11px] text-slate-400">
                            of ₹{invoiceTotal.toLocaleString('en-IN')}
                          </div>
                        )}
                      </td>
                      <td className="p-4 pl-6">
                        <div className="text-sm font-bold text-slate-700">{payment.payment_method}</div>
                        {payment.transaction_id && <div className="text-xs text-slate-500">Ref: {payment.transaction_id}</div>}
                      </td>
                      <td className="p-4 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          onClick={() => handleEditPayment(payment)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-amber-50 text-amber-700 hover:bg-amber-100 rounded-lg text-xs font-bold transition-colors"
                        >
                          <Edit size={13} /> Edit
                        </button>
                        <button
                          onClick={() => handleOpenPreview(payment)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-purple-50 text-purple-700 hover:bg-purple-100 border border-purple-200/80 rounded-lg text-xs font-bold transition-colors"
                        >
                          <Receipt size={13} /> Receipt PDF
                        </button>
                        <button
                          onClick={() => {
                            if (window.confirm(`Delete receipt ${payment.receipt_number}?`)) {
                              deleteMutation.mutate({ id: payment.id, saleId: payment.sale_id });
                            }
                          }}
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                          title="Delete payment receipt"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {displayedPayments.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-500">No payment receipts found.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Built-in A4 Receipt Preview & Export Modal */}
      {previewReceiptDoc && (
        <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-6">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl shadow-2xl w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden">
            <div className="px-4 sm:px-6 py-3.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 text-white shrink-0">
              <div className="flex items-center gap-2.5">
                <Receipt size={18} className="text-purple-400" />
                <span className="font-mono font-black text-sm">{previewReceiptDoc.docData.documentNumber}</span>
                <span className="text-xs text-slate-400">
                  ({previewReceiptDoc.docData.paymentSummary?.installmentLabel})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const pmt = previewReceiptDoc.payment;
                    setPreviewReceiptDoc(null);
                    handleEditPayment(pmt);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition-colors"
                >
                  <Edit size={13} /> Edit Details
                </button>
                <button
                  type="button"
                  onClick={triggerA4Print}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold transition-colors"
                >
                  <Printer size={13} /> Print
                </button>
                <button
                  type="button"
                  disabled={isExportingPdf}
                  onClick={handleDownloadPdf}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-black transition-colors disabled:opacity-50"
                >
                  <Download size={13} /> {isExportingPdf ? 'Exporting...' : 'Download PDF'}
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewReceiptDoc(null)}
                  className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-4 sm:p-6 bg-slate-800/95 flex justify-center">
              <DocumentA4Preview data={previewReceiptDoc.docData} scale={0.78} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PaymentManager;
