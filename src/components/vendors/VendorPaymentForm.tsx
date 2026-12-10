import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CheckCircle2, CreditCard, Landmark, X } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { api } from '../../api/api';
import { computeAccountBalances } from '../../utils/accounting';
import { BankAccount } from '../document-studio/types';

interface VendorPaymentFormProps {
  isOpen: boolean;
  onClose: () => void;
  defaultVendorId?: string;
  defaultBillId?: number | null;
  editingPayment?: any | null;
}

export const VendorPaymentForm: React.FC<VendorPaymentFormProps> = ({
  isOpen,
  onClose,
  defaultVendorId,
  defaultBillId,
  editingPayment
}) => {
  const queryClient = useQueryClient();

  const { data: vendors = [] } = useQuery({ queryKey: ['vendors'], queryFn: api.getVendors });
  const { data: bills = [] } = useQuery({ queryKey: ['vendor-bills'], queryFn: () => api.getVendorBills() });
  const { data: vendorPayments = [] } = useQuery({ queryKey: ['vendor-payments'], queryFn: () => api.getVendorPayments() });
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: api.getSettings });

  // Fetch cash-flow tables to show accurate live balance per company bank account
  const { data: payments = [] } = useQuery({ queryKey: ['payments'], queryFn: () => api.getPayments() });
  const { data: capital = [] } = useQuery({ queryKey: ['capital_transactions'], queryFn: api.getCapitalTransactions });
  const { data: teamExpenses = [] } = useQuery({ queryKey: ['team-expenses'], queryFn: () => api.getTeamExpenses() });
  const { data: liabilities = [] } = useQuery({ queryKey: ['liabilities'], queryFn: api.getLiabilities });
  const { data: allAdvances = [] } = useQuery({ queryKey: ['all-advances'], queryFn: api.getAllAdvances });

  const bankAccounts: BankAccount[] = useMemo(() => {
    if (Array.isArray(settings?.bank_accounts) && settings.bank_accounts.length > 0) {
      return settings.bank_accounts;
    }
    return [];
  }, [settings]);

  const accountBalances = useMemo(() => {
    return computeAccountBalances({
      bankAccounts,
      payments,
      capital,
      vendorPayments,
      teamExpenses,
      liabilities,
      allAdvances
    });
  }, [bankAccounts, payments, capital, vendorPayments, teamExpenses, liabilities, allAdvances]);

  const defaultBankId = useMemo(() => {
    return (bankAccounts.find((a) => a.isDefault) || bankAccounts[0])?.id || '';
  }, [bankAccounts]);

  const [vendorId, setVendorId] = useState(defaultVendorId || '');
  const [billId, setBillId] = useState<string>(defaultBillId ? String(defaultBillId) : '');
  const [bankAccountId, setBankAccountId] = useState(defaultBankId);
  const [amount, setAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().split('T')[0]);
  const [paymentMethod, setPaymentMethod] = useState('Bank Transfer');
  const [transactionId, setTransactionId] = useState('');
  const [notes, setNotes] = useState('');

  // Compute due balance per vendor bill
  const paidByBillMap = useMemo(() => {
    const map: Record<number, number> = {};
    vendorPayments.forEach((vp: any) => {
      if (editingPayment && vp.id === editingPayment.id) return;
      if (vp.bill_id) {
        map[vp.bill_id] = (map[vp.bill_id] || 0) + (Number(vp.amount) || 0);
      }
    });
    return map;
  }, [vendorPayments, editingPayment]);

  const vendorBillsForSelected = useMemo(() => {
    if (!vendorId) return [];
    return bills.filter((b: any) => b.vendor_id === vendorId && b.status !== 'Cancelled');
  }, [bills, vendorId]);

  const selectedVendor = useMemo(() => vendors.find((v: any) => v.id === vendorId), [vendors, vendorId]);
  const selectedAccountInfo = useMemo(
    () => accountBalances.find((a: any) => a.id === bankAccountId),
    [accountBalances, bankAccountId]
  );

  useEffect(() => {
    if (!isOpen) return;
    if (editingPayment) {
      setVendorId(editingPayment.vendor_id || '');
      setBillId(editingPayment.bill_id ? String(editingPayment.bill_id) : '');
      setBankAccountId(editingPayment.bank_account_id || defaultBankId);
      setAmount(String(editingPayment.amount || ''));
      setPaymentDate(editingPayment.payment_date || new Date().toISOString().split('T')[0]);
      setPaymentMethod(editingPayment.payment_method || 'Bank Transfer');
      setTransactionId(editingPayment.transaction_id || '');
      setNotes(editingPayment.notes || '');
    } else {
      const initialVendor = defaultVendorId || '';
      setVendorId(initialVendor);
      const initialBillStr = defaultBillId ? String(defaultBillId) : '';
      setBillId(initialBillStr);
      setBankAccountId(defaultBankId);
      setPaymentDate(new Date().toISOString().split('T')[0]);
      setPaymentMethod('Bank Transfer');
      setTransactionId('');
      setNotes('');

      if (defaultBillId) {
        const matchedBill = bills.find((b: any) => b.id === defaultBillId);
        if (matchedBill) {
          const due = Math.max(0, (Number(matchedBill.total_amount) || 0) - (paidByBillMap[matchedBill.id] || 0));
          setAmount(due > 0 ? String(due) : String(matchedBill.total_amount || ''));
        } else {
          setAmount('');
        }
      } else {
        setAmount('');
      }
    }
  }, [isOpen, editingPayment, defaultVendorId, defaultBillId, defaultBankId, bills, paidByBillMap]);

  const handleBillSelect = (newBillId: string) => {
    setBillId(newBillId);
    if (!newBillId) return;
    const b = bills.find((item: any) => String(item.id) === newBillId);
    if (b) {
      const due = Math.max(0, (Number(b.total_amount) || 0) - (paidByBillMap[b.id] || 0));
      if (due > 0) setAmount(String(due));
    }
  };

  const mutation = useMutation({
    mutationFn: async () => {
      const numAmount = Number(amount);
      if (!vendorId) throw new Error('Please select a company vendor.');
      if (!numAmount || numAmount <= 0) throw new Error('Payment amount must be greater than ₹0.');

      const payload = {
        vendor_id: vendorId,
        bill_id: billId ? Number(billId) : null,
        bank_account_id: bankAccountId || null,
        amount: numAmount,
        payment_date: paymentDate,
        payment_method: paymentMethod,
        transaction_id: transactionId.trim(),
        notes: notes.trim()
      };

      if (editingPayment) {
        return api.updateVendorPayment(editingPayment.id, payload, editingPayment.bill_id);
      }
      return api.createVendorPayment(payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vendor-payments'] });
      queryClient.invalidateQueries({ queryKey: ['vendor-bills'] });
      queryClient.invalidateQueries({ queryKey: ['vendors'] });
      toast.success(editingPayment ? 'Vendor payment updated!' : 'Vendor payment recorded & deducted from company account!');
      onClose();
    },
    onError: (err: any) => {
      toast.error(err?.message || 'Failed to save vendor payment');
    }
  });

  if (!isOpen) return null;

  const numAmount = Number(amount) || 0;
  const projectedBalance = selectedAccountInfo ? selectedAccountInfo.balance - (editingPayment && editingPayment.bank_account_id === bankAccountId ? numAmount - Number(editingPayment.amount || 0) : numAmount) : null;

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center border border-rose-100">
              <CreditCard size={18} />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {editingPayment ? 'Edit Company Vendor Payout' : 'Pay Company Vendor'}
              </h3>
              <p className="text-xs text-slate-500">Deducts directly from your selected company bank/cash account</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100">
            <X size={18} />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            mutation.mutate();
          }}
          className="p-6 space-y-4 overflow-y-auto"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Company Vendor *</label>
              <select
                required
                value={vendorId}
                onChange={(e) => {
                  setVendorId(e.target.value);
                  setBillId('');
                }}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
              >
                <option value="">-- Choose Vendor --</option>
                {vendors.map((v: any) => (
                  <option key={v.id} value={v.id}>
                    {v.name}{v.company ? ` (${v.company})` : ''} — {v.category || 'Vendor'}
                  </option>
                ))}
              </select>
            </div>

            {selectedVendor && (selectedVendor.bank_account || selectedVendor.upi_id) && (
              <div className="sm:col-span-2 bg-indigo-50/70 border border-indigo-100 rounded-xl p-3 text-xs text-indigo-900 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  <Building2 size={14} className="text-indigo-600" />
                  <span>Vendor Payout Details:</span>
                </div>
                <div className="font-mono text-[11px] text-indigo-800 space-x-3">
                  {selectedVendor.bank_name && <span>{selectedVendor.bank_name}</span>}
                  {selectedVendor.bank_account && <span>A/C: {selectedVendor.bank_account}</span>}
                  {selectedVendor.bank_ifsc && <span>IFSC: {selectedVendor.bank_ifsc}</span>}
                  {selectedVendor.upi_id && <span>UPI: {selectedVendor.upi_id}</span>}
                </div>
              </div>
            )}

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Link to Vendor Bill (Optional)</label>
              <select
                value={billId}
                onChange={(e) => handleBillSelect(e.target.value)}
                disabled={!vendorId}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white disabled:opacity-50"
              >
                <option value="">Direct / Advance Vendor Payment (No Specific Bill)</option>
                {vendorBillsForSelected.map((b: any) => {
                  const due = Math.max(0, (Number(b.total_amount) || 0) - (paidByBillMap[b.id] || 0));
                  return (
                    <option key={b.id} value={b.id}>
                      {b.bill_number || `Bill #${b.id}`} — Total ₹{Number(b.total_amount).toLocaleString('en-IN')} (Due ₹{due.toLocaleString('en-IN')}) [{b.status}]
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Pay From (Company Account) *
              </label>
              {accountBalances.length > 0 ? (
                <select
                  value={bankAccountId}
                  onChange={(e) => setBankAccountId(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                >
                  {accountBalances.map((acc: any) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.bankName} ({acc.label || acc.accountType || 'Bank'}) • Bal: ₹{Math.round(acc.balance).toLocaleString('en-IN')}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800">
                  No company bank accounts configured in Settings yet. Payment will deduct from total company cash.
                </div>
              )}

              {selectedAccountInfo && (
                <div className="mt-1.5 flex items-center justify-between text-[11px] px-1">
                  <span className="text-slate-500 flex items-center gap-1">
                    <Landmark size={12} /> Current Balance: <strong className="text-slate-800">₹{Math.round(selectedAccountInfo.balance).toLocaleString('en-IN')}</strong>
                  </span>
                  {numAmount > 0 && projectedBalance !== null && (
                    <span className={projectedBalance < 0 ? 'text-rose-600 font-bold' : 'text-emerald-700 font-semibold'}>
                      After Payout: ₹{Math.round(projectedBalance).toLocaleString('en-IN')}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Amount Paid (₹) *</label>
              <input
                type="number"
                step="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Payment Date *</label>
              <input
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Payment Mode</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
              >
                <option value="Bank Transfer">Bank Transfer (NEFT / IMPS / RTGS)</option>
                <option value="UPI">UPI</option>
                <option value="Card">Company Card</option>
                <option value="Cash">Cash</option>
                <option value="Cheque">Cheque</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">UTR / Reference No.</label>
              <input
                type="text"
                value={transactionId}
                onChange={(e) => setTransactionId(e.target.value)}
                placeholder="e.g. UTR123456789"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Notes / Remarks</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Monthly server payment / Robot component supply settlement..."
                className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white resize-none"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={mutation.isPending}
              className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm disabled:opacity-60"
            >
              <CheckCircle2 size={15} />
              <span>{mutation.isPending ? 'Saving...' : editingPayment ? 'Update Payout' : 'Confirm & Deduct Payment'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
