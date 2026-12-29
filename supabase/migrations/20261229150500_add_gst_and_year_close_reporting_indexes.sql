CREATE INDEX IF NOT EXISTS sales_gst_report_idx ON public.sales(company_id,invoice_date) WHERE status='POSTED' AND tax_mode='GST';
CREATE INDEX IF NOT EXISTS purchases_gst_report_idx ON public.purchases(company_id,bill_date) WHERE status='POSTED' AND tax_mode='GST';
CREATE INDEX IF NOT EXISTS sale_items_parent_idx ON public.sale_items(company_id,sale_id);
CREATE INDEX IF NOT EXISTS purchase_items_parent_idx ON public.purchase_items(company_id,purchase_id);
CREATE INDEX IF NOT EXISTS journal_lines_entry_idx ON public.journal_lines(company_id,journal_entry_id);
CREATE INDEX IF NOT EXISTS year_closings_company_dates_idx ON public.year_closings(company_id,start_date,end_date);