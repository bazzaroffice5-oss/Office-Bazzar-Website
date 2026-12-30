'use client';

import React, { useState, useMemo } from 'react';
import Image from 'next/image';
import {
  RefreshCw,
  LogOut,
  Eye,
  Users,
  FileText,
  Mail,
  CheckCircle2,
  AlertCircle,
  X,
  Search,
  Calendar,
  Building2,
  Phone,
  MapPin,
  Package,
  Layers,
  TrendingUp,
  ChevronRight,
  Info,
  Clock,
} from 'lucide-react';
import {
  AnalyticsKPIs,
  DateRangePreset,
  QuoteLogRecord,
} from '@/lib/analytics/types';

interface AnalyticsDashboardClientProps {
  initialData: AnalyticsKPIs;
  adminEmail: string;
}

export default function AnalyticsDashboardClient({
  initialData,
  adminEmail,
}: AnalyticsDashboardClientProps) {
  const [data, setData] = useState<AnalyticsKPIs>(initialData);
  const [dateRange, setDateRange] = useState<DateRangePreset>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'delivered' | 'marketing_sent' | 'customer_sent' | 'failed'>('all');
  const decodeEntities = (input: string): string =>
    input
      .replace(/&nbsp;|&#160;|&#x0*a0;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
        const cp = parseInt(hex, 16);
        return Number.isFinite(cp) && cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' ';
      })
      .replace(/&#(\d+);/g, (_, dec) => {
        const cp = parseInt(dec, 10);
        return Number.isFinite(cp) && cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' ';
      });

  const truncateWordBoundary = (text: string, maxLen: number): string => {
    if (text.length <= maxLen) return text;
    const cut = text.slice(0, maxLen);
    const lastSpace = cut.lastIndexOf(' ');
    return (lastSpace >= Math.floor(maxLen * 0.5) ? cut.slice(0, lastSpace) : cut).trim();
  };

  const sanitizeDisplayText = (value: unknown, fallback = '', maxLen = 400): string => {
    if (value === null || value === undefined) return fallback;
    const cleaned = decodeEntities(String(value))
      .replace(/<[^>]*>/g, ' ')
      .replace(/[<>]/g, ' ')
      .replace(/[\u0000-\u001F\u007F]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned ? truncateWordBoundary(cleaned, maxLen) : fallback;
  };

  const sanitizeCompanyDisplay = (value: unknown, fallback = 'Direct Procurement'): string => {
    const cleaned = sanitizeDisplayText(value, '', 240);
    if (!cleaned || cleaned.length < 2) return fallback;
    const looksLikeNonCompany =
      cleaned.length > 80 ||
      cleaned.split(/\s+/).length > 10 ||
      /\b(search\s+console|confirmation\s+required|verify\s+your|unsubscribe|view\s+in\s+browser|do\s+not\s+reply|we\s+have\s+received|thank\s+you\s+for|click\s+here|google\s+search|has\s+been|is\s+required|subject\s*:)\b/i.test(
        cleaned
      );
    return looksLikeNonCompany ? fallback : truncateWordBoundary(cleaned, 80) || fallback;
  };

  const [selectedQuote, setSelectedQuote] = useState<QuoteLogRecord | null>(null);
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Fetch updated metrics when dateRange changes or refresh is clicked
  const loadData = async (range: DateRangePreset) => {
    setRefreshing(true);
    try {
      const res = await fetch(`/api/analytics-admin/data?range=${range}`, { cache: 'no-store' });
      const json = await res.json();
      if (res.ok && json.success && json.data) {
        setData(json.data);
        showToast('success', `Metrics synchronized for "${range.toUpperCase()}" range.`);
      } else {
        showToast('error', json.error || 'Failed to refresh analytics data.');
      }
    } catch {
      showToast('error', 'Network error while contacting analytics API.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleRangeChange = (range: DateRangePreset) => {
    setDateRange(range);
    loadData(range);
  };

  const handleRefresh = () => {
    loadData(dateRange);
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/analytics-admin/logout', { method: 'POST' });
    } catch (err) {
      console.warn('[Logout Notice]:', err);
    } finally {
      window.location.replace('/analytics-admin-panel?t=' + Date.now());
    }
  };

  const showToast = (type: 'success' | 'error', text: string) => {
    setToastMessage({ type, text });
    setTimeout(() => {
      setToastMessage(null);
    }, 4000);
  };

  // Filter quotes by search and status
  const filteredQuotes = useMemo(() => {
    return data.quotes.filter((q) => {
      // 1. Search filter
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase().trim();
        const matchName = q.customer_name.toLowerCase().includes(query);
        const matchCompany = sanitizeCompanyDisplay(q.company_name, '').toLowerCase().includes(query);
        const matchEmail = q.email.toLowerCase().includes(query);
        const matchPhone = q.phone.includes(query);
        const matchNumber = (q.quotation_number || q.id).toLowerCase().includes(query);
        const matchProduct = q.products.some((p) => p.name.toLowerCase().includes(query) || (p.sku && p.sku.toLowerCase().includes(query)));

        if (!matchName && !matchCompany && !matchEmail && !matchPhone && !matchNumber && !matchProduct) {
          return false;
        }
      }

      // 2. Status filter
      const mktStatus = q.marketing_status || q.recipient_2_status || q.recipient_1_status || 'pending';
      const custStatus = q.customer_email_status || 'pending';

      if (statusFilter === 'delivered') {
        return mktStatus === 'sent' && custStatus === 'sent';
      }
      if (statusFilter === 'marketing_sent') {
        return mktStatus === 'sent';
      }
      if (statusFilter === 'customer_sent') {
        return custStatus === 'sent';
      }
      if (statusFilter === 'failed') {
        return mktStatus === 'failed' || custStatus === 'failed';
      }

      return true;
    });
  }, [data.quotes, searchQuery, statusFilter]);

  const marketingStats = useMemo(() => {
    return data.marketingRecipient || data.recipient2 || {
      email: 'marketing@officebazzar.com',
      role: 'Marketing Lead Desk',
      sentCount: data.totalQuoteRequests,
      failedCount: 0,
    };
  }, [data.marketingRecipient, data.recipient2, data.totalQuoteRequests]);

  const customerConfirmationsCount = useMemo(() => {
    return data.quotes.filter((q) => q.customer_email_status === 'sent').length;
  }, [data.quotes]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col font-sans selection:bg-[#ea580c] selection:text-white">
      {/* 1. Official Office Bazzar Navigation Bar */}
      <header className="border-b border-slate-200 bg-white sticky top-0 z-40 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-[72px] flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <div className="flex items-center shrink-0 cursor-default select-none" title="Office Bazzar Admin Portal">
              <Image
                src="/images/officebazzar-logo-transparent.webp"
                alt="OfficeBazzar Logo"
                width={160}
                height={45}
                className="w-[110px] sm:w-[130px] h-auto object-contain"
                priority
              />
            </div>

            <div className="h-6 w-px bg-slate-200 hidden sm:block shrink-0" />

            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs sm:text-sm font-bold text-slate-900 tracking-tight truncate">
                Quote &amp; Traffic Analytics
              </span>
              <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-[#057a3b] border border-emerald-200 shrink-0">
                Live Cloud Metrics
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Date range filter pills */}
            <div className="hidden md:flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-semibold">
              {(['today', '7d', '30d', 'all'] as DateRangePreset[]).map((r) => (
                <button
                  key={r}
                  onClick={() => handleRangeChange(r)}
                  className={`px-3 py-1.5 rounded-lg transition-all capitalize cursor-pointer ${
                    dateRange === r
                      ? 'bg-white text-slate-900 shadow-xs font-bold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {r === 'all' ? 'All Time' : r === '7d' ? '7 Days' : r === '30d' ? '30 Days' : 'Today'}
                </button>
              ))}
            </div>

            <button
              onClick={handleRefresh}
              disabled={refreshing}
              className="p-2 sm:px-3 sm:py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer border border-slate-200"
              title="Refresh Live Analytics"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-[#ea580c]' : 'text-slate-600'}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            <button
              onClick={handleLogout}
              className="flex items-center gap-1.5 text-xs font-semibold bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 px-3 py-2 rounded-xl transition-colors cursor-pointer"
              title="Sign Out of Analytics Dashboard"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 space-y-6">
        {/* Toast message */}
        {toastMessage && (
          <div
            className={`fixed top-5 right-5 z-50 p-4 rounded-xl shadow-xl flex items-center gap-3 border backdrop-blur-md animate-in fade-in slide-in-from-top-4 duration-200 max-w-md ${
              toastMessage.type === 'success'
                ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                : 'bg-rose-50 text-rose-900 border-rose-300'
            }`}
          >
            {toastMessage.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-[#057a3b] shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
            )}
            <span className="text-xs sm:text-sm font-medium">{toastMessage.text}</span>
            <button onClick={() => setToastMessage(null)} className="ml-auto text-slate-400 hover:text-slate-600">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Mobile Date Range selector */}
        <div className="flex md:hidden items-center justify-between bg-white p-3 rounded-2xl border border-slate-200">
          <span className="text-xs font-bold text-slate-600 uppercase tracking-wider">Date Period:</span>
          <div className="flex items-center gap-1 text-xs">
            {(['today', '7d', '30d', 'all'] as DateRangePreset[]).map((r) => (
              <button
                key={r}
                onClick={() => handleRangeChange(r)}
                className={`px-2.5 py-1 rounded-lg capitalize ${
                  dateRange === r ? 'bg-slate-900 text-white font-bold' : 'text-slate-600'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        {/* 2. 4 Core KPI Cards */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* KPI 1: Website Views & Unique Visitors */}
          <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs hover:shadow-xs transition-shadow">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                Website Views &amp; Visitors
              </span>
              <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                <Eye className="w-4 h-4" />
              </div>
            </div>
            <div className="text-3xl font-extrabold text-slate-900 tracking-tight">
              {data.totalPageViews.toLocaleString()}
            </div>
            <div className="flex items-center gap-1.5 mt-2 text-xs text-slate-600 font-medium">
              <Users className="w-3.5 h-3.5 text-blue-500" />
              <span>
                <strong>{data.uniqueVisitors.toLocaleString()}</strong> unique visitors
              </span>
            </div>
          </div>

          {/* KPI 2: Total Quote Requests Received */}
          <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs hover:shadow-xs transition-shadow">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                Total Quote Requests
              </span>
              <div className="w-8 h-8 rounded-xl bg-amber-50 text-[#ea580c] flex items-center justify-center">
                <FileText className="w-4 h-4" />
              </div>
            </div>
            <div className="text-3xl font-extrabold text-slate-900 tracking-tight">
              {data.totalQuoteRequests.toLocaleString()}
            </div>
            <p className="text-xs text-slate-500 mt-2 font-medium">
              Real customer RFQ submissions
            </p>
          </div>

          {/* KPI 3: Quotes Sent to Marketing Lead Desk */}
          <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs hover:shadow-xs transition-shadow">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 truncate max-w-[190px]" title={marketingStats.email}>
                Quotes: {marketingStats.email}
              </span>
              <div className="w-8 h-8 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
                <Mail className="w-4 h-4" />
              </div>
            </div>
            <div className="text-3xl font-extrabold text-purple-700 tracking-tight">
              {marketingStats.sentCount.toLocaleString()}
            </div>
            <div className="flex items-center justify-between text-xs mt-2 text-slate-600 font-medium">
              <span>{marketingStats.role}</span>
              <span className="text-purple-700 bg-purple-50 px-2 py-0.5 rounded-md font-bold text-[10px]">
                {marketingStats.failedCount > 0
                  ? `${marketingStats.failedCount} Failed`
                  : marketingStats.sentCount > 0
                  ? '100% OK'
                  : 'No Dispatches'}
              </span>
            </div>
          </div>

          {/* KPI 4: Customer Confirmation Emails */}
          <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-2xs hover:shadow-xs transition-shadow">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                Customer Confirmations
              </span>
              <div className="w-8 h-8 rounded-xl bg-emerald-50 text-[#057a3b] flex items-center justify-center">
                <CheckCircle2 className="w-4 h-4" />
              </div>
            </div>
            <div className="text-3xl font-extrabold text-[#057a3b] tracking-tight">
              {customerConfirmationsCount.toLocaleString()}
            </div>
            <div className="flex items-center justify-between text-xs mt-2 text-slate-600 font-medium">
              <span>Customer Inboxes</span>
              <span className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md font-bold text-[10px]">
                Direct to Buyer
              </span>
            </div>
          </div>
        </section>

        {/* 3. Quote Requests Table Section */}
        <section className="bg-white border border-slate-200/90 rounded-2xl shadow-2xs overflow-hidden">
          <div className="p-4 sm:p-6 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 tracking-tight flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#ea580c]" />
                Customer Quote Requests ({filteredQuotes.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Every real quotation submission recorded with customer details, requested products, and email dispatch status
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              {/* Search */}
              <div className="relative min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search customer, phone, quote..."
                  className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-[#ea580c] focus:bg-white transition-all"
                />
              </div>

              {/* Status filter */}
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-slate-700 font-medium focus:outline-none focus:border-[#ea580c]"
              >
                <option value="all">All Delivery Statuses</option>
                <option value="delivered">Both Sent (Marketing &amp; Customer)</option>
                <option value="marketing_sent">Marketing Alert Sent Only</option>
                <option value="customer_sent">Customer Confirmation Sent Only</option>
                <option value="failed">Delivery Issues</option>
              </select>
            </div>
          </div>

          {/* Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700 border-collapse">
              <thead>
                <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                  <th className="py-3 px-4">Date / Time (IST)</th>
                  <th className="py-3 px-4">Quote Ref</th>
                  <th className="py-3 px-4">Customer &amp; Company</th>
                  <th className="py-3 px-4">Contact Info</th>
                  <th className="py-3 px-4">Requested Products</th>
                  <th className="py-3 px-4 text-center">Customer Email</th>
                  <th className="py-3 px-4 text-center">Marketing Email</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {filteredQuotes.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400">
                      <div className="max-w-xs mx-auto flex flex-col items-center">
                        <FileText className="w-8 h-8 text-slate-300 mb-2" />
                        <span className="text-sm font-semibold text-slate-700">No quote requests found</span>
                        <span className="text-xs text-slate-500 mt-1">
                          {searchQuery
                            ? 'Try clearing the search query or status filter.'
                            : 'Real customer quote requests will appear here as soon as they are submitted.'}
                        </span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredQuotes.map((q) => {
                    const mktStatus = q.marketing_status || q.recipient_2_status || q.recipient_1_status || 'pending';
                    const mktErr = q.marketing_error || q.recipient_2_error || q.recipient_1_error;
                    const custStatus = q.customer_email_status || 'pending';
                    const custErr = q.customer_email_error;

                    return (
                      <tr key={q.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          <div className="font-semibold text-slate-900">{q.created_at_ist.split(',')[0]}</div>
                          <div className="text-[10px] text-slate-400">{q.created_at_ist.split(',')[1] || ''}</div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="font-mono font-bold text-[#004b87] bg-blue-50/80 px-2 py-0.5 rounded-md border border-blue-200/60">
                            {q.quotation_number || q.id}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">{sanitizeDisplayText(q.customer_name, 'Customer')}</div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                            <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                            <span
                              className="truncate max-w-[150px]"
                              title={sanitizeCompanyDisplay(q.company_name, 'Direct Procurement')}
                            >
                              {sanitizeCompanyDisplay(q.company_name, 'Direct Procurement')}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-[11px]">
                          <div><a href={`tel:${q.phone}`} className="text-slate-800 hover:text-[#004b87]">{q.phone}</a></div>
                          <div className="text-slate-500 truncate max-w-[160px]"><a href={`mailto:${q.email}`} className="hover:underline">{q.email}</a></div>
                        </td>
                        <td className="py-3 px-4 max-w-[200px]">
                          <div className="font-semibold text-slate-900 truncate">
                            {q.products.length > 0 ? q.products[0].name : 'Custom Item'}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {q.products.length} item{q.products.length !== 1 ? 's' : ''} total
                          </div>
                        </td>
                        <td className="py-3 px-4 text-center whitespace-nowrap">
                          <div className="inline-flex flex-col items-center gap-0.5">
                            {custStatus === 'sent' ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-[#057a3b] border border-emerald-200">
                                <CheckCircle2 className="w-3 h-3" /> Sent
                              </span>
                            ) : custStatus === 'failed' ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200" title={custErr || 'Customer confirmation email failed'}>
                                <AlertCircle className="w-3 h-3" /> Failed
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">
                                Pending
                              </span>
                            )}
                            {custStatus === 'sent' && q.customer_email_provider && (
                              <span className="text-[9px] font-mono text-slate-400">
                                via {q.customer_email_provider}
                              </span>
                            )}
                            {custStatus === 'failed' && q.customer_email_provider && (
                              <span className="text-[9px] font-mono text-rose-400" title={custErr || undefined}>
                                failed ({q.customer_email_provider})
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-center whitespace-nowrap">
                          <div className="inline-flex flex-col items-center gap-0.5">
                            {mktStatus === 'sent' ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                                <CheckCircle2 className="w-3 h-3" /> Sent
                              </span>
                            ) : mktStatus === 'failed' ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200" title={mktErr || 'Marketing alert email failed'}>
                                <AlertCircle className="w-3 h-3" /> Failed
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">
                                Pending
                              </span>
                            )}
                            {mktStatus === 'sent' && q.marketing_provider && (
                              <span className="text-[9px] font-mono text-slate-400">
                                via {q.marketing_provider}
                              </span>
                            )}
                            {mktStatus === 'failed' && q.marketing_provider && (
                              <span className="text-[9px] font-mono text-rose-400" title={mktErr || undefined}>
                                failed ({q.marketing_provider})
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            onClick={() => setSelectedQuote(q)}
                            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:text-[#ea580c] hover:border-[#ea580c]/50 transition-colors shadow-2xs cursor-pointer"
                          >
                            View Details
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* 5. Page Views Breakdown Section */}
        <section className="bg-white border border-slate-200/90 rounded-2xl shadow-2xs p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-4 mb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 tracking-tight flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-[#004b87]" />
                Page Views Breakdown ({data.pageBreakdown.length} Paths)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Real anonymous visitor volume and unique sessions per website route
              </p>
            </div>
            <span className="text-xs font-semibold text-slate-600 bg-slate-50 px-3 py-1 rounded-full border border-slate-200 self-start sm:self-auto">
              Total Recorded Views: <strong>{data.totalPageViews}</strong>
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-700 border-collapse">
              <thead>
                <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                  <th className="py-2.5 px-3">Page Path</th>
                  <th className="py-2.5 px-3 text-right">Views</th>
                  <th className="py-2.5 px-3 text-right">Unique Visitors</th>
                  <th className="py-2.5 px-3 w-40">Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {data.pageBreakdown.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-400">
                      No page views recorded yet in this time window.
                    </td>
                  </tr>
                ) : (
                  data.pageBreakdown.slice(0, 15).map((p) => (
                    <tr key={p.path} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 truncate max-w-xs sm:max-w-md">
                        {p.path}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                        {p.views.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-600">
                        {p.uniqueVisitors.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 bg-slate-100 rounded-full h-1.5 overflow-hidden">
                            <div
                              className="bg-[#004b87] h-full rounded-full"
                              style={{ width: `${Math.min(100, p.percentage)}%` }}
                            />
                          </div>
                          <span className="text-[10px] text-slate-500 font-bold w-7 text-right">
                            {p.percentage}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>

      {/* Quote Details Slide-Over Drawer / Modal */}
      {selectedQuote && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50/80">
              <div className="flex items-center gap-2.5">
                <span className="font-mono font-bold text-base text-[#004b87] bg-white px-2.5 py-1 rounded-lg border border-slate-200">
                  {selectedQuote.quotation_number || selectedQuote.id}
                </span>
                <span className="text-xs text-slate-500 font-medium">
                  {selectedQuote.created_at_ist}
                </span>
              </div>
              <button
                onClick={() => setSelectedQuote(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/50 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="p-5 sm:p-6 overflow-y-auto space-y-5 text-xs text-slate-700">
              {/* Customer Info Grid */}
              <div className="bg-slate-50 rounded-xl p-4 border border-slate-200/80 space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 mb-2">
                  Customer &amp; Enterprise Procurement Details
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-slate-400 block text-[11px]">Customer Name:</span>
                    <span className="font-bold text-slate-900 text-sm">{sanitizeDisplayText(selectedQuote.customer_name, 'Customer')}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[11px]">Company Name:</span>
                    <span className="font-bold text-slate-900 break-words">
                      {sanitizeCompanyDisplay(selectedQuote.company_name, 'Enterprise Client')}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[11px]">Phone:</span>
                    <a href={`tel:${selectedQuote.phone}`} className="font-bold text-[#004b87] hover:underline">
                      {selectedQuote.phone}
                    </a>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[11px]">Email:</span>
                    <a href={`mailto:${selectedQuote.email}`} className="font-bold text-[#004b87] hover:underline">
                      {selectedQuote.email}
                    </a>
                  </div>
                  {selectedQuote.delivery_location && (
                    <div className="sm:col-span-2">
                      <span className="text-slate-400 block text-[11px]">Delivery Location:</span>
                      <span className="font-medium text-slate-800 break-words">
                        {sanitizeDisplayText(selectedQuote.delivery_location)} {selectedQuote.pincode ? `(PIN: ${sanitizeDisplayText(selectedQuote.pincode)})` : ''}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Message */}
              {selectedQuote.message && (
                <div className="p-3 bg-amber-50/60 border border-amber-200/60 rounded-xl">
                  <span className="text-[11px] font-bold text-amber-900 uppercase block mb-1">
                    Customer Requirements / Notes:
                  </span>
                  <p className="text-xs text-amber-950 whitespace-pre-wrap break-words">{sanitizeDisplayText(selectedQuote.message)}</p>
                </div>
              )}

              {/* Products Table */}
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 mb-2">
                  Requested Items ({selectedQuote.products.length})
                </h3>
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10px]">
                      <tr>
                        <th className="p-2.5">Item &amp; SKU</th>
                        <th className="p-2.5 text-center">Quantity</th>
                        <th className="p-2.5 text-right">Unit Price</th>
                        <th className="p-2.5 text-right">Line Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-medium">
                      {selectedQuote.products.map((p, idx) => (
                        <tr key={idx}>
                          <td className="p-2.5">
                            <div className="font-semibold text-slate-900">{p.name}</div>
                            {p.sku && <div className="text-[10px] font-mono text-slate-400">{p.sku}</div>}
                          </td>
                          <td className="p-2.5 text-center font-bold">
                            {p.quantity} {p.packSize || 'Units'}
                          </td>
                          <td className="p-2.5 text-right text-slate-600">
                            ₹{p.unitPrice?.toLocaleString('en-IN') || '0'}
                          </td>
                          <td className="p-2.5 text-right font-bold text-slate-900">
                            ₹{p.totalPrice?.toLocaleString('en-IN') || '0'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    {selectedQuote.total_amount !== undefined && (
                      <tfoot className="bg-slate-50 border-t border-slate-200 font-bold">
                        <tr>
                          <td colSpan={3} className="p-2.5 text-right text-slate-700">Total Indicative Amount:</td>
                          <td className="p-2.5 text-right text-[#004b87] text-sm font-extrabold">
                            ₹{selectedQuote.total_amount.toLocaleString('en-IN')}
                          </td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>

              {/* Quotation Notification Delivery Audit */}
              <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 mb-2">
                  Quotation Notification Delivery Audit
                </h3>

                {/* 1. Customer Confirmation Email */}
                <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-slate-200">
                  <div className="flex items-center gap-2">
                    <Mail className="w-4 h-4 text-emerald-600" />
                    <div>
                      <div className="font-bold text-slate-900 text-[11px]">{selectedQuote.email}</div>
                      <div className="text-[10px] text-slate-500">
                        Customer Confirmation Email
                        {selectedQuote.customer_email_provider ? (
                          <span className="ml-1.5 font-mono text-slate-400">
                            • {selectedQuote.customer_email_status === 'sent' ? 'via' : 'attempted'} {selectedQuote.customer_email_provider}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                      selectedQuote.customer_email_status === 'sent'
                        ? 'bg-emerald-50 text-[#057a3b] border border-emerald-200'
                        : selectedQuote.customer_email_status === 'failed'
                        ? 'bg-rose-50 text-rose-700 border border-rose-200'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {selectedQuote.customer_email_status === 'sent'
                      ? 'SENT'
                      : selectedQuote.customer_email_status === 'failed'
                      ? 'FAILED'
                      : 'PENDING'}
                  </span>
                </div>
                {selectedQuote.customer_email_error && selectedQuote.customer_email_status === 'failed' && (
                  <div className="text-[10px] text-rose-600 bg-rose-50/80 p-2 rounded-lg border border-rose-200 font-mono break-words">
                    <strong>Error:</strong> {selectedQuote.customer_email_error}
                  </div>
                )}

                {/* 2. Marketing Lead Desk (marketing@officebazzar.com) */}
                <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-slate-200">
                  <div className="flex items-center gap-2">
                    <Mail className="w-4 h-4 text-purple-600" />
                    <div>
                      <div className="font-bold text-slate-900 text-[11px]">
                        {selectedQuote.marketing_email || 'marketing@officebazzar.com'}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        Marketing Lead Desk (Internal Alert)
                        {selectedQuote.marketing_provider ? (
                          <span className="ml-1.5 font-mono text-slate-500">
                            • {(selectedQuote.marketing_status || selectedQuote.recipient_2_status || selectedQuote.recipient_1_status) === 'sent' ? 'via' : 'attempted'} {selectedQuote.marketing_provider}
                          </span>
                        ) : null}
                      </div>
                      {selectedQuote.marketing_message_id && (
                        <div className="text-[9px] font-mono text-slate-400 truncate max-w-[260px]" title={selectedQuote.marketing_message_id}>
                          ID: {selectedQuote.marketing_message_id}
                        </div>
                      )}
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                      (selectedQuote.marketing_status || selectedQuote.recipient_2_status || selectedQuote.recipient_1_status) === 'sent'
                        ? 'bg-purple-50 text-purple-700 border border-purple-200'
                        : (selectedQuote.marketing_status || selectedQuote.recipient_2_status || selectedQuote.recipient_1_status) === 'failed'
                        ? 'bg-rose-50 text-rose-700 border border-rose-200'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {(selectedQuote.marketing_status || selectedQuote.recipient_2_status || selectedQuote.recipient_1_status) === 'sent'
                      ? 'SENT'
                      : (selectedQuote.marketing_status || selectedQuote.recipient_2_status || selectedQuote.recipient_1_status) === 'failed'
                      ? 'FAILED'
                      : 'PENDING'}
                  </span>
                </div>
                {(selectedQuote.marketing_error || selectedQuote.recipient_2_error || selectedQuote.recipient_1_error) &&
                  (selectedQuote.marketing_status === 'failed' || selectedQuote.recipient_2_status === 'failed' || selectedQuote.recipient_1_status === 'failed') && (
                  <div className="text-[10px] text-rose-600 bg-rose-50/80 p-2 rounded-lg border border-rose-200 font-mono break-words">
                    <strong>Error:</strong> {selectedQuote.marketing_error || selectedQuote.recipient_2_error || selectedQuote.recipient_1_error}
                  </div>
                )}

                {/* 3. Zoho CRM Sync Status (separated from Email Delivery) */}
                <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-slate-200">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[#004b87]" />
                    <div>
                      <div className="font-bold text-slate-900 text-[11px]">Zoho CRM Lead / Quote Sync</div>
                      <div className="text-[10px] text-slate-500">CRM Pipeline Record Status (Independent of Email)</div>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                      String(selectedQuote.sync_status ?? '').toUpperCase() === 'SYNCED'
                        ? 'bg-emerald-50 text-[#057a3b] border border-emerald-200'
                        : String(selectedQuote.sync_status ?? '').toUpperCase() === 'FAILED'
                        ? 'bg-rose-50 text-rose-700 border border-rose-200'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}
                  >
                    {String(selectedQuote.sync_status || 'PENDING').toUpperCase()}
                  </span>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-200 bg-slate-50/50 flex justify-end">
              <button
                onClick={() => setSelectedQuote(null)}
                className="px-4 py-2 bg-slate-900 text-white font-bold text-xs rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Close Details
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
