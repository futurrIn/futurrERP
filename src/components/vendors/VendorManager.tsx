import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  CreditCard,
  Edit2,
  Eye,
  Landmark,
  Plus,
  Search,
  Trash2,
  X
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { api } from '../../api/api';
import { computeAccountBalances } from '../../utils/accounting';
import { BankAccount } from '../document-studio/types';
import { VendorPaymentForm } from './VendorPaymentForm';

interface VendorManagerProps {
  onSelectVendor: (vendorId: string) => void;
}

const VENDOR_CATEGORIES = [
  'Hardware & Robotics',
  'Software & Cloud',
  'Logistics & Travel',
  'Marketing & Ads',
  'Freelancer / Contractor',
  'Rent & Utilities',
  'Equipment Rental',
  'Other'
];

export const VendorManager: React.FC<VendorManagerProps> = ({ onSelectVendor }) => {
  const queryClient = useQueryClient();
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [isVendorModalOpen, setIsVendorModalOpen] = useState(false);
  const [editingVendor, setEditingVendor] = useState<any | null>(null);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentVendorId, setPaymentVendorId] = useState<string>('');

  // Vendor form state
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [category, setCategory] = useState(VENDOR_CATEGORIES[0]);
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gstin, setGstin] = useState('');
  const [pan, setPan] = useState('');
  const [address, setAddress] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankAccount, setBankAccount] = useState('');
  const [bankIfsc, setBankIfsc] = useState('');
  const [upiId, setUpiId] = useState('');
  const [notes, setNotes] = useState('');

  const { data: vendors = [], isLoading } = useQuery({ queryKey: ['vendors'], queryFn: api.getVendors });
  const { data: vendorBills = [] } = useQuery({ queryKey: ['vendor-bills'], queryFn: () => api.getVendorBills() });
  const { data: vendorPayments = [] } = useQuery({ queryKey: ['vendor-payments'], queryFn: () => api.getVendorPayments() });
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: api.getSettings });

  // Account balance strip inputs
  const { data: payments = [] } = useQuery({ queryKey: ['payments'], queryFn: () => api.getPayments() });
  const { data: capital = [] } = useQuery({ queryKey: ['capital_transactions'], queryFn: api.getCapitalTransactions });
  const { data: teamExpenses = [] } = useQuery({ queryKey: ['team-expenses'], queryFn: () => api.getTeamExpenses() });
  const { data: liabilities = [] } = useQuery({ queryKey: ['liabilities'], queryFn: api.getLiabilities });
  const { data: allAdvances = [] } = useQuery({ queryKey: ['all-advances'], queryFn: api.getAllAdvances });

  const bankAccounts: BankAccount[] = useMemo(() => settings?.bank_accounts || [], [settings]);
  const accountBalances = useMemo(
    () =>
      computeAccountBalances({
        bankAccounts,
        payments,
        capital,
        vendorPayments,
        teamExpenses,
        liabilities,
        allAdvances
      }),
    [bankAccounts, payments, capital, vendorPayments, teamExpenses, liabilities, allAdvances]
  );

  // Per-vendor stats
  const vendorStatsMap = useMemo(() => {
    const map: Record<string, { billed: number; paid: number; due: number; billsCount: number }> = {};
    vendors.forEach((v: any) => {
      map[v.id] = { billed: 0, paid: 0, due: 0, billsCount: 0 };
    });
    vendorBills.forEach((b: any) => {
      if (b.status === 'Cancelled' || !map[b.vendor_id]) return;
      map[b.vendor_id].billed += Number(b.total_amount) || 0;
      map[b.vendor_id].billsCount += 1;
    });
    vendorPayments.forEach((p: any) => {
      if (!map[p.vendor_id]) return;
      map[p.vendor_id].paid += Number(p.amount) || 0;
    });
    Object.keys(map).forEach((id) => {
      map[id].due = Math.max(0, map[id].billed - map[id].paid);
    });
    return map;
  }, [vendors, vendorBills, vendorPayments]);

  const summary = useMemo(() => {
    const totalBilled = Object.values(vendorStatsMap).reduce((s, v) => s + v.billed, 0);
    const totalPaid = Object.values(vendorStatsMap).reduce((s, v) => s + v.paid, 0);
    const totalDue = Object.values(vendorStatsMap).reduce((s, v) => s + v.due, 0);
    return { totalVendors: vendors.length, totalBilled, totalPaid, totalDue };
  }, [vendors, vendorStatsMap]);

  const filteredVendors = useMemo(() => {
    return vendors.filter((v: any) => {
      const matchesCat = categoryFilter === 'ALL' || v.category === categoryFilter;
      const q = searchTerm.toLowerCase();
      const matchesSearch =
        !q ||
        v.name?.toLowerCase().includes(q) ||
        v.company?.toLowerCase().includes(q) ||
        v.gstin?.toLowerCase().includes(q) ||
        v.phone?.toLowerCase().includes(q);
      return matchesCat && matchesSearch;
    });
  }, [vendors, categoryFilter, searchTerm]);

  const openAddVendor = () => {
    setEditingVendor(null);
    setName('');
    setCompany('');
    setCategory(VENDOR_CATEGORIES[0]);
    setPhone('');
    setEmail('');
    setGstin('');
    setPan('');
    setAddress('');
    setBankName('');
    setBankAccount('');
    setBankIfsc('');
    setUpiId('');
    setNotes('');
    setIsVendorModalOpen(true);
  };

  const openEditVendor = (v: any, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingVendor(v);
    setName(v.name || '');
    setCompany(v.company || '');
    setCategory(v.category || VENDOR_CATEGORIES[0]);
    setPhone(v.phone || '');
    setEmail(v.email || '');
    setGstin(v.gstin || '');
    setPan(v.pan || '');
    setAddress(v.address || '');
    setBankName(v.bank_name || '');
    setBankAccount(v.bank_account || '');
    setBankIfsc(v.bank_ifsc || '');
    setUpiId(v.upi_id || '');
    setNotes(v.notes || '');
    setIsVendorModalOpen(true);
  };

  const saveVendorMutation = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new Error('Vendor name is required.');
      const payload = {
        name: name.trim(),
        company: company.trim(),
        category,
        phone: phone.trim(),
        email: email.trim(),
        gstin: gstin.trim().toUpperCase(),
        pan: pan.trim().toUpperCase(),
        address: address.trim(),
        bank_name: bankName.trim(),
        bank_account: bankAccount.trim(),
        bank_ifsc: bankIfsc.trim().toUpperCase(),
        upi_id: upiId.trim(),
        notes: notes.trim()
      };
      if (editingVendor) {
        return api.updateVendor(editingVendor.id, payload);
      }
      return api.createVendor(payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vendors'] });
      toast.success(editingVendor ? 'Vendor profile updated!' : 'Company vendor added!');
      setIsVendorModalOpen(false);
    },
    onError: (err: any) => toast.error(err?.message || 'Failed to save vendor')
  });

  const deleteVendorMutation = useMutation({
    mutationFn: (id: string) => api.deleteVendor(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vendors'] });
      queryClient.invalidateQueries({ queryKey: ['vendor-bills'] });
      queryClient.invalidateQueries({ queryKey: ['vendor-payments'] });
      toast.success('Vendor deleted.');
    }
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Company Vendors & Payouts</h1>
          <p className="text-sm text-slate-500">
            Manage supplier profiles, company bills, Input GST, and direct payouts from company bank accounts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => {
              setPaymentVendorId('');
              setIsPaymentModalOpen(true);
            }}
            className="px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm"
          >
            <CreditCard size={15} /> Quick Pay Vendor
          </button>
          <button
            onClick={openAddVendor}
            className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm"
          >
            <Plus size={15} /> Add Company Vendor
          </button>
        </div>
      </div>

      {/* Live Company Account Balances */}
      {accountBalances.length > 0 && (
        <div className="bg-slate-900 text-white rounded-2xl p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-3 flex items-center gap-1.5">
            <Landmark size={13} className="text-emerald-400" /> Live Company Accounts Available for Vendor Payouts
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {accountBalances.map((acc: any) => (
              <div key={acc.id} className="bg-white/10 rounded-xl p-3 border border-white/10">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-white truncate">{acc.bankName}</span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-slate-200">
                    {acc.accountType || 'Bank'}
                  </span>
                </div>
                <div className="text-lg font-black text-emerald-300 mt-1">
                  ₹{Math.round(acc.balance).toLocaleString('en-IN')}
                </div>
                <div className="text-[10px] text-slate-300 truncate">
                  {acc.label || acc.accountNumber}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Registered Vendors</div>
          <div className="text-2xl font-black text-slate-900 mt-1">{summary.totalVendors}</div>
          <div className="text-xs text-slate-500 mt-0.5">Active company suppliers</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Vendor Billed</div>
          <div className="text-2xl font-black text-slate-900 mt-1">₹{Math.round(summary.totalBilled).toLocaleString('en-IN')}</div>
          <div className="text-xs text-slate-500 mt-0.5">Recorded supplier invoices</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Paid from Company A/Cs</div>
          <div className="text-2xl font-black text-emerald-600 mt-1">₹{Math.round(summary.totalPaid).toLocaleString('en-IN')}</div>
          <div className="text-xs text-slate-500 mt-0.5">Direct company settlements</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Payable Due</div>
          <div className={`text-2xl font-black mt-1 ${summary.totalDue > 0 ? 'text-rose-600' : 'text-slate-800'}`}>
            ₹{Math.round(summary.totalDue).toLocaleString('en-IN')}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Pending vendor bills</div>
        </div>
      </div>

      {/* Filters + Directory Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row gap-3 justify-between">
          <div className="relative flex-1 max-w-md">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search vendor name, company, phone, GSTIN..."
              className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none"
          >
            <option value="ALL">All Categories</option>
            {VENDOR_CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto">
          {isLoading ? (
            <div className="p-10 text-center text-slate-500 text-sm">Loading vendors...</div>
          ) : filteredVendors.length === 0 ? (
            <div className="p-12 text-center text-slate-500 text-sm">
              <Building2 size={32} className="mx-auto text-slate-300 mb-2" />
              No company vendors found. Click <strong>Add Company Vendor</strong> to create your first vendor profile.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50/40">
                  <th className="py-3 px-5">Vendor</th>
                  <th className="py-3 px-5">Category & GSTIN</th>
                  <th className="py-3 px-5">Bank / UPI</th>
                  <th className="py-3 px-5 text-right">Billed</th>
                  <th className="py-3 px-5 text-right">Paid</th>
                  <th className="py-3 px-5 text-right">Balance Due</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredVendors.map((v: any) => {
                  const stats = vendorStatsMap[v.id] || { billed: 0, paid: 0, due: 0, billsCount: 0 };
                  return (
                    <tr
                      key={v.id}
                      onClick={() => onSelectVendor(v.id)}
                      className="hover:bg-slate-50/70 cursor-pointer transition-colors"
                    >
                      <td className="py-3.5 px-5">
                        <div className="font-bold text-slate-900">{v.name}</div>
                        {v.company && <div className="text-xs text-slate-500">{v.company}</div>}
                        {v.phone && <div className="text-[11px] text-slate-400">{v.phone}</div>}
                      </td>
                      <td className="py-3.5 px-5">
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700">
                          {v.category || 'Other'}
                        </span>
                        {v.gstin && <div className="text-[11px] font-mono text-slate-500 mt-1">{v.gstin}</div>}
                      </td>
                      <td className="py-3.5 px-5 text-xs text-slate-600 font-mono">
                        {v.bank_account ? (
                          <div>
                            <div className="font-semibold text-slate-800 font-sans">{v.bank_name || 'Bank'}</div>
                            <div>{v.bank_account}</div>
                          </div>
                        ) : v.upi_id ? (
                          <span>UPI: {v.upi_id}</span>
                        ) : (
                          <span className="text-slate-400 font-sans">Not set</span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-right font-semibold text-slate-800">
                        ₹{Math.round(stats.billed).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3.5 px-5 text-right font-bold text-emerald-600">
                        ₹{Math.round(stats.paid).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <span className={`font-black ${stats.due > 0 ? 'text-rose-600' : 'text-slate-400'}`}>
                          ₹{Math.round(stats.due).toLocaleString('en-IN')}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => {
                              setPaymentVendorId(v.id);
                              setIsPaymentModalOpen(true);
                            }}
                            className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold"
                          >
                            Pay
                          </button>
                          <button
                            onClick={() => onSelectVendor(v.id)}
                            className="p-1.5 text-slate-400 hover:text-indigo-600 rounded-lg hover:bg-indigo-50"
                            title="Open Vendor Profile"
                          >
                            <Eye size={14} />
                          </button>
                          <button
                            onClick={(e) => openEditVendor(v, e)}
                            className="p-1.5 text-slate-400 hover:text-indigo-600 rounded-lg hover:bg-indigo-50"
                            title="Edit Vendor"
                          >
                            <Edit2 size={14} />
                          </button>
                          <button
                            onClick={() => {
                              if (confirm(`Delete vendor "${v.name}" and all its bills & payout history?`)) {
                                deleteVendorMutation.mutate(v.id);
                              }
                            }}
                            className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50"
                            title="Delete Vendor"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Add / Edit Vendor Modal */}
      {isVendorModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <Building2 size={18} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {editingVendor ? 'Edit Company Vendor' : 'Add Company Vendor'}
                  </h3>
                  <p className="text-xs text-slate-500">Supplier details, GSTIN, and payout bank coordinates</p>
                </div>
              </div>
              <button onClick={() => setIsVendorModalOpen(false)} className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg">
                <X size={18} />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveVendorMutation.mutate();
              }}
              className="p-6 space-y-4 overflow-y-auto"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Vendor Name *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Rento Bots / AWS / Santhosh Robo Nex"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Legal / Registered Company Name</label>
                  <input
                    type="text"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    placeholder="e.g. Rento Bots Pvt Ltd"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  >
                    {VENDOR_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Phone Number</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98..."
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Email</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="accounts@vendor.com"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">GSTIN</label>
                  <input
                    type="text"
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value)}
                    placeholder="32AAAAA0000A1Z5"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono uppercase text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">PAN (For TDS)</label>
                  <input
                    type="text"
                    value={pan}
                    onChange={(e) => setPan(e.target.value)}
                    placeholder="AAAAA0000A"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono uppercase text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Address</label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="City, State"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>

                <div className="sm:col-span-2 pt-2 border-t border-slate-100">
                  <div className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Vendor Bank & UPI Details (To Pay Them)</div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Vendor Bank Name</label>
                  <input
                    type="text"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="e.g. HDFC Bank"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Account Number</label>
                  <input
                    type="text"
                    value={bankAccount}
                    onChange={(e) => setBankAccount(e.target.value)}
                    placeholder="Account number"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">IFSC Code</label>
                  <input
                    type="text"
                    value={bankIfsc}
                    onChange={(e) => setBankIfsc(e.target.value)}
                    placeholder="HDFC0000123"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono uppercase text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">UPI ID</label>
                  <input
                    type="text"
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                    placeholder="vendor@okaxis"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-mono text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Internal Notes</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Credit terms, contact person..."
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 outline-none focus:ring-2 focus:ring-indigo-500/20 focus:bg-white resize-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsVendorModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saveVendorMutation.isPending}
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-sm"
                >
                  {saveVendorMutation.isPending ? 'Saving...' : editingVendor ? 'Update Vendor' : 'Save Vendor Profile'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <VendorPaymentForm
        isOpen={isPaymentModalOpen}
        onClose={() => setIsPaymentModalOpen(false)}
        defaultVendorId={paymentVendorId}
      />
    </div>
  );
};
