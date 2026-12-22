-- The hosted database carries this older constraint although no migration here
-- creates it. It rejects a final invoice fully covered by deposits, which has
-- nothing left to pay. invoices_amount_check already requires a positive net
-- amount for every other invoice, so removing the duplicate loosens nothing else.
alter table public.invoices drop constraint if exists invoices_amount_without_vat_positive;
