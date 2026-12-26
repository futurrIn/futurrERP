import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/api';
import { Search, ExternalLink, Calendar, CheckCircle2, Clock, Edit, FileText, FileSpreadsheet, PlusCircle, Loader2 } from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'react-hot-toast';
import NewSale from './NewSale';
import { isUnconvertedQuotation } from '../../utils/accounting';
import { buildDocDataFromSale } from '../document-studio/utils/docBuilder';
import { DocumentData } from '../document-studio/types';
import { resolveSaleCustomerCompany, resolveSaleCustomerName } from '../../../shared/quotation';

interface SalesHistoryProps {
  onNavigateToPayments: (saleId: number) => void;
  onEditInStudio?: (docData: DocumentData) => void;
  onNewSale?: () => void;
}

const SalesHistory: React.FC<SalesHistoryProps> = ({ onNavigateToPayments, onEditInStudio, onNewSale }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [editingSale, setEditingSale] = useState<any>(null);
  const [loadingEditId, setLoadingEditId] = useState<number | null>(null);

  const { data: sales = [], isLoading } = useQuery({
    queryKey: ['sales'],
    queryFn: api.getSales
  });

  const { data: payments = [] } = useQuery({
    queryKey: ['payments'],
    queryFn: () => api.getPayments()
  });

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings
  });

  const paidBySale = useMemo(() => {
    const map = new Map<number, number>();
    payments.forEach((p: any) => {
      if (p.status === 'Failed') return;
      map.set(p.sale_id, (map.get(p.sale_id) || 0) + (Number(p.amount) || 0));
    });
    return map;
  }, [payments]);

  // Invoices & confirmed sales only (quotations live in Quotations History)
  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return sales.filter((s: any) => {
      if (isUnconvertedQuotation(s)) return false;
      if (!q) return true;
      const custName = resolveSaleCustomerName(s).toLowerCase();
      const custCompany = resolveSaleCustomerCompany(s).toLowerCase();
      return (
        custName.includes(q) ||
        custCompany.includes(q) ||
        s.service_product?.toLowerCase().includes(q) ||
        s.project_name?.toLowerCase().includes(q) ||
        s.df_doc_number?.toLowerCase().includes(q) ||
        s.category?.toLowerCase().includes(q)
      );
    });
  }, [sales, searchTerm]);

  const handleEditSale = async (sale: any) => {
    try {
      setLoadingEditId(sale.id);
      const fullSale = sale.dynamic_fields ? sale : await api.getSaleById(sale.id);
      setEditingSale(fullSale);
    } catch (err: any) {
      toast.error('Failed to load sale details: ' + (err?.message || 'Unknown error'));
    } finally {
      setLoadingEditId(null);
    }
  };

  const handleOpenStudio = async (sale: any) => {
    if (!onEditInStudio) return;
    try {
      setLoadingEditId(sale.id);
      const fullSale = sale.dynamic_fields ? sale : await api.getSaleById(sale.id);
      onEditInStudio(buildDocDataFromSale(fullSale, settings, 'invoice'));
    } catch (err: any) {
      toast.error('Failed to open in studio: ' + (err?.message || 'Unknown error'));
    } finally {
      setLoadingEditId(null);
    }
  };

  if (editingSale) {
    return (
      <NewSale
        editData={editingSale}
        onComplete={() => setEditingSale(null)}
        onCancel={() => setEditingSale(null)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <FileText className="text-indigo-600" /> Invoices &amp; Sales History
          </h2>
          <p className="text-slate-500 text-sm mt-1">Confirmed tax invoices and sales with live payment balances.</p>
        </div>
        {onNewSale && (
          <button
            onClick={onNewSale}
            className="bg-indigo-600 text-white px-5 py-2.5 rounded-xl font-bold flex items-center gap-2 hover:bg-indigo-700 transition-colors shadow-lg shadow-indigo-200 self-start sm:self-auto"
          >
            <PlusCircle size={18} /> New Sale
          </button>
        )}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
            <input
              type="text"
              placeholder="Search by invoice #, customer, product, or category..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:border-indigo-400 transition-colors"
            />
          </div>
          <div className="text-xs font-semibold text-slate-400">
            {filtered.length} invoices / sales
          </div>
        </div>

        {isLoading && sales.length === 0 ? (
          <div className="p-12 flex items-center justify-center gap-2 text-slate-400 text-sm font-semibold">
            <Loader2 className="animate-spin text-indigo-600" size={20} />
            Loading invoices &amp; sales...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left text-xs font-bold text-slate-500 uppercase p-4">Date &amp; Invoice #</th>
                  <th className="text-left text-xs font-bold text-slate-500 uppercase p-4">Customer</th>
                  <th className="text-left text-xs font-bold text-slate-500 uppercase p-4">Details</th>
                  <th className="text-right text-xs font-bold text-slate-500 uppercase p-4">Amount &amp; Paid</th>
                  <th className="text-center text-xs font-bold text-slate-500 uppercase p-4">Status</th>
                  <th className="text-right text-xs font-bold text-slate-500 uppercase p-4">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((sale: any) => {
                  const paid = paidBySale.get(sale.id) || 0;
                  const finalAmt = Number(sale.final_amount) || 0;
                  const remaining = Math.max(0, finalAmt - paid);

                  return (
                    <tr key={sale.id} className="hover:bg-slate-50 transition-colors">
                      <td className="p-4 text-sm text-slate-600">
                        <div className="flex items-center gap-2">
                          <Calendar size={14} className="text-slate-400" />
                          {format(new Date(sale.created_at), 'dd MMM yyyy')}
                        </div>
                        {sale.project_name && (
                          <div className="text-xs font-mono font-bold text-indigo-600 mt-1">{sale.project_name}</div>
                        )}
                      </td>
                      <td className="p-4">
                        <div className="font-bold text-slate-800">{resolveSaleCustomerName(sale) || 'Direct Client'}</div>
                        <div className="text-xs text-slate-500">{resolveSaleCustomerCompany(sale)}</div>
                      </td>
                      <td className="p-4">
                        <div className="text-sm font-bold text-slate-700">{sale.service_product}</div>
                        <div className="text-xs text-slate-500">{sale.category}</div>
                      </td>
                      <td className="p-4 text-right">
                        <div className="text-sm font-black text-slate-800">
                          ₹{finalAmt.toLocaleString('en-IN')}
                        </div>
                        {paid > 0 && remaining > 0 && (
                          <div className="text-[11px] font-semibold text-amber-600">
                            Paid ₹{paid.toLocaleString('en-IN')} • Due ₹{remaining.toLocaleString('en-IN')}
                          </div>
                        )}
                      </td>
                      <td className="p-4 text-center">
                        <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold ${
                          sale.status === 'Paid' ? 'bg-emerald-50 text-emerald-600 border border-emerald-200' :
                          sale.status === 'Partially Paid' ? 'bg-amber-50 text-amber-600 border border-amber-200' :
                          'bg-slate-100 text-slate-600 border border-slate-200'
                        }`}>
                          {sale.status === 'Paid' ? <CheckCircle2 size={12} /> : <Clock size={12} />}
                          {sale.status}
                        </span>
                      </td>
                      <td className="p-4 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          disabled={loadingEditId === sale.id}
                          onClick={() => handleEditSale(sale)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-amber-50 text-amber-700 hover:bg-amber-100 rounded-lg text-xs font-bold transition-colors disabled:opacity-50"
                        >
                          {loadingEditId === sale.id ? <Loader2 size={13} className="animate-spin" /> : <Edit size={13} />} Edit
                        </button>
                        {onEditInStudio && (
                          <button
                            disabled={loadingEditId === sale.id}
                            onClick={() => handleOpenStudio(sale)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-purple-50 text-purple-700 hover:bg-purple-100 rounded-lg text-xs font-bold transition-colors disabled:opacity-50"
                            title="Open Tax Invoice in Document Studio"
                          >
                            <FileSpreadsheet size={13} /> PDF
                          </button>
                        )}
                        <button
                          onClick={() => onNavigateToPayments(sale.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-indigo-50 text-indigo-600 hover:bg-indigo-100 rounded-lg text-xs font-bold transition-colors"
                        >
                          Payments <ExternalLink size={13} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-500">No invoices or sales found.</td>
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

export default SalesHistory;
