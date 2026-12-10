import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/api';
import { CreditCard, PlusCircle, Search, Calendar, AlertCircle, Edit, Trash2, CheckCircle2 } from 'lucide-react';
import { format, isPast } from 'date-fns';
import { toast } from 'react-hot-toast';
import { useForm } from 'react-hook-form';
import { isLiabilityAlreadyInExpenses } from '../../utils/accounting';

const LIABILITY_CATEGORIES = [
  'Vendor Payments',
  'Salary Payables',
  'Office Rent',
  'Utility Bills',
  'Loan Repayments',
  'Tax / GST',
  'Other Payables'
];

const LiabilityManager = () => {
  const queryClient = useQueryClient();
  const [searchTerm, setSearchTerm] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);

  const { data: liabilities = [], isLoading } = useQuery({
    queryKey: ['liabilities'],
    queryFn: api.getLiabilities
  });
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: api.getSettings });
  const bankAccounts = settings?.bank_accounts || [];

  const { register, handleSubmit, reset, watch } = useForm({
    defaultValues: {
      title: '',
      category: 'Vendor Payments',
      amount: 0,
      due_date: format(new Date(), 'yyyy-MM-dd'),
      status: 'Pending',
      paid_date: format(new Date(), 'yyyy-MM-dd'),
      payment_method: 'Bank Transfer',
      transaction_id: '',
      bank_account_id: '',
      vendor_name: '',
      bill_number: '',
      gst_amount: 0,
      recorded_in_expenses: false,
      notes: ''
    }
  });

  const watchedStatus = watch('status');

  const mutation = useMutation({
    mutationFn: (data: any) => {
      if (editingId) return api.updateLiability(editingId, data);
      return api.createLiability(data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['liabilities'] });
      toast.success(editingId ? 'Liability updated' : 'Liability added');
      setShowForm(false);
      setEditingId(null);
      reset();
    },
    onError: (err: any) => toast.error(err.message)
  });

  const markPaidMutation = useMutation({
    mutationFn: (item: any) => api.updateLiability(item.id, {
      status: 'Paid',
      paid_date: format(new Date(), 'yyyy-MM-dd')
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['liabilities'] });
      toast.success('Liability marked as Paid and reflected in cash & expenses');
    },
    onError: (err: any) => toast.error(err.message)
  });

  const deleteMutation = useMutation({
    mutationFn: api.deleteLiability,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['liabilities'] });
      toast.success('Liability deleted');
    }
  });

  const onSubmit = (data: any) => {
    mutation.mutate({
      ...data,
      amount: Number(data.amount) || 0,
      gst_amount: Number(data.gst_amount) || 0,
      bank_account_id: data.status === 'Paid' ? (data.bank_account_id || null) : null,
      paid_date: data.status === 'Paid' ? (data.paid_date || format(new Date(), 'yyyy-MM-dd')) : null
    });
  };

  const handleEdit = (item: any) => {
    setEditingId(item.id);
    reset({
      title: item.title,
      category: item.category,
      amount: item.amount,
      due_date: item.due_date,
      status: item.status,
      paid_date: item.paid_date || format(new Date(), 'yyyy-MM-dd'),
      payment_method: item.payment_method || 'Bank Transfer',
      transaction_id: item.transaction_id || '',
      bank_account_id: item.bank_account_id || '',
      vendor_name: item.vendor_name || '',
      bill_number: item.bill_number || '',
      gst_amount: item.gst_amount || 0,
      recorded_in_expenses: Boolean(item.recorded_in_expenses),
      notes: item.notes || ''
    });
    setShowForm(true);
  };

  const filtered = liabilities.filter((l: any) => 
    l.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
    l.category.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const totalPending = liabilities.filter((l: any) => l.status === 'Pending').reduce((sum: number, l: any) => sum + l.amount, 0);
  const totalOverdue = liabilities.filter((l: any) => l.status === 'Pending' && isPast(new Date(l.due_date))).reduce((sum: number, l: any) => sum + l.amount, 0);

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 pb-20">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <CreditCard className="text-rose-500" /> Liabilities & Payables
          </h2>
          <p className="text-slate-500 text-sm mt-1">Track money the company owes.</p>
        </div>
        <button 
          onClick={() => {
            setShowForm(!showForm);
            if (showForm) {
              setEditingId(null);
              reset();
            }
          }}
          className="bg-rose-600 text-white px-5 py-2.5 rounded-xl font-bold flex items-center gap-2 hover:bg-rose-700 transition-colors shadow-lg shadow-rose-200"
        >
          {showForm ? 'Cancel' : <><PlusCircle size={20} /> Add Liability</>}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm border-l-4 border-l-slate-400">
          <div className="text-sm font-bold text-slate-500">Total Liabilities</div>
          <div className="text-2xl font-black text-slate-800 mt-1">₹{liabilities.reduce((sum: number, l: any) => sum + l.amount, 0).toLocaleString()}</div>
        </div>
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm border-l-4 border-l-amber-400">
          <div className="text-sm font-bold text-slate-500">Pending Amount</div>
          <div className="text-2xl font-black text-amber-600 mt-1">₹{totalPending.toLocaleString()}</div>
        </div>
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm border-l-4 border-l-rose-500">
          <div className="text-sm font-bold text-slate-500">Overdue</div>
          <div className="text-2xl font-black text-rose-600 mt-1">₹{totalOverdue.toLocaleString()}</div>
        </div>
      </div>

      {showForm && (
        <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm animate-in zoom-in-95 duration-200">
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <label className="text-sm font-bold text-slate-700">Title</label>
                <input {...register('title', { required: true })} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none" placeholder="e.g. Office Rent August" />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold text-slate-700">Category</label>
                <select {...register('category')} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none">
                  {LIABILITY_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold text-slate-700">Amount (₹)</label>
                <input type="number" {...register('amount', { required: true })} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none" />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold text-slate-700">Due Date</label>
                <input type="date" {...register('due_date', { required: true })} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none" />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold text-slate-700">Status</label>
                <select {...register('status')} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none font-bold">
                  <option value="Pending">Pending</option>
                  <option value="Paid">Paid</option>
                </select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold text-slate-700">Vendor / Payee (Optional)</label>
                <input {...register('vendor_name')} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none" placeholder="e.g. Landlord / AWS / Vendor" />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold text-slate-700">Bill / Invoice No. (Optional)</label>
                <input {...register('bill_number')} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none" placeholder="e.g. BILL-2026-041" />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-bold text-slate-700">Input GST Included (₹)</label>
                <input type="number" step="0.01" {...register('gst_amount')} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none" placeholder="0" />
              </div>
              {watchedStatus === 'Paid' && (
                <>
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-slate-700">Paid Date</label>
                    <input type="date" {...register('paid_date')} className="w-full px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl outline-none" />
                  </div>
                  {bankAccounts.length > 0 && (
                    <div className="space-y-2">
                      <label className="text-sm font-bold text-slate-700">Paid From (Company Account)</label>
                      <select {...register('bank_account_id')} className="w-full px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl outline-none font-semibold">
                        <option value="">Default Company Account</option>
                        {bankAccounts.map((acc: any) => (
                          <option key={acc.id} value={acc.id}>{acc.bankName} ({acc.label || acc.accountType || 'Bank'})</option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-slate-700">Payment Method</label>
                    <select {...register('payment_method')} className="w-full px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl outline-none">
                      <option value="Bank Transfer">Bank Transfer</option>
                      <option value="UPI">UPI</option>
                      <option value="Cash">Cash</option>
                      <option value="Card">Card</option>
                      <option value="Cheque">Cheque</option>
                    </select>
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-bold text-slate-700">Transaction / UTR Ref</label>
                    <input {...register('transaction_id')} className="w-full px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl outline-none" placeholder="UTR / Ref No." />
                  </div>
                  <div className="space-y-1 md:col-span-2 flex items-center gap-2.5 pt-1">
                    <input type="checkbox" id="recorded_in_expenses" {...register('recorded_in_expenses')} className="w-4 h-4 accent-indigo-600 rounded" />
                    <label htmlFor="recorded_in_expenses" className="text-xs font-bold text-slate-700 cursor-pointer">
                      Already recorded in Expense Claims (check to avoid double-counting Cash &amp; Burn Rate)
                    </label>
                  </div>
                </>
              )}
              <div className="space-y-2 md:col-span-2">
                <label className="text-sm font-bold text-slate-700">Notes (Optional)</label>
                <input {...register('notes')} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none" />
              </div>
            </div>
            <div className="flex justify-end pt-4 gap-3">
              <button type="submit" disabled={mutation.isPending} className="bg-rose-600 text-white px-8 py-3 rounded-xl font-bold shadow-lg hover:bg-rose-700">
                {mutation.isPending ? 'Saving...' : 'Save Liability'}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 bg-slate-50/50">
          <div className="relative max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
            <input 
              type="text"
              placeholder="Search liabilities..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl outline-none shadow-sm"
            />
          </div>
        </div>
        
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50/50 border-b border-slate-200">
              <tr>
                <th className="text-left text-xs font-bold text-slate-500 uppercase p-4">Title</th>
                <th className="text-left text-xs font-bold text-slate-500 uppercase p-4">Category</th>
                <th className="text-left text-xs font-bold text-slate-500 uppercase p-4">Due Date</th>
                <th className="text-right text-xs font-bold text-slate-500 uppercase p-4">Amount</th>
                <th className="text-center text-xs font-bold text-slate-500 uppercase p-4">Status</th>
                <th className="text-right text-xs font-bold text-slate-500 uppercase p-4">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((item: any) => {
                const overdue = item.status === 'Pending' && isPast(new Date(item.due_date));
                return (
                  <tr key={item.id} className="hover:bg-slate-50">
                    <td className="p-4 font-bold text-slate-800">
                      <div className="flex items-center gap-2">
                        {overdue && <AlertCircle size={16} className="text-rose-500" />}
                        {item.title}
                        {isLiabilityAlreadyInExpenses(item) && (
                          <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded text-[10px] font-bold">
                            Linked to Expense
                          </span>
                        )}
                      </div>
                      {item.notes && <div className="text-xs text-slate-500 font-normal mt-0.5">{item.notes}</div>}
                    </td>
                    <td className="p-4 text-sm text-slate-600">
                      <span className="px-2.5 py-1 bg-slate-100 rounded-lg text-xs font-bold">{item.category}</span>
                    </td>
                    <td className="p-4">
                      <span className={`text-sm font-medium flex items-center gap-1 ${overdue ? 'text-rose-600 font-bold' : 'text-slate-600'}`}>
                        <Calendar size={14} />
                        {format(new Date(item.due_date), 'dd MMM yyyy')}
                      </span>
                    </td>
                    <td className="p-4 text-right font-black text-slate-800">₹{item.amount.toLocaleString()}</td>
                    <td className="p-4 text-center">
                      <span className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                        item.status === 'Paid' ? 'bg-emerald-50 text-emerald-600' : 
                        overdue ? 'bg-rose-50 text-rose-600' : 'bg-amber-50 text-amber-600'
                      }`}>
                        {overdue && item.status === 'Pending' ? 'Overdue' : item.status}
                      </span>
                    </td>
                    <td className="p-4 text-right space-x-2">
                      {item.status === 'Pending' && (
                        <button
                          onClick={() => markPaidMutation.mutate(item)}
                          disabled={markPaidMutation.isPending}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors"
                          title="Mark as Paid"
                        >
                          <CheckCircle2 size={14} /> Mark Paid
                        </button>
                      )}
                      <button onClick={() => handleEdit(item)} className="p-2 text-slate-400 hover:text-indigo-600 bg-slate-50 hover:bg-indigo-50 rounded-lg transition-colors">
                        <Edit size={16} />
                      </button>
                      <button onClick={() => { if(window.confirm('Delete liability?')) deleteMutation.mutate(item.id) }} className="p-2 text-slate-400 hover:text-rose-600 bg-slate-50 hover:bg-rose-50 rounded-lg transition-colors">
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={6} className="p-12 text-center text-slate-500">No liabilities found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default LiabilityManager;
