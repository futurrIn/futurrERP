import React, { useEffect, useState } from 'react';
import { ClipboardPaste, Plus, Trash2, X, Check } from 'lucide-react';
import { LineItem } from './types';
import { parseBulkItemsText } from './utils/itemTextParser';

interface BulkPasteItemsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApply: (items: LineItem[], mode: 'replace' | 'append') => void;
  defaultCategory?: string;
}

const SAMPLE_TEXT = `1. Unitree G1 Humanoid Robot - 2 x 90,000
2. Transformers Bumblebee Suit @ 28,000
3. Stage Setup & Operator Crew | 1 | 15000`;

export const BulkPasteItemsModal: React.FC<BulkPasteItemsModalProps> = ({
  isOpen,
  onClose,
  onApply,
  defaultCategory = 'Service'
}) => {
  const [rawText, setRawText] = useState('');
  const [parsedItems, setParsedItems] = useState<LineItem[]>([]);
  const [applyMode, setApplyMode] = useState<'replace' | 'append'>('replace');

  useEffect(() => {
    if (!isOpen) {
      setRawText('');
      setParsedItems([]);
      setApplyMode('replace');
    }
  }, [isOpen]);

  const handleTextChange = (text: string) => {
    setRawText(text);
    setParsedItems(parseBulkItemsText(text, defaultCategory));
  };

  const handleUpdateParsedItem = (id: string, updates: Partial<LineItem>) => {
    setParsedItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const next = { ...item, ...updates };
        next.amount = (Number(next.quantity) || 0) * (Number(next.rate) || 0);
        return next;
      })
    );
  };

  const handleRemoveRow = (id: string) => {
    setParsedItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleAddBlankRow = () => {
    setParsedItems((prev) => [
      ...prev,
      {
        id: `paste_manual_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        name: '',
        category: defaultCategory,
        quantity: 1,
        rate: 0,
        amount: 0
      }
    ]);
  };

  const handleConfirmApply = () => {
    const valid = parsedItems.filter((item) => item.name.trim().length > 0 || item.rate > 0);
    if (valid.length === 0) return;
    onApply(valid, applyMode);
    onClose();
  };

  if (!isOpen) return null;

  const totalPreview = parsedItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 animate-in fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 bg-slate-50/60">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
              <ClipboardPaste size={20} />
            </div>
            <div>
              <h3 className="font-bold text-base sm:text-lg text-slate-900">
                Paste Bulk Items Text
              </h3>
              <p className="text-xs text-slate-500">
                Paste from WhatsApp, Excel, or notes — automatically aligns Item Name, Quantity &amp; Price, and lets you edit before applying.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                Paste Items List (One Item Per Line)
              </label>
              <button
                type="button"
                onClick={() => handleTextChange(SAMPLE_TEXT)}
                className="text-xs font-bold text-purple-600 hover:text-purple-800 hover:underline"
              >
                Try Sample Format
              </button>
            </div>
            <textarea
              value={rawText}
              onChange={(e) => handleTextChange(e.target.value)}
              rows={5}
              placeholder={`Examples:\n1. Unitree G1 Robot - 2 x 90,000\n2. Transformers Suit @ 28000\nLED Screen | 2 | 15000\nOr paste rows directly from Excel / Google Sheets`}
              className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-xs sm:text-sm font-mono text-slate-800 outline-none focus:ring-2 focus:ring-purple-500/20 focus:bg-white"
            />
          </div>

          {/* Live Editable Preview Table */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                Parsed Items Preview ({parsedItems.length}) — Click any cell to edit
              </span>
              <button
                type="button"
                onClick={handleAddBlankRow}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition-colors"
              >
                <Plus size={13} /> Add Row
              </button>
            </div>

            {parsedItems.length === 0 ? (
              <div className="p-8 text-center bg-slate-50 border border-dashed border-slate-200 rounded-2xl text-xs text-slate-400 font-medium">
                Paste item lines above to see auto-aligned Item Name, Quantity, and Unit Rate here.
              </div>
            ) : (
              <div className="border border-slate-200 rounded-2xl overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="p-2.5 text-[11px] font-bold text-slate-500 uppercase w-8 text-center">#</th>
                      <th className="p-2.5 text-[11px] font-bold text-slate-500 uppercase">Item Name</th>
                      <th className="p-2.5 text-[11px] font-bold text-slate-500 uppercase w-32">Category</th>
                      <th className="p-2.5 text-[11px] font-bold text-slate-500 uppercase w-20">Qty</th>
                      <th className="p-2.5 text-[11px] font-bold text-slate-500 uppercase w-28">Rate (₹)</th>
                      <th className="p-2.5 text-[11px] font-bold text-slate-500 uppercase w-28 text-right">Total (₹)</th>
                      <th className="p-2.5 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedItems.map((item, idx) => (
                      <tr key={item.id} className="hover:bg-slate-50/70">
                        <td className="p-2 text-xs font-bold text-slate-400 text-center">{idx + 1}</td>
                        <td className="p-2">
                          <input
                            type="text"
                            value={item.name}
                            onChange={(e) => handleUpdateParsedItem(item.id, { name: e.target.value })}
                            placeholder="Item / Service name"
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 outline-none focus:border-purple-500"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="text"
                            value={item.category}
                            onChange={(e) => handleUpdateParsedItem(item.id, { category: e.target.value })}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-700 outline-none focus:border-purple-500"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            min="1"
                            value={item.quantity}
                            onChange={(e) => handleUpdateParsedItem(item.id, { quantity: Number(e.target.value) || 0 })}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-purple-500"
                          />
                        </td>
                        <td className="p-2">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={item.rate}
                            onChange={(e) => handleUpdateParsedItem(item.id, { rate: Number(e.target.value) || 0 })}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-purple-500"
                          />
                        </td>
                        <td className="p-2 text-right font-mono text-xs font-black text-slate-800">
                          ₹{(item.amount || 0).toLocaleString('en-IN')}
                        </td>
                        <td className="p-2 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveRow(item.id)}
                            className="p-1 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors"
                            title="Remove row"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-4 text-xs">
            <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
              <input
                type="radio"
                name="applyMode"
                checked={applyMode === 'replace'}
                onChange={() => setApplyMode('replace')}
                className="accent-purple-600"
              />
              Replace current items
            </label>
            <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
              <input
                type="radio"
                name="applyMode"
                checked={applyMode === 'append'}
                onChange={() => setApplyMode('append')}
                className="accent-purple-600"
              />
              Append to current items
            </label>
          </div>

          <div className="flex items-center justify-end gap-3">
            <div className="text-xs font-bold text-slate-600">
              Subtotal: <span className="font-mono font-black text-purple-700">₹{totalPreview.toLocaleString('en-IN')}</span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-200 rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={parsedItems.length === 0}
              onClick={handleConfirmApply}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-black transition-colors shadow-md disabled:opacity-50"
            >
              <Check size={14} />
              Apply {parsedItems.length > 0 ? `(${parsedItems.length} Items)` : 'Items'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default BulkPasteItemsModal;
