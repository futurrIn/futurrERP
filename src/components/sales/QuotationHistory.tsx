import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/api';
import { Search, FileSpreadsheet, Calendar, Edit3, ArrowRightLeft, Trash2, Loader2 } from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'react-hot-toast';
import { isUnconvertedQuotation } from '../../utils/accounting';
import { buildDocDataFromSale } from '../document-studio/utils/docBuilder';
import { DocumentData } from '../document-studio/types';
import { resolveSaleCustomerCompany, resolveSaleCustomerName } from '../../../shared/quotation';

interface QuotationHistoryProps {
  onOpenInStudio: (docData: DocumentData) => void;
}

const QuotationHistory: React.FC<QuotationHistoryProps> = ({ onOpenInStudio }) => {
  const queryClient = useQueryClient();
  const [searchTerm, setSearchTerm] = useState('');
  const [loadingId, setLoadingId] = useState<number | null>(null);

  const { data: sales = [], isLoading } = useQuery({
    queryKey: ['sales'],
    queryFn: api.getSales
  });

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.deleteSale(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      queryClient.invalidateQueries({ queryKey: ['sales-documents'] });
      toast.success('Quotation deleted');
    },
    onError: (err: any) => toast.error('Delete failed: ' + (err?.message || 'Unknown error'))
  });

  const quotations = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return sales.filter((s: any) => {
      if (!isUnconvertedQuotation(s)) return false;
      if (!q) return true;
      const custName = resolveSaleCustomerName(s).toLowerCase();
      const custCompany = resolveSaleCustomerCompany(s).toLowerCase();
      return (
        s.project_name?.toLowerCase().includes(q) ||
        s.df_doc_number?.toLowerCase().includes(q) ||
        custName.includes(q) ||
        custCompany.includes(q) ||
        s.service_product?.toLowerCase().includes(q)
      );
    });
  }, [sales, searchTerm]);

  const handleEditQuotation = async (sale: any) => {
    try {
      setLoadingId(sale.id);
      const fullSale = await api.getSaleById(sale.id);
      onOpenInStudio(buildDocDataFromSale(fullSale, settings, 'quotation'));
    } catch (err: any) {
      toast.error('Failed to open quotation: ' + (err?.message || 'Unknown error'));
    } finally {
      setLoadingId(null);
    }
  };

  const handleConvertToInvoice = async (sale: any) => {
    try {
      setLoadingId(sale.id);
      const [fullSale, nextInvNum] = await Promise.all([
        api.getSaleById(sale.id),
        api.getNextDocumentNumber('invoice')
      ]);
      onOpenInStudio(buildDocDataFromSale(fullSale, settings, 'invoice', nextInvNum));
      toast.success(`Prepared Tax Invoice ${nextInvNum} from quotation. Click Save Record to confirm.`);
    } catch (err: any) {
      toast.error('Failed to convert quotation: ' + (err?.message || 'Unknown error'));
    } finally {
      setLoadingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <FileSpreadsheet className="text-amber-600" /> Quotations History
          </h2>
          <p className="text-slate-500 text-sm mt-1">
            Browse proposals and quotations, edit them in Document Studio, or convert to a Tax Invoice.
          </p>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-4">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
            <input
              type="text"
              placeholder="Search by quote #, customer, or service..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:border-amber-400 transition-colors"
            />
          </div>
          <div className="text-xs font-semibold text-slate-400">{quotations.length} quotations</div>
        </div>

        {isLoading && sales.length === 0 ? (
          <div className="p-12 flex items-center justify-center gap-2 text-slate-400 text-sm font-semibold">
            <Loader2 className="animate-spin text-amber-600" size={20} />
            Loading quotations...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="text-left text-xs font-bold text-slate-500 uppercase p-4">Quote # &amp; Date</th>
                  <th className="text-left text-xs font-bold text-slate-500 uppercase p-4">Customer</th>
                  <th className="text-left text-xs font-bold text-slate-500 uppercase p-4">Scope / Items</th>
                  <th className="text-right text-xs font-bold text-slate-500 uppercase p-4">Quoted Total</th>
                  <th className="text-right text-xs font-bold text-slate-500 uppercase p-4">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {quotations.map((quote: any) => (
                  <tr key={quote.id} className="hover:bg-slate-50 transition-colors">
                    <td className="p-4">
                      <div className="font-mono font-black text-amber-700 text-sm">
                        {quote.project_name || `QUO-${quote.id}`}
                      </div>
                      <div className="text-xs text-slate-500 flex items-center gap-1 mt-1">
                        <Calendar size={12} />
                        {format(new Date(quote.created_at), 'dd MMM yyyy')}
                      </div>
                    </td>
                    <td className="p-4">
                      <div className="font-bold text-slate-800">{resolveSaleCustomerName(quote) || 'Direct Client'}</div>
                      <div className="text-xs text-slate-500">{resolveSaleCustomerCompany(quote)}</div>
                    </td>
                    <td className="p-4 text-sm text-slate-700 max-w-xs truncate" title={quote.service_product}>
                      {quote.service_product}
                    </td>
                    <td className="p-4 text-right font-black text-slate-800">
                      ₹{(quote.final_amount || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="p-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        disabled={loadingId === quote.id}
                        onClick={() => handleEditQuotation(quote)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-amber-50 text-amber-700 hover:bg-amber-100 rounded-lg text-xs font-bold transition-colors disabled:opacity-50"
                      >
                        {loadingId === quote.id ? <Loader2 size={13} className="animate-spin" /> : <Edit3 size={13} />}
                        Edit
                      </button>
                      <button
                        disabled={loadingId === quote.id}
                        onClick={() => handleConvertToInvoice(quote)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 rounded-lg text-xs font-bold transition-colors disabled:opacity-50"
                      >
                        <ArrowRightLeft size={13} />
                        Convert to Invoice
                      </button>
                      <button
                        onClick={() => {
                          if (window.confirm(`Delete quotation ${quote.project_name || quote.id}?`)) {
                            deleteMutation.mutate(quote.id);
                          }
                        }}
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                        title="Delete quotation"
                      >
                        <Trash2 size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
                {quotations.length === 0 && (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-slate-500">No quotations found.</td>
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

export default QuotationHistory;
