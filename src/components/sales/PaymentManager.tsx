import React, { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/api';
import { format } from 'date-fns';
import { CreditCard, Receipt, PlusCircle, X, Edit, Loader2 } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { toast } from 'react-hot-toast';
import { isUnconvertedQuotation } from '../../utils/accounting';

const PAYMENT_METHODS = ['UPI', 'Cash', 'Bank Transfer', 'Razorpay', 'Card', 'Other'];

interface PaymentManagerProps {
  defaultSaleId?: number | null;
  onOpenDocReceipt?: (docData: any) => void;
}

const PaymentManager: React.FC<PaymentManagerProps> = ({ defaultSaleId, onOpenDocReceipt }) => {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(!!defaultSaleId);
  const [selectedSaleId, setSelectedSaleId] = useState<number | ''>(defaultSaleId || '');
  const [editingPaymentId, setEditingPaymentId] = useState<number | null>(null);
  const [openingReceiptId, setOpeningReceiptId] = useState<number | null>(null);

  const { register, handleSubmit, reset, watch, setValue } = useForm({
    defaultValues: {
      sale_id: defaultSaleId ? String(defaultSaleId) : '',
      amount: '',
      payment_method: 'UPI',
      transaction_id: ''
    }
  });

  const watchedSaleId = watch('sale_id');

  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: api.getSettings });
  const { data: sales = [], isLoading: salesLoading } = useQuery({ queryKey: ['sales'], queryFn: api.getSales });
  const { data: allPayments = [], isLoading: paymentsLoading } = useQuery({
    queryKey: ['payments'],
    queryFn: () => api.getPayments()
  });

  // Pre-index payments by sale_id (chronological ascending for installment numbering)
  const paymentsBySale = useMemo(() => {
    const map = new Map<number, any[]>();
    allPayments.forEach((p: any) => {
      if (p.status === 'Failed') return;
      const arr = map.get(p.sale_id) || [];
      arr.push(p);
      map.set(p.sale_id, arr);
    });
    map.forEach((arr, key) => {
      arr.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      map.set(key, arr);
    });
    return map;
  }, [allPayments]);

  const saleMap = useMemo(() => {
    const map = new Map<number, any>();
    sales.forEach((s: any) => map.set(s.id, s));
    return map;
  }, [sales]);

  const displayedPayments = useMemo(() => {
    if (!selectedSaleId) return allPayments;
    return allPayments.filter((p: any) => p.sale_id === selectedSaleId);
  }, [allPayments, selectedSaleId]);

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

  const mutation = useMutation({
    mutationFn: (data: any) => {
      if (editingPaymentId) {
        return api.updatePayment(editingPaymentId, data);
      }
      return api.createPayment(data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      toast.success(editingPaymentId ? 'Payment updated successfully!' : 'Payment recorded successfully!');
      setShowForm(false);
      setEditingPaymentId(null);
      reset({ sale_id: selectedSaleId ? String(selectedSaleId) : '', amount: '', payment_method: 'UPI', transaction_id: '' });
    },
    onError: (err: any) => {
      toast.error('Error saving payment: ' + err.message);
    }
  });

  const onSubmit = (data: any) => {
    mutation.mutate({
      ...data,
      sale_id: Number(data.sale_id),
      amount: Number(data.amount) || 0
    });
  };

  const handleEditPayment = (payment: any) => {
    setEditingPaymentId(payment.id);
    reset({
      sale_id: String(payment.sale_id),
      amount: String(payment.amount),
      payment_method: payment.payment_method || 'UPI',
      transaction_id: payment.transaction_id || ''
    });
    setShowForm(true);
  };

  const handleOpenDocReceipt = async (payment: any) => {
    try {
      setOpeningReceiptId(payment.id);
      const baseSale = saleMap.get(payment.sale_id);
      const fullSale = baseSale?.dynamic_fields ? baseSale : await api.getSaleById(payment.sale_id);
      const df = fullSale?.dynamic_fields || {};
      const fullDoc = df.fullDocData || {};

      const salePayments = paymentsBySale.get(payment.sale_id) || [payment];
      const installmentIndex = Math.max(
        0,
        salePayments.findIndex((p: any) => p.id === payment.id)
      );
      const totalInstallments = salePayments.length;
      const paidUpToThis = salePayments
        .slice(0, installmentIndex + 1)
        .reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);

      const invoiceTotal = Number(fullSale?.final_amount) || Number(payment.amount) || 0;
      const balanceRemaining = Math.max(0, invoiceTotal - paidUpToThis);
      const paymentAmount = Number(payment.amount) || 0;
      const isPartialPayment = paymentAmount < invoiceTotal || totalInstallments > 1 || balanceRemaining > 0;
      const invoiceNumber = df.documentNumber || fullSale?.project_name || `SALE-${fullSale?.id || payment.sale_id}`;
      const installmentLabel = isPartialPayment
        ? `Installment #${installmentIndex + 1}${totalInstallments > 1 ? ` of ${totalInstallments}` : ''}`
        : 'Full Settlement';

      const docReceiptData: any = {
        id: undefined,
        isPaymentReceiptView: true,
        mode: 'receipt',
        documentNumber: payment.receipt_number || `REC-FUT-${payment.id}`,
        issueDate: payment.created_at ? payment.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
        dueDate: payment.created_at ? payment.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
        customerId: fullSale?.customer_id || null,
        customerName: fullSale?.customers?.name || fullDoc.customerName || df.customerName || 'Contact not recorded',
        customerCompany: fullSale?.customers?.company || fullDoc.customerCompany || df.customerCompany || '',
        customerAddress:
          fullSale?.customers?.dynamic_fields?.address ||
          fullDoc.customerAddress ||
          df.customerAddress ||
          df.venue ||
          'Mumbai, Maharashtra',
        customerEmail: fullSale?.customers?.email || fullDoc.customerEmail || df.customerEmail || '',
        customerPhone: fullSale?.customers?.phone || fullDoc.customerPhone || df.customerPhone || '',
        customerGst: fullSale?.customers?.gst || fullDoc.customerGst || df.customerGst || '',
        venue: fullDoc.venue || df.venue || 'Mumbai, Maharashtra',
        bookingRef: payment.transaction_id || invoiceNumber,
        items: [
          {
            id: `pmt_${payment.id}`,
            name: `${isPartialPayment ? 'Partial Payment Received' : 'Payment Received'} — ${fullSale?.service_product || 'Services'} (Ref: ${invoiceNumber})`,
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
        companyName: settings?.companyName || fullDoc.companyName || 'Futurr Innovations and Research',
        companyTagline: settings?.tagline || fullDoc.companyTagline || 'Advanced Humanoid & Quadruped Robotics, High-Tech Stage Deployments & Automation',
        companyAddress: settings?.companyAddress || fullDoc.companyAddress || '',
        brandPreset: fullDoc.brandPreset || 'Neo-Core',
        badgeBg: fullDoc.badgeBg || 'dark',
        signatoryName: fullDoc.signatoryName || 'Albin - Operations Lead',
        signatoryDesignation: fullDoc.signatoryDesignation || 'Authorized Signatory, Futurr Innovations and Research',
        signatureDataUrl: settings?.signature,
        termsAndConditions: `Payment received with thanks against Invoice ${invoiceNumber}. Official payment receipt generated electronically.`,
        bankDetails: fullDoc.bankDetails || {
          bankName: settings?.bank_name || 'HDFC Bank Ltd',
          accountNumber: settings?.bank_account || '50200088921044',
          ifsc: settings?.bank_ifsc || 'HDFC0001234',
          accountHolder: settings?.companyName || 'Futurr Innovations and Research',
          upiId: settings?.bank_upi || 'futurr@upi'
        }
      };

      if (onOpenDocReceipt) {
        onOpenDocReceipt(docReceiptData);
      } else {
        toast.success(`Opening Receipt #${docReceiptData.documentNumber}`);
      }
    } catch (err: any) {
      toast.error('Failed to open receipt: ' + (err?.message || 'Unknown error'));
    } finally {
      setOpeningReceiptId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <CreditCard className="text-indigo-600" /> Payments &amp; Receipts
          </h2>
          <p className="text-slate-500 text-sm mt-1">Record partial or full payments and generate accurate installment receipts.</p>
        </div>
        <button
          onClick={() => {
            if (showForm) {
              setShowForm(false);
              setEditingPaymentId(null);
              reset({ sale_id: selectedSaleId ? String(selectedSaleId) : '', amount: '', payment_method: 'UPI', transaction_id: '' });
            } else {
              setShowForm(true);
            }
          }}
          className="bg-indigo-600 text-white px-5 py-2.5 rounded-xl font-bold flex items-center gap-2 hover:bg-indigo-700 transition-colors shadow-lg shadow-indigo-200"
        >
          {showForm ? <><X size={20} /> Close Form</> : <><PlusCircle size={20} /> Record Payment</>}
        </button>
      </div>

      {showForm && (
        <div className="bg-white p-6 md:p-8 rounded-3xl border border-slate-200 shadow-sm animate-in fade-in slide-in-from-top-4">
          <h3 className="text-lg font-bold text-slate-800 mb-6 border-b border-slate-100 pb-4">
            {editingPaymentId ? 'Edit Payment' : 'Record New Payment'}
          </h3>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <label className="text-sm font-bold text-slate-700">Select Invoice / Sale *</label>
                <select {...register('sale_id', { required: true })} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500/20">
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
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-bold text-slate-700">Amount Received (₹) *</label>
                  {selectedFormSale && selectedFormRemaining > 0 && !editingPaymentId && (
                    <button
                      type="button"
                      onClick={() => setValue('amount', String(selectedFormRemaining))}
                      className="text-xs font-bold text-indigo-600 hover:text-indigo-800 hover:underline"
                    >
                      Fill Remaining (₹{selectedFormRemaining.toLocaleString('en-IN')})
                    </button>
                  )}
                </div>
                <input type="number" step="0.01" {...register('amount', { required: true })} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500/20 font-bold" />
                {selectedFormSale && (
                  <p className="text-xs text-slate-500">
                    Invoice Total: ₹{(selectedFormSale.final_amount || 0).toLocaleString('en-IN')} • Already Paid: ₹{selectedFormPaid.toLocaleString('en-IN')} • Remaining: <span className="font-bold text-amber-600">₹{selectedFormRemaining.toLocaleString('en-IN')}</span>
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold text-slate-700">Payment Method *</label>
                <select {...register('payment_method', { required: true })} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500/20">
                  {PAYMENT_METHODS.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold text-slate-700">Transaction ID / Ref (Optional)</label>
                <input {...register('transaction_id')} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500/20" />
              </div>
            </div>

            <div className="flex justify-end pt-4 gap-3">
              {editingPaymentId && (
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false);
                    setEditingPaymentId(null);
                    reset({ sale_id: selectedSaleId ? String(selectedSaleId) : '', amount: '', payment_method: 'UPI', transaction_id: '' });
                  }}
                  className="px-6 py-3 rounded-xl font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors"
                >
                  Cancel
                </button>
              )}
              <button type="submit" disabled={mutation.isPending} className="bg-indigo-600 text-white px-8 py-3 rounded-xl font-bold flex items-center gap-2 hover:bg-indigo-700 transition-colors">
                {mutation.isPending ? 'Processing...' : (editingPaymentId ? 'Update Payment' : 'Record Payment & Generate Receipt')}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 bg-slate-50 flex flex-wrap items-center gap-4">
          <div className="text-sm font-bold text-slate-600">Filter by Sale:</div>
          <select
            value={selectedSaleId}
            onChange={(e) => setSelectedSaleId(e.target.value ? Number(e.target.value) : '')}
            className="flex-1 max-w-md px-4 py-2 bg-white border border-slate-200 rounded-lg outline-none text-sm"
          >
            <option value="">All Payments ({allPayments.length})</option>
            {sales.map((s: any) => (
              <option key={s.id} value={s.id}>
                {s.project_name ? `[${s.project_name}] ` : ''}{s.customers?.name} - {s.service_product}
              </option>
            ))}
          </select>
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
                  <th className="text-left text-xs font-bold text-slate-500 uppercase p-4 pl-8">Method</th>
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
                      <td className="p-4 text-sm text-slate-600">{format(new Date(payment.created_at), 'dd MMM yyyy')}</td>
                      <td className="p-4">
                        <div className="font-bold text-slate-800">{sale?.customers?.name || 'Customer'}</div>
                        <div className="text-xs text-slate-500">
                          {sale?.project_name ? <span className="font-mono font-semibold text-slate-700">{sale.project_name} • </span> : null}
                          {sale?.service_product}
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
                      <td className="p-4 pl-8">
                        <div className="text-sm font-bold text-slate-700">{payment.payment_method}</div>
                        {payment.transaction_id && <div className="text-xs text-slate-500">Ref: {payment.transaction_id}</div>}
                      </td>
                      <td className="p-4 text-right space-x-2">
                        <button
                          onClick={() => handleEditPayment(payment)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-amber-50 text-amber-600 hover:bg-amber-100 rounded-lg text-sm font-bold transition-colors"
                        >
                          <Edit size={14} /> Edit
                        </button>
                        <button
                          disabled={openingReceiptId === payment.id}
                          onClick={() => handleOpenDocReceipt(payment)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-purple-50 text-purple-700 hover:bg-purple-100 border border-purple-200/80 rounded-lg text-xs sm:text-sm font-bold transition-colors shadow-xs disabled:opacity-50"
                          title="Open official payment receipt in Document Studio"
                        >
                          {openingReceiptId === payment.id ? <Loader2 size={14} className="animate-spin" /> : <Receipt size={14} />}
                          Doc Receipt
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {displayedPayments.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-500">No payments found.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default PaymentManager;
