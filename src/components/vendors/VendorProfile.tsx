import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Building2,
  CreditCard,
  Edit2,
  ExternalLink,
  FileText,
  Landmark,
  Mail,
  Phone,
  Plus,
  Receipt,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { api } from '../../api/api';
import { BankAccount } from '../document-studio/types';
import { VendorPaymentForm } from './VendorPaymentForm';

interface VendorProfileProps {
  vendorId: string;
  onBack: () => void;
}

const BILL_CATEGORIES = [
  'Hardware & Robotics Parts',
  'Software / Cloud / SaaS',
  'Logistics & Transport',
  'Marketing & Ads',
  'Freelancer / Contractor',
  'Rent & Utilities',
  'Equipment Rental',
  'Office Supplies',
  'Other'
];

export const VendorProfile: React.FC<VendorProfileProps> = ({ vendorId, onBack }) => {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'bills' | 'payments'>('bills');
  const [isBillModalOpen, setIsBillModalOpen] = useState(false);
  const [editingBill, setEditingBill] = useState<any | null>(null);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [payBillId, setPayBillId] = useState<number | null>(null);
  const [editingPayment, setEditingPayment] = useState<any | null>(null);
  const [uploadingFile, setUploadingFile] = useState(false);

  // Bill Form State
  const [billNumber, setBillNumber] = useState('');
  const [billDate, setBillDate] = useState(new Date().toISOString().split('T')[0]);
  const [dueDate, setDueDate] = useState('');
  const [category, setCategory] = useState(BILL_CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [subtotal, setSubtotal] = useState('');
  const [gstAmount, setGstAmount] = useState('0');
  const [tdsAmount, setTdsAmount] = useState('0');
  const [billUrl, setBillUrl] = useState('');
  const [notes, setNotes] = useState('');

  const { data: vendors = [] } = useQuery({ queryKey: ['vendors'], queryFn: api.getVendors });
  const { data: allBills = [] } = useQuery({
    queryKey: ['vendor-bills', vendorId],
    queryFn: () => api.getVendorBills(vendorId)
  });
  const { data: allPayments = [] } = useQuery({
    queryKey: ['vendor-payments', vendorId],
    queryFn: () => api.getVendorPayments(vendorId)
  });
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: api.getSettings });

  const vendor = useMemo(() => vendors.find((v: any) => v.id === vendorId), [vendors, vendorId]);
  const bankAccounts: BankAccount[] = useMemo(() => settings?.bank_accounts || [], [settings]);

  const paidByBillMap = useMemo(() => {
    const map: Record<number, number> = {};
    allPayments.forEach((vp: any) => {
      if (vp.bill_id) {
        map[vp.bill_id] = (map[vp.bill_id] || 0) + (Number(vp.amount) || 0);
      }
    });
    return map;
  }, [allPayments]);

  const totals = useMemo(() => {
    const activeBills = allBills.filter((b: any) => b.status !== 'Cancelled');
    const totalBilled = activeBills.reduce((sum: number, b: any) => sum + (Number(b.total_amount) || 0), 0);
    const totalInputGst = activeBills.reduce((sum: number, b: any) => sum + (Number(b.gst_amount) || 0), 0);
    const totalPaid = allPayments.reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);
    const balanceDue = Math.max(0, totalBilled - totalPaid);
    return { totalBilled, totalInputGst, totalPaid, balanceDue };
  }, [allBills, allPayments]);

  const openAddBill = () => {
    setEditingBill(null);
    setBillNumber('');
    setBillDate(new Date().toISOString().split('T')[0]);
    setDueDate('');
    setCategory(vendor?.category || BILL_CATEGORIES[0]);
    setDescription('');
    setSubtotal('');
    setGstAmount('0');
    setTdsAmount('0');
    setBillUrl('');
    setNotes('');
    setIsBillModalOpen(true);
  };

  const openEditBill = (b: any) => {
    setEditingBill(b);
    setBillNumber(b.bill_number || '');
    setBillDate(b.bill_date || new Date().toISOString().split('T')[0]);
    setDueDate(b.due_date || '');
    setCategory(b.category || BILL_CATEGORIES[0]);
    setDescription(b.description || '');
    setSubtotal(String(b.subtotal ?? b.total_amount ?? ''));
    setGstAmount(String(b.gst_amount ?? 0));
    setTdsAmount(String(b.tds_amount ?? 0));
    setBillUrl(b.bill_url || '');
    setNotes(b.notes || '');
    setIsBillModalOpen(true);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFile(true);
    try {
      const { url } = await api.uploadVendorBill(file);
      setBillUrl(url);
      toast.success('Bill attachment uploaded!');
    } catch (err: any) {
      toast.error(err?.message || 'Upload failed');
    } finally {
      setUploadingFile(false);
    }
  };

  const saveBillMutation = useMutation({
    mutationFn: async () => {
      const sub = Number(subtotal) || 0;
      const gst = Number(gstAmount) || 0;
      const tds = Number(tdsAmount) || 0;
      const total = Math.max(0, sub + gst - tds);
      if (total <= 0) throw new Error('Bill total must be greater than ₹0.');

      const payload = {
        vendor_id: vendorId,
        bill_number: billNumber.trim(),
        bill_date: billDate,
        due_date: dueDate || null,
        category,
        description: description.trim(),
        subtotal: sub,
        gst_amount: gst,
        tds_amount: tds,
        total_amount: total,
        bill_url: billUrl || null,
        notes: notes.trim()
      };

      if (editingBill) {
        return api.updateVendorBill(editingBill.id, payload);
      }
      return api.createVendorBill(payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vendor-bills'] });
      queryClient.invalidateQueries({ queryKey: ['vendor-bills', vendorId] });
      toast.success(editingBill ? 'Vendor bill updated!' : 'Vendor bill recorded!');
      setIsBillModalOpen(false);
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to save bill')
  });

  const deleteBillMutation = useMutation({
    mutationFn: (id: number) => api.deleteVendorBill(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vendor-bills'] });
      queryClient.invalidateQueries({ queryKey: ['vendor-bills', vendorId] });
      toast.success('Vendor bill deleted.');
    }
  });

  const deletePaymentMutation = useMutation({
    mutationFn: (p: any) => api.deleteVendorPayment(p.id, p.bill_id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vendor-payments'] });
      queryClient.invalidateQueries({ queryKey: ['vendor-payments', vendorId] });
      queryClient.invalidateQueries({ queryKey: ['vendor-bills'] });
      queryClient.invalidateQueries({ queryKey: ['vendor-bills', vendorId] });
      toast.success('Vendor payment deleted & bill balance updated.');
    }
  });

  const computedTotal = Math.max(0, (Number(subtotal) || 0) + (Number(gstAmount) || 0) - (Number(tdsAmount) || 0));

  const resolveBankName = (accId?: string | null) => {
    if (!accId) return 'Default Company Account';
    const found = bankAccounts.find((b) => b.id === accId);
    return found ? `${found.bankName}${found.label ? ` (${found.label})` : ''}` : 'Company Bank Account';
  };

  if (!vendor) {
    return (
      <div className="p-8 text-center text-slate-500">
        Loading vendor profile...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-6 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <button
              onClick={onBack}
              className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors"
            >
              <ArrowLeft size={18} />
            </button>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-xl font-black text-slate-900">{vendor.name}</h1>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-100">
                  {vendor.category || 'Vendor'}
                </span>
              </div>
              {vendor.company && <p className="text-sm font-semibold text-slate-600 mt-0.5">{vendor.company}</p>}
              <div className="flex flex-wrap items-center gap-4 mt-2 text-xs text-slate-500">
                {vendor.phone && <span className="flex items-center gap-1"><Phone size={12} /> {vendor.phone}</span>}
                {vendor.email && <span className="flex items-center gap-1"><Mail size={12} /> {vendor.email}</span>}
                {vendor.gstin && <span className="font-mono font-semibold text-slate-700">GSTIN: {vendor.gstin}</span>}
                {vendor.pan && <span className="font-mono">PAN: {vendor.pan}</span>}
              </div>
              {(vendor.bank_account || vendor.upi_id) && (
                <div className="flex flex-wrap items-center gap-3 mt-2 text-[11px] font-mono bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-200/70 w-fit text-slate-700">
                  <Landmark size={12} className="text-indigo-600" />
                  {vendor.bank_name && <span>{vendor.bank_name}</span>}
                  {vendor.bank_account && <span>A/C: {vendor.bank_account}</span>}
                  {vendor.bank_ifsc && <span>IFSC: {vendor.bank_ifsc}</span>}
                  {vendor.upi_id && <span>UPI: {vendor.upi_id}</span>}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={openAddBill}
              className="px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm"
            >
              <Plus size={15} /> Add Vendor Bill
            </button>
            <button
              onClick={() => {
                setEditingPayment(null);
                setPayBillId(null);
                setIsPaymentModalOpen(true);
              }}
              className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm"
            >
              <CreditCard size={15} /> Pay Vendor
            </button>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Billed</div>
          <div className="text-2xl font-black text-slate-900 mt-1">₹{Math.round(totals.totalBilled).toLocaleString('en-IN')}</div>
          <div className="text-xs text-slate-500 mt-0.5">{allBills.length} recorded bills</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Paid (Company A/C)</div>
          <div className="text-2xl font-black text-emerald-600 mt-1">₹{Math.round(totals.totalPaid).toLocaleString('en-IN')}</div>
          <div className="text-xs text-slate-500 mt-0.5">{allPayments.length} payouts made</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Balance Payable</div>
          <div className={`text-2xl font-black mt-1 ${totals.balanceDue > 0 ? 'text-rose-600' : 'text-slate-800'}`}>
            ₹{Math.round(totals.balanceDue).toLocaleString('en-IN')}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">{totals.balanceDue > 0 ? 'Outstanding vendor balance' : 'All bills settled'}</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Input GST Credit</div>
          <div className="text-2xl font-black text-indigo-600 mt-1">₹{Math.round(totals.totalInputGst).toLocaleString('en-IN')}</div>
          <div className="text-xs text-slate-500 mt-0.5">Eligible purchase GST</div>
        </div>
      </div>

      {/* Tabs & Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="px-6 py-3 border-b border-slate-100 flex items-center gap-2 bg-slate-50/50">
          <button
            onClick={() => setActiveTab('bills')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-2 ${
              activeTab === 'bills' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Receipt size={14} /> Vendor Bills ({allBills.length})
          </button>
          <button
            onClick={() => setActiveTab('payments')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors flex items-center gap-2 ${
              activeTab === 'payments' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <CreditCard size={14} /> Payout History ({allPayments.length})
          </button>
        </div>

        {activeTab === 'bills' ? (
          <div className="overflow-x-auto">
            {allBills.length === 0 ? (
              <div className="p-10 text-center text-slate-500 text-sm">
                No vendor bills logged yet. Click <strong>Add Vendor Bill</strong> to enter a supplier invoice.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50/40">
                    <th className="py-3 px-5">Bill # & Date</th>
                    <th className="py-3 px-5">Description & Category</th>
                    <th className="py-3 px-5 text-right">Subtotal / GST</th>
                    <th className="py-3 px-5 text-right">Total / Due</th>
                    <th className="py-3 px-5">Status</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {allBills.map((b: any) => {
                    const paid = paidByBillMap[b.id] || 0;
                    const due = Math.max(0, (Number(b.total_amount) || 0) - paid);
                    return (
                      <tr key={b.id} className="hover:bg-slate-50/60">
                        <td className="py-3.5 px-5">
                          <div className="font-bold text-slate-900 flex items-center gap-1.5">
                            {b.bill_number || `Bill #${b.id}`}
                            {b.bill_url && (
                              <a
                                href={b.bill_url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-indigo-600 hover:text-indigo-800"
                                title="View Uploaded Bill"
                              >
                                <ExternalLink size={13} />
                              </a>
                            )}
                          </div>
                          <div className="text-xs text-slate-500">
                            Date: {b.bill_date}{b.due_date ? ` • Due: ${b.due_date}` : ''}
                          </div>
                        </td>
                        <td className="py-3.5 px-5">
                          <div className="font-medium text-slate-800">{b.description || b.category}</div>
                          <div className="text-[11px] text-slate-400">{b.category}</div>
                        </td>
                        <td className="py-3.5 px-5 text-right text-xs text-slate-600">
                          <div>Sub: ₹{Number(b.subtotal || 0).toLocaleString('en-IN')}</div>
                          {Number(b.gst_amount) > 0 && <div className="text-indigo-600">+GST: ₹{Number(b.gst_amount).toLocaleString('en-IN')}</div>}
                          {Number(b.tds_amount) > 0 && <div className="text-amber-600">-TDS: ₹{Number(b.tds_amount).toLocaleString('en-IN')}</div>}
                        </td>
                        <td className="py-3.5 px-5 text-right">
                          <div className="font-black text-slate-900">₹{Number(b.total_amount).toLocaleString('en-IN')}</div>
                          {due > 0 && b.status !== 'Cancelled' && (
                            <div className="text-xs font-bold text-rose-600">Due: ₹{due.toLocaleString('en-IN')}</div>
                          )}
                        </td>
                        <td className="py-3.5 px-5">
                          <span
                            className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                              b.status === 'Paid'
                                ? 'bg-emerald-50 text-emerald-700'
                                : b.status === 'Partially Paid'
                                ? 'bg-amber-50 text-amber-700'
                                : b.status === 'Cancelled'
                                ? 'bg-slate-100 text-slate-500'
                                : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            {b.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-5 text-right space-x-1.5 whitespace-nowrap">
                          {b.status !== 'Paid' && b.status !== 'Cancelled' && (
                            <button
                              onClick={() => {
                                setEditingPayment(null);
                                setPayBillId(b.id);
                                setIsPaymentModalOpen(true);
                              }}
                              className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold"
                            >
                              Pay Bill
                            </button>
                          )}
                          <button
                            onClick={() => openEditBill(b)}
                            className="p-1.5 text-slate-400 hover:text-indigo-600 rounded-lg hover:bg-indigo-50"
                            title="Edit Bill"
                          >
                            <Edit2 size={14} />
                          </button>
                          <button
                            onClick={() => {
                              if (confirm('Delete this vendor bill? Existing payments will remain as unlinked vendor payments.')) {
                                deleteBillMutation.mutate(b.id);
                              }
                            }}
                            className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50"
                            title="Delete Bill"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            {allPayments.length === 0 ? (
              <div className="p-10 text-center text-slate-500 text-sm">
                No payouts made to this vendor yet.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50/40">
                    <th className="py-3 px-5">Date</th>
                    <th className="py-3 px-5">Paid From (Company Account)</th>
                    <th className="py-3 px-5">Linked Bill / Method</th>
                    <th className="py-3 px-5">UTR / Ref</th>
                    <th className="py-3 px-5 text-right">Amount</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {allPayments.map((p: any) => (
                    <tr key={p.id} className="hover:bg-slate-50/60">
                      <td className="py-3.5 px-5 font-medium text-slate-800">{p.payment_date}</td>
                      <td className="py-3.5 px-5">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 text-xs font-bold">
                          <Building2 size={12} className="text-indigo-600" />
                          {resolveBankName(p.bank_account_id)}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-xs text-slate-600">
                        <div className="font-semibold text-slate-800">
                          {p.vendor_bills?.bill_number ? `Bill: ${p.vendor_bills.bill_number}` : 'Direct / Advance Payout'}
                        </div>
                        <div>{p.payment_method || 'Bank Transfer'}</div>
                      </td>
                      <td className="py-3.5 px-5 text-xs font-mono text-slate-600">{p.transaction_id || '-'}</td>
                      <td className="py-3.5 px-5 text-right font-black text-rose-600">
                        -₹{Number(p.amount).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3.5 px-5 text-right space-x-1">
                        <button
                          onClick={() => {
                            setEditingPayment(p);
                            setPayBillId(p.bill_id || null);
                            setIsPaymentModalOpen(true);
                          }}
                          className="p-1.5 text-slate-400 hover:text-indigo-600 rounded-lg hover:bg-indigo-50"
                        >
                          <Edit2 size={14} />
                        </button>
                        <button
                          onClick={() => {
                            if (confirm('Delete this payout? It will restore the company account balance and mark any linked bill as Pending/Partially Paid.')) {
                              deletePaymentMutation.mutate(p);
                            }
                          }}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* Add / Edit Vendor Bill Modal */}
      {isBillModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <FileText size={18} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {editingBill ? 'Edit Vendor Bill' : 'Record Vendor Bill'}
                  </h3>
                  <p className="text-xs text-slate-500">For {vendor.name}</p>
                </div>
              </div>
              <button onClick={() => setIsBillModalOpen(false)} className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg">
                <X size={18} />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveBillMutation.mutate();
              }}
              className="p-6 space-y-4 overflow-y-auto"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Vendor Invoice / Bill #</label>
                  <input
                    type="text"
                    value={billNumber}
                    onChange={(e) => setBillNumber(e.target.value)}
                    placeholder="e.g. INV-2026-089"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  >
                    {BILL_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Bill Date *</label>
                  <input
                    type="date"
                    required
                    value={billDate}
                    onChange={(e) => setBillDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Due Date</label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Description / Items *</label>
                  <input
                    type="text"
                    required
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="e.g. Unitree battery pack / Facebook ads campaign..."
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Taxable Subtotal (₹) *</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={subtotal}
                    onChange={(e) => setSubtotal(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Input GST (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={gstAmount}
                    onChange={(e) => setGstAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-indigo-700 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">TDS Deducted (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={tdsAmount}
                    onChange={(e) => setTdsAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div className="bg-slate-900 text-white rounded-xl p-3 flex flex-col justify-center">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Net Payable Total</div>
                  <div className="text-lg font-black">₹{computedTotal.toLocaleString('en-IN')}</div>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Attach Vendor Invoice PDF/Image</label>
                  <div className="flex items-center gap-3">
                    <label className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-2">
                      <Upload size={14} />
                      <span>{uploadingFile ? 'Uploading...' : 'Upload Bill File'}</span>
                      <input type="file" accept="image/*,.pdf" onChange={handleFileUpload} className="hidden" />
                    </label>
                    {billUrl && (
                      <a href={billUrl} target="_blank" rel="noreferrer" className="text-xs font-bold text-indigo-600 hover:underline flex items-center gap-1">
                        View Uploaded <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsBillModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saveBillMutation.isPending}
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-sm"
                >
                  {saveBillMutation.isPending ? 'Saving...' : editingBill ? 'Update Bill' : 'Save Vendor Bill'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <VendorPaymentForm
        isOpen={isPaymentModalOpen}
        onClose={() => setIsPaymentModalOpen(false)}
        defaultVendorId={vendorId}
        defaultBillId={payBillId}
        editingPayment={editingPayment}
      />
    </div>
  );
};
