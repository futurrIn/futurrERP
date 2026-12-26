import React, { useEffect, useMemo, useState } from 'react';
import { useForm, useFieldArray } from 'react-hook-form';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/api';
import { toast } from 'react-hot-toast';
import {
  Loader2,
  Save,
  LayoutDashboard,
  ShoppingCart,
  User,
  IndianRupee,
  FileSpreadsheet,
  Plus,
  Trash2,
  Calendar,
  ClipboardPaste
} from 'lucide-react';
import { isUnconvertedQuotation } from '../../utils/accounting';
import { calculateDocumentTotals } from '../document-studio/utils/calculations';
import BulkPasteItemsModal from '../document-studio/BulkPasteItemsModal';
import { LineItem } from '../document-studio/types';
import { resolveSaleCustomerName } from '../../../shared/quotation';

const CATEGORIES = [
  'Product Sales',
  'Custom Services',
  'Hardware / IoT Projects',
  'Website Development Projects',
  'Software Development Projects',
  'Internship & Training Programs',
  'Monthly Recurring Services',
  'Component Sales'
];

interface NewSaleProps {
  onComplete: () => void;
  editData?: any;
  onCancel?: () => void;
}

const NewSale: React.FC<NewSaleProps> = ({ onComplete, editData, onCancel }) => {
  const queryClient = useQueryClient();
  const [selectedQuotationId, setSelectedQuotationId] = useState<string>('');
  const [loadingQuotation, setLoadingQuotation] = useState(false);
  const [isPasteModalOpen, setIsPasteModalOpen] = useState(false);

  const todayStr = new Date().toISOString().split('T')[0];

  const { data: customers = [] } = useQuery({ queryKey: ['customers'], queryFn: api.getCustomers });
  const { data: users = [] } = useQuery({ queryKey: ['users'], queryFn: api.getAllUsers });
  const { data: allSales = [] } = useQuery({ queryKey: ['sales'], queryFn: api.getSales });
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: api.getSettings });

  const quotations = useMemo(
    () => allSales.filter((s: any) => isUnconvertedQuotation(s)),
    [allSales]
  );

  const { register, handleSubmit, watch, reset, setValue, control } = useForm<any>({
    defaultValues: {
      customer_id: '',
      category: 'Product Sales',
      service_product: '',
      project_name: '',
      assigned_to: '',
      description: '',
      customerName: '',
      customerCompany: '',
      customerAddress: '',
      customerGst: '',
      dueDate: todayStr,
      venue: '',
      items: [
        {
          id: `item_${Date.now()}`,
          name: '',
          category: 'Service',
          quantity: 1,
          rate: 0,
          amount: 0
        }
      ],
      transportCharges: 0,
      discount: 0,
      gstType: 'exempt',
      gstRate: Number(settings?.default_tax_rate) || 18,
      sourceQuotationId: ''
    }
  });

  const { fields: itemFields, append: appendItem, remove: removeItem, replace: replaceItems } = useFieldArray({
    control,
    name: 'items'
  });

  const watchedItems = watch('items') || [];
  const watchedTransport = Number(watch('transportCharges') || 0);
  const watchedDiscount = Number(watch('discount') || 0);
  const watchedGstType = watch('gstType') || 'exempt';
  const watchedGstRate = Number(watch('gstRate') || 18);
  const watchedCustomerId = watch('customer_id');
  const category = watch('category');

  const totals = useMemo(() => {
    const normalizedItems = (watchedItems || []).map((item: any) => ({
      id: item.id || '',
      name: item.name || '',
      category: item.category || 'Service',
      quantity: Number(item.quantity) || 0,
      rate: Number(item.rate) || 0,
      amount: (Number(item.quantity) || 0) * (Number(item.rate) || 0)
    }));

    return calculateDocumentTotals({
      mode: 'invoice',
      documentNumber: '',
      issueDate: todayStr,
      dueDate: todayStr,
      customerName: '',
      customerCompany: '',
      customerAddress: '',
      customerEmail: '',
      customerPhone: '',
      customerGst: '',
      venue: '',
      bookingRef: '',
      items: normalizedItems,
      transportCharges: watchedTransport,
      discount: watchedDiscount,
      gstType: watchedGstType,
      gstRate: watchedGstRate,
      logoUrl: '',
      companyName: '',
      companyTagline: '',
      brandPreset: 'Neo-Core',
      badgeBg: 'dark',
      signatoryName: '',
      signatoryDesignation: '',
      termsAndConditions: '',
      bankDetails: { bankName: '', accountNumber: '', ifsc: '', accountHolder: '', upiId: '' }
    });
  }, [watchedItems, watchedTransport, watchedDiscount, watchedGstType, watchedGstRate, todayStr]);

  // Populate initial invoice number on new sale
  useEffect(() => {
    if (editData) return;
    api.getNextDocumentNumber('invoice')
      .then((num) => {
        if (!watch('project_name')) {
          setValue('project_name', num);
        }
      })
      .catch(() => {});
  }, [editData]);

  // Populate form when editing an existing sale
  useEffect(() => {
    if (!editData) return;
    const df = editData.dynamic_fields || {};
    const fullDoc = df.fullDocData || {};
    const existingItems =
      Array.isArray(df.items) && df.items.length > 0
        ? df.items.map((it: any, idx: number) => ({
            id: it.id || `item_${idx}_${Date.now()}`,
            name: it.name || '',
            category: it.category || 'Service',
            quantity: Number(it.quantity) || 1,
            rate: Number(it.rate) || 0,
            amount: Number(it.amount) || (Number(it.quantity) || 1) * (Number(it.rate) || 0)
          }))
        : [
            {
              id: `item_1`,
              name: editData.service_product || '',
              category: editData.category || 'Service',
              quantity: 1,
              rate: Number(editData.amount) || 0,
              amount: Number(editData.amount) || 0
            }
          ];

    reset({
      ...df,
      customer_id: editData.customer_id || '',
      category: editData.category || 'Product Sales',
      service_product: editData.service_product || '',
      project_name: editData.project_name || df.documentNumber || '',
      assigned_to: editData.assigned_to || '',
      description: editData.description || '',
      customerName: editData.customers?.name || df.customerName || fullDoc.customerName || '',
      customerCompany: editData.customers?.company || df.customerCompany || fullDoc.customerCompany || '',
      customerAddress:
        editData.customers?.dynamic_fields?.address ||
        df.customerAddress ||
        fullDoc.customerAddress ||
        df.venue ||
        '',
      customerGst: editData.customers?.gst || df.customerGst || fullDoc.customerGst || '',
      dueDate: df.dueDate || df.deliveryDate || fullDoc.dueDate || editData.created_at?.split('T')[0] || todayStr,
      venue: df.venue || fullDoc.venue || '',
      items: existingItems,
      transportCharges: Number(df.transportCharges ?? fullDoc.transportCharges) || 0,
      discount: Number(editData.discount ?? df.discount) || 0,
      gstType: df.gstType || (Number(editData.tax) > 0 ? 'cgst_sgst' : 'exempt'),
      gstRate: Number(df.gstRate ?? fullDoc.gstRate) || 18,
      sourceQuotationId: df.sourceQuotationId || ''
    });
  }, [editData, reset, todayStr]);

  // Auto-fill client fields when selecting a customer manually (for new sales without an active quotation override)
  const handleCustomerChange = (customerId: string) => {
    setValue('customer_id', customerId);
    const cust = customers.find((c: any) => String(c.id) === String(customerId));
    if (cust) {
      setValue('customerName', cust.name || '');
      setValue('customerCompany', cust.company || '');
      setValue('customerAddress', cust.dynamic_fields?.address || '');
      setValue('customerGst', cust.gst || '');
      if (!watch('venue') && cust.dynamic_fields?.address) {
        setValue('venue', cust.dynamic_fields.address);
      }
    }
  };

  // Load Quotation items & client/event fields automatically into New Sale
  const handleSelectQuotation = async (quoteIdStr: string) => {
    setSelectedQuotationId(quoteIdStr);
    if (!quoteIdStr) return;

    try {
      setLoadingQuotation(true);
      const [quote, nextInvNum] = await Promise.all([
        api.getSaleById(Number(quoteIdStr)),
        api.getNextDocumentNumber('invoice').catch(() => `INV-FUT-${Date.now().toString().slice(-4)}`)
      ]);
      if (!quote) return;

      const df = quote.dynamic_fields || {};
      const fullDoc = df.fullDocData || {};
      const quoteItems =
        Array.isArray(df.items) && df.items.length > 0
          ? df.items.map((it: any, idx: number) => ({
              id: it.id || `q_item_${idx}_${Date.now()}`,
              name: it.name || '',
              category: it.category || 'Service',
              quantity: Number(it.quantity) || 1,
              rate: Number(it.rate) || 0,
              amount: Number(it.amount) || (Number(it.quantity) || 1) * (Number(it.rate) || 0)
            }))
          : [
              {
                id: `q_item_1`,
                name: quote.service_product || '',
                category: quote.category || 'Service',
                quantity: 1,
                rate: Number(quote.amount) || 0,
                amount: Number(quote.amount) || 0
              }
            ];

      const customerAddr =
        quote.customers?.dynamic_fields?.address ||
        fullDoc.customerAddress ||
        df.customerAddress ||
        df.venue ||
        '';

      setValue('customer_id', quote.customer_id || '');
      setValue('category', quote.category === 'Quotation / Proposal' ? 'Product Sales' : quote.category || 'Product Sales');
      setValue('service_product', quote.service_product || quoteItems.map((i: any) => i.name).filter(Boolean).join(', '));
      setValue('project_name', nextInvNum);
      setValue('assigned_to', quote.assigned_to || '');
      setValue('description', quote.description || `Converted from Quotation ${df.documentNumber || quote.project_name || quote.id}`);
      setValue('customerName', quote.customers?.name || fullDoc.customerName || df.customerName || '');
      setValue('customerCompany', quote.customers?.company || fullDoc.customerCompany || df.customerCompany || '');
      setValue('customerAddress', customerAddr);
      setValue('customerGst', quote.customers?.gst || fullDoc.customerGst || df.customerGst || '');
      setValue('dueDate', fullDoc.dueDate || df.dueDate || todayStr);
      setValue('venue', fullDoc.venue || df.venue || customerAddr);
      setValue('transportCharges', Number(df.transportCharges ?? fullDoc.transportCharges) || 0);
      setValue('discount', Number(quote.discount ?? df.discount) || 0);
      setValue('gstType', df.gstType || (Number(quote.tax) > 0 ? 'cgst_sgst' : 'exempt'));
      setValue('gstRate', Number(df.gstRate ?? fullDoc.gstRate) || 18);
      setValue('sourceQuotationId', String(quote.id));
      replaceItems(quoteItems);

      toast.success(`Loaded ${quoteItems.length} item(s) from quotation ${df.documentNumber || quote.project_name || quote.id}`);
    } catch (err: any) {
      toast.error('Failed to load quotation: ' + (err?.message || 'Unknown error'));
    } finally {
      setLoadingQuotation(false);
    }
  };

  const mutation = useMutation({
    mutationFn: async (data: any) => {
      const normalizedItems = (data.items || [])
        .filter((it: any) => it.name?.trim() || Number(it.rate) > 0)
        .map((it: any, idx: number) => {
          const qty = Number(it.quantity) || 1;
          const rate = Number(it.rate) || 0;
          return {
            id: it.id || `item_${idx + 1}`,
            name: it.name?.trim() || 'Service / Item',
            category: it.category?.trim() || data.category || 'Service',
            quantity: qty,
            rate,
            amount: qty * rate
          };
        });

      const serviceSummary =
        data.service_product?.trim() ||
        normalizedItems.map((i: any) => i.name).join(', ') ||
        'Services';

      const docNumber =
        data.project_name?.trim() ||
        (await api.getNextDocumentNumber('invoice').catch(() => `INV-FUT-${Date.now().toString().slice(-4)}`));

      const existingDf = editData?.dynamic_fields || {};
      const dynamic_fields: any = {
        ...existingDf,
        documentNumber: docNumber,
        mode: 'invoice',
        issueDate: existingDf.issueDate || todayStr,
        dueDate: data.dueDate || todayStr,
        venue: data.venue?.trim() || '',
        customerName: data.customerName?.trim() || '',
        customerCompany: data.customerCompany?.trim() || '',
        customerAddress: data.customerAddress?.trim() || '',
        customerGst: data.customerGst?.trim() || '',
        items: normalizedItems,
        transportCharges: Number(data.transportCharges) || 0,
        discount: Number(data.discount) || 0,
        gstType: data.gstType || 'exempt',
        gstRate: Number(data.gstRate) || 18,
        sourceQuotationId: data.sourceQuotationId || existingDf.sourceQuotationId || null
      };

      if (data.category?.includes('Internship')) {
        Object.assign(dynamic_fields, {
          studentName: data.studentName || '',
          college: data.college || '',
          course: data.course || '',
          duration: data.duration || ''
        });
      } else if (data.category?.includes('Hardware')) {
        Object.assign(dynamic_fields, {
          componentsCost: data.componentsCost || '',
          developmentCost: data.developmentCost || ''
        });
      } else if (data.category?.includes('Monthly')) {
        Object.assign(dynamic_fields, {
          billingCycle: data.billingCycle || '',
          renewalDate: data.renewalDate || '',
          nextBillingDate: data.nextBillingDate || ''
        });
      }

      const payload: any = {
        customer_id: data.customer_id || null,
        category: data.category,
        service_product: serviceSummary,
        project_name: docNumber,
        assigned_to: data.assigned_to || null,
        description: data.description || '',
        amount: totals.subtotal,
        discount: totals.discount,
        tax: totals.totalTax,
        final_amount: totals.grandTotal,
        status: editData ? editData.status : 'Pending',
        dynamic_fields
      };

      if (editData?.id) {
        return api.updateSale(editData.id, payload);
      }
      return api.createSale(payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      queryClient.invalidateQueries({ queryKey: ['sales-documents'] });
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      toast.success(editData ? 'Sale / Invoice updated successfully!' : 'Sale / Invoice created successfully!');
      onComplete();
    },
    onError: (err: any) => {
      toast.error('Failed to save sale: ' + (err?.message || 'Unknown error'));
    }
  });

  const handleAddRow = () => {
    appendItem({
      id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: '',
      category: category || 'Service',
      quantity: 1,
      rate: 0,
      amount: 0
    });
  };

  const handleApplyPastedItems = (pasted: LineItem[], mode: 'replace' | 'append') => {
    if (mode === 'replace') {
      replaceItems(pasted);
    } else {
      const existingValid = watchedItems.filter((it: any) => it.name?.trim() || Number(it.rate) > 0);
      replaceItems([...existingValid, ...pasted]);
    }
    toast.success(`Added ${pasted.length} item(s) to sale`);
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-20 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-black text-slate-800 flex items-center gap-2">
          <ShoppingCart className="text-indigo-600" /> {editData ? 'Edit Sale / Invoice' : 'New Sale / Invoice'}
        </h2>
        {onCancel && (
          <button onClick={onCancel} className="px-4 py-2 text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg font-bold">
            Cancel Edit
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit((data) => mutation.mutate(data))} className="space-y-6">
        {/* Optional Quotation Importer (on New Sale) */}
        {!editData && (
          <div className="bg-amber-50/70 p-6 rounded-3xl border border-amber-200 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-black text-amber-950 flex items-center gap-2">
                <FileSpreadsheet className="text-amber-600" size={18} /> Load from Existing Quotation (Optional)
              </h3>
              {loadingQuotation && <Loader2 size={16} className="animate-spin text-amber-600" />}
            </div>
            <select
              value={selectedQuotationId}
              onChange={(e) => handleSelectQuotation(e.target.value)}
              className="w-full px-4 py-3 bg-white border border-amber-300 rounded-xl outline-none focus:ring-2 focus:ring-amber-500/20 font-semibold text-sm text-slate-800"
            >
              <option value="">-- Start Fresh (Or Choose a Quotation to Auto-Fill Items &amp; Details) --</option>
              {quotations.map((q: any) => (
                <option key={q.id} value={q.id}>
                  [{q.project_name || `QUO-${q.id}`}] {resolveSaleCustomerName(q) || 'Client'} — {q.service_product} (₹{(q.final_amount || 0).toLocaleString('en-IN')})
                </option>
              ))}
            </select>
            <p className="text-xs text-amber-800">
              Selecting a quotation automatically imports all line items, customer details, event date, venue, discount, and GST.
            </p>
          </div>
        )}

        {/* Customer & Receipt-Aligned Client / Event Details */}
        <div className="bg-white p-6 md:p-8 rounded-3xl border border-slate-200 shadow-sm space-y-6">
          <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2 border-b border-slate-100 pb-3">
            <User className="text-indigo-500" size={20} /> Customer &amp; Event Details (Synced with Receipts)
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="space-y-1.5 md:col-span-2">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">Select Registered Customer *</label>
              <select
                value={watchedCustomerId || ''}
                {...register('customer_id', {
                  required: true,
                  onChange: (e) => handleCustomerChange(e.target.value)
                })}
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500/20"
              >
                <option value="">-- Choose Existing Customer --</option>
                {customers.map((c: any) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.company ? `(${c.company})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Customer / Organization Name</label>
              <input {...register('customerName')} placeholder="Client name on invoice & receipt" className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none" />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Client Company / Department</label>
              <input {...register('customerCompany')} placeholder="e.g. Operations / Events Dept" className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none" />
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <label className="text-xs font-bold text-slate-700">Customer Billing Address</label>
              <input {...register('customerAddress')} placeholder="Full billing address" className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none" />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Client GSTIN / Tax ID</label>
              <input {...register('customerGst')} placeholder="e.g. 27AAAAA0000A1Z5 (Optional)" className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none uppercase" />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1">
                <Calendar size={13} className="text-indigo-500" /> Event / Delivery Date
              </label>
              <input type="date" {...register('dueDate')} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none" />
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <label className="text-xs font-bold text-slate-700">Location / Venue</label>
              <input {...register('venue')} placeholder="Event / deployment / delivery venue" className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none" />
            </div>
          </div>
        </div>

        {/* Sale & Invoice Metadata */}
        <div className="bg-white p-6 md:p-8 rounded-3xl border border-slate-200 shadow-sm space-y-6">
          <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2 border-b border-slate-100 pb-3">
            <LayoutDashboard className="text-indigo-500" size={20} /> Sale &amp; Invoice Details
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Invoice / Ref Number</label>
              <input {...register('project_name')} placeholder="INV-FUT-0101" className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none font-mono font-bold" />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Sale Category *</label>
              <select {...register('category', { required: true })} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none">
                {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Sale Title / Summary</label>
              <input {...register('service_product')} placeholder="Auto-filled from line items if left blank" className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none" />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Assigned To (Salesperson)</label>
              <select {...register('assigned_to')} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none">
                <option value="">-- Select Employee --</option>
                {users.filter((u: any) => u.is_active !== false).map((u: any) => (
                  <option key={u.id} value={u.id}>{u.fullName}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label className="text-xs font-bold text-slate-700">Notes / Description</label>
              <textarea {...register('description')} rows={2} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none" />
            </div>
          </div>

          {category?.includes('Internship') && (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-3 border-t border-slate-100">
              <input {...register('studentName')} placeholder="Student Name" className="px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm" />
              <input {...register('college')} placeholder="College" className="px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm" />
              <input {...register('course')} placeholder="Course" className="px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm" />
              <input {...register('duration')} placeholder="Duration" className="px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm" />
            </div>
          )}
        </div>

        {/* Line Items List */}
        <div className="bg-white p-6 md:p-8 rounded-3xl border border-slate-200 shadow-sm space-y-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-lg font-bold text-slate-800">Sale Line Items</h3>
              <p className="text-xs text-slate-500">Items automatically populate when you choose a quotation, paste a list, or add rows below.</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsPasteModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-bold transition-colors"
              >
                <ClipboardPaste size={14} /> Paste Items
              </button>
              <button
                type="button"
                onClick={handleAddRow}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-colors"
              >
                <Plus size={14} /> Add Item
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {itemFields.map((field, index) => {
              const rowQty = Number(watchedItems[index]?.quantity) || 0;
              const rowRate = Number(watchedItems[index]?.rate) || 0;
              const rowTotal = rowQty * rowRate;

              return (
                <div key={field.id} className="p-4 bg-slate-50 border border-slate-200 rounded-2xl grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="md:col-span-5 space-y-1">
                    <label className="text-[11px] font-bold text-slate-500 uppercase">Item / Service *</label>
                    <input
                      {...register(`items.${index}.name`, { required: true })}
                      placeholder="e.g. Unitree G1 Humanoid Robot"
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-semibold outline-none"
                    />
                  </div>
                  <div className="md:col-span-2 space-y-1">
                    <label className="text-[11px] font-bold text-slate-500 uppercase">Category</label>
                    <input
                      {...register(`items.${index}.category`)}
                      placeholder="Service"
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm outline-none"
                    />
                  </div>
                  <div className="md:col-span-1 space-y-1">
                    <label className="text-[11px] font-bold text-slate-500 uppercase">Qty</label>
                    <input
                      type="number"
                      min="1"
                      {...register(`items.${index}.quantity`)}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-bold outline-none"
                    />
                  </div>
                  <div className="md:col-span-2 space-y-1">
                    <label className="text-[11px] font-bold text-slate-500 uppercase">Rate (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      {...register(`items.${index}.rate`)}
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-bold outline-none"
                    />
                  </div>
                  <div className="md:col-span-2 flex items-center justify-between gap-2 pb-1">
                    <div className="text-right flex-1">
                      <div className="text-[10px] font-bold text-slate-400 uppercase">Amount</div>
                      <div className="text-sm font-black font-mono text-slate-800">₹{rowTotal.toLocaleString('en-IN')}</div>
                    </div>
                    {itemFields.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeItem(index)}
                        className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                        title="Remove item"
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Financial & Tax Calculation */}
        <div className="bg-white p-6 md:p-8 rounded-3xl border border-slate-200 shadow-sm space-y-6">
          <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2 border-b border-slate-100 pb-3">
            <IndianRupee className="text-indigo-500" size={20} /> Pricing &amp; GST Summary
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-5">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Transport / Logistics (₹)</label>
              <input type="number" step="0.01" {...register('transportCharges')} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none" />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Discount (₹)</label>
              <input type="number" step="0.01" {...register('discount')} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none" />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">GST Mode</label>
              <select {...register('gstType')} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none font-semibold">
                <option value="exempt">Exempt / No GST</option>
                <option value="cgst_sgst">CGST + SGST (Intra-State)</option>
                <option value="igst">IGST (Inter-State)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">GST Rate (%)</label>
              <input type="number" step="0.1" disabled={watchedGstType === 'exempt'} {...register('gstRate')} className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none disabled:opacity-50" />
            </div>
          </div>

          <div className="p-6 bg-indigo-50 rounded-2xl border border-indigo-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-indigo-900 font-bold text-lg">Final Invoice Amount</p>
              <p className="text-xs text-indigo-700">
                Items: ₹{totals.subtotal.toLocaleString('en-IN')}
                {totals.transportCharges > 0 ? ` + Transport: ₹${totals.transportCharges.toLocaleString('en-IN')}` : ''}
                {totals.discount > 0 ? ` - Discount: ₹${totals.discount.toLocaleString('en-IN')}` : ''}
                {totals.totalTax > 0 ? ` + GST: ₹${totals.totalTax.toLocaleString('en-IN')}` : ''}
              </p>
            </div>
            <div className="text-3xl sm:text-4xl font-black text-indigo-600 font-mono">
              ₹{totals.grandTotal.toLocaleString('en-IN')}
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-2 gap-3">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="px-8 py-3 rounded-2xl font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors"
            >
              Cancel
            </button>
          )}
          <button
            type="submit"
            disabled={mutation.isPending}
            className="bg-indigo-600 text-white px-8 py-3 rounded-2xl font-bold flex items-center gap-2 hover:bg-indigo-700 transition-colors shadow-lg shadow-indigo-200 disabled:opacity-50"
          >
            {mutation.isPending ? <Loader2 className="animate-spin" /> : <Save />}
            {editData ? 'Update Sale / Invoice' : 'Save Sale / Invoice'}
          </button>
        </div>
      </form>

      <BulkPasteItemsModal
        isOpen={isPasteModalOpen}
        onClose={() => setIsPasteModalOpen(false)}
        onApply={handleApplyPastedItems}
        defaultCategory={category || 'Service'}
      />
    </div>
  );
};

export default NewSale;
