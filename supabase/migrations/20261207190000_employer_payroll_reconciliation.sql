-- Zari employer payroll reconciliation - coordinated migration
-- Monetary values are integer cents (ZAR minor units).
-- Apply only after reviewing this migration in staging.
-- This migration does not change Storage policies; the Edge Function handles proof files.
BEGIN;

-- 1) Payroll batch metadata and reference.
ALTER TABLE public.employer_payroll_batches
  ADD COLUMN IF NOT EXISTS batch_reference text,
  ADD COLUMN IF NOT EXISTS payment_date date,
  ADD COLUMN IF NOT EXISTS proof_file_path text,
  ADD COLUMN IF NOT EXISTS verified_amount bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rejection_reason text;

UPDATE public.employer_payroll_batches
SET batch_reference = 'ZPB-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
WHERE batch_reference IS NULL;
ALTER TABLE public.employer_payroll_batches
  ALTER COLUMN batch_reference SET DEFAULT ('ZPB-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))),
  ALTER COLUMN batch_reference SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS employer_payroll_batches_reference_uidx
  ON public.employer_payroll_batches(batch_reference);

DO $$ BEGIN
  ALTER TABLE public.employer_payroll_batches ADD CONSTRAINT employer_payroll_batches_verified_amount_nonnegative CHECK (verified_amount >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Existing schema only guarantees uniqueness within a batch. We deliberately do not
-- add a global unique constraint here: legacy duplicate rows must not block deployment.
-- Batch generation serializes per employer and excludes any repayment already in a batch.

-- 2) Link ledger transactions to their repayment. Existing transactions remain valid (NULL repayment_id).
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS repayment_id uuid;
DO $$ BEGIN
  ALTER TABLE public.transactions ADD CONSTRAINT transactions_repayment_id_fkey
    FOREIGN KEY (repayment_id) REFERENCES public.repayments(id) ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS transactions_repayment_id_idx ON public.transactions(repayment_id) WHERE repayment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS transactions_loan_created_idx ON public.transactions(loan_id, created_at);

-- 3) Immutable receipt history, repayment allocations, and employer credit.
CREATE TABLE IF NOT EXISTS public.employer_payroll_reconciliations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.employer_payroll_batches(id) ON DELETE RESTRICT,
  employer_id uuid NOT NULL REFERENCES public.employers(id) ON DELETE RESTRICT,
  amount_received bigint NOT NULL CHECK (amount_received > 0),
  received_on date NOT NULL DEFAULT CURRENT_DATE,
  bank_reference text, notes text,
  verified_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  verified_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS employer_payroll_reconciliations_batch_idx
  ON public.employer_payroll_reconciliations(batch_id, verified_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS employer_payroll_reconciliations_bank_ref_uidx
  ON public.employer_payroll_reconciliations(lower(btrim(bank_reference)))
  WHERE bank_reference IS NOT NULL AND btrim(bank_reference) <> '';

CREATE TABLE IF NOT EXISTS public.employer_payroll_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reconciliation_id uuid NOT NULL REFERENCES public.employer_payroll_reconciliations(id) ON DELETE RESTRICT,
  batch_id uuid NOT NULL REFERENCES public.employer_payroll_batches(id) ON DELETE RESTRICT,
  payroll_item_id uuid NOT NULL REFERENCES public.employer_payroll_items(id) ON DELETE RESTRICT,
  employer_id uuid NOT NULL REFERENCES public.employers(id) ON DELETE RESTRICT,
  repayment_id uuid NOT NULL REFERENCES public.repayments(id) ON DELETE RESTRICT,
  loan_id uuid NOT NULL REFERENCES public.loans(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  amount bigint NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (reconciliation_id, repayment_id)
);
CREATE INDEX IF NOT EXISTS employer_payroll_allocations_repayment_idx ON public.employer_payroll_allocations(repayment_id);
CREATE INDEX IF NOT EXISTS employer_payroll_allocations_batch_idx ON public.employer_payroll_allocations(batch_id, created_at);

CREATE TABLE IF NOT EXISTS public.employer_payment_credits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reconciliation_id uuid NOT NULL UNIQUE REFERENCES public.employer_payroll_reconciliations(id) ON DELETE RESTRICT,
  batch_id uuid NOT NULL REFERENCES public.employer_payroll_batches(id) ON DELETE RESTRICT,
  employer_id uuid NOT NULL REFERENCES public.employers(id) ON DELETE RESTRICT,
  amount bigint NOT NULL CHECK (amount > 0),
  remaining_amount bigint NOT NULL CHECK (remaining_amount >= 0 AND remaining_amount <= amount),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS employer_payment_credits_employer_idx ON public.employer_payment_credits(employer_id, created_at DESC);

ALTER TABLE public.employer_payroll_reconciliations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employer_payroll_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employer_payment_credits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.employer_payroll_reconciliations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.employer_payroll_allocations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.employer_payment_credits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.employer_payroll_reconciliations, public.employer_payroll_allocations, public.employer_payment_credits TO service_role;

-- 4) Corrected batch generation. The app invokes the four-argument signature.
CREATE OR REPLACE FUNCTION public.create_employer_payroll_batch(
  p_access_token text, p_period_start date, p_period_end date, p_employer_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_actor public.users%ROWTYPE; v_target_employer_id uuid; v_is_global boolean := false;
  v_batch_id uuid; v_item_count integer := 0; v_total bigint := 0;
BEGIN
  IF p_access_token IS NULL OR btrim(p_access_token) = '' THEN RAISE EXCEPTION 'INVALID_SESSION'; END IF;
  SELECT u.* INTO v_actor
  FROM public.refresh_tokens rt JOIN public.users u ON u.id = rt.user_id
  WHERE (rt.access_token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex')
      OR rt.token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex'))
    AND rt.revoked = false AND rt.access_expires_at > now() AND rt.expires_at > now()
    AND rt.absolute_expires_at > now() AND u.is_active = true LIMIT 1;
  IF NOT FOUND OR v_actor.role::text <> 'employer' THEN RAISE EXCEPTION 'EMPLOYER_ACCESS_DENIED'; END IF;
  IF p_period_start IS NULL OR p_period_end IS NULL OR p_period_end < p_period_start OR p_period_end - p_period_start > 45 THEN
    RAISE EXCEPTION 'INVALID_PAYROLL_PERIOD';
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.employer_global_access ga WHERE ga.user_id = v_actor.id AND (ga.expires_at IS NULL OR ga.expires_at > now())) INTO v_is_global;
  IF v_is_global THEN v_target_employer_id := p_employer_id;
  ELSE
    IF v_actor.employer_id IS NULL OR (p_employer_id IS NOT NULL AND p_employer_id <> v_actor.employer_id) THEN RAISE EXCEPTION 'EMPLOYER_ACCESS_DENIED'; END IF;
    v_target_employer_id := v_actor.employer_id;
  END IF;
  IF v_target_employer_id IS NULL THEN RAISE EXCEPTION 'EMPLOYER_ID_REQUIRED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.employers e WHERE e.id = v_target_employer_id AND e.is_active = true) THEN RAISE EXCEPTION 'EMPLOYER_INACTIVE'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_target_employer_id::text, 0));

  INSERT INTO public.employer_payroll_batches(employer_id, payroll_period_start, payroll_period_end, status)
  VALUES (v_target_employer_id, p_period_start, p_period_end, 'draft') RETURNING id INTO v_batch_id;

  WITH candidates AS (
    SELECT r.id AS repayment_id, r.loan_id, r.user_id, r.amount::bigint AS scheduled_amount,
      r.scheduled_for, r.created_at,
      GREATEST(r.amount::bigint - COALESCE((SELECT SUM(t.amount)::bigint FROM public.transactions t
        WHERE t.repayment_id = r.id AND t.type::text = 'loan_repayment' AND t.status::text = 'completed'), 0), 0) AS installment_remaining,
      GREATEST(COALESCE(l.total_repayable, l.approved_amount, l.requested_amount, 0)::bigint -
        COALESCE((SELECT SUM(t.amount)::bigint FROM public.transactions t
          WHERE t.loan_id = l.id AND t.type::text = 'loan_repayment' AND t.status::text = 'completed'), 0), 0) AS loan_remaining
    FROM public.repayments r JOIN public.loans l ON l.id = r.loan_id
    WHERE l.employer_id = v_target_employer_id AND l.status::text IN ('active', 'overdue')
      AND r.method::text = 'salary_deduction' AND r.status::text IN ('scheduled', 'processing')
      AND r.scheduled_for::date BETWEEN p_period_start AND p_period_end AND r.amount > 0
      AND NOT EXISTS (SELECT 1 FROM public.employer_payroll_items x WHERE x.repayment_id = r.id)
  ), ranked AS (
    SELECT c.*, COALESCE(SUM(c.installment_remaining) OVER (PARTITION BY c.loan_id ORDER BY c.scheduled_for NULLS LAST, c.created_at, c.repayment_id
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS prior_scheduled
    FROM candidates c
  ), capped AS (
    SELECT *, LEAST(installment_remaining, GREATEST(loan_remaining - prior_scheduled, 0)) AS item_amount FROM ranked
  )
  INSERT INTO public.employer_payroll_items(batch_id, employer_id, repayment_id, loan_id, user_id, amount)
  SELECT v_batch_id, v_target_employer_id, repayment_id, loan_id, user_id, item_amount
  FROM capped WHERE item_amount > 0;
  GET DIAGNOSTICS v_item_count = ROW_COUNT;
  SELECT COALESCE(SUM(i.amount), 0) INTO v_total FROM public.employer_payroll_items i WHERE i.batch_id = v_batch_id;
  UPDATE public.employer_payroll_batches SET total_deductions = v_total WHERE id = v_batch_id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, old_value, new_value, created_at)
  VALUES (v_actor.id, 'employer_payroll_batch_created', 'payroll_batch', v_batch_id, NULL,
    jsonb_build_object('employer_id', v_target_employer_id, 'period_start', p_period_start, 'period_end', p_period_end, 'total_deductions', v_total, 'item_count', v_item_count), now());
  RETURN jsonb_build_object('success', true, 'batch_id', v_batch_id, 'batch_reference', (SELECT b.batch_reference FROM public.employer_payroll_batches b WHERE b.id = v_batch_id),
    'employer_id', v_target_employer_id, 'total_deductions', v_total, 'item_count', v_item_count);
END;
$function$;

-- 5) Attach proof metadata after the server-side upload.
CREATE OR REPLACE FUNCTION public.attach_employer_payroll_proof(p_access_token text, p_batch_id uuid, p_proof_file_path text, p_payment_date date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'extensions' AS $function$
DECLARE v_actor public.users%ROWTYPE; v_batch public.employer_payroll_batches%ROWTYPE; v_global boolean := false; v_prefix text;
BEGIN
  SELECT u.* INTO v_actor FROM public.refresh_tokens rt JOIN public.users u ON u.id = rt.user_id
  WHERE (rt.access_token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex')
      OR rt.token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex'))
    AND rt.revoked = false AND rt.access_expires_at > now() AND rt.expires_at > now() AND rt.absolute_expires_at > now() AND u.is_active = true LIMIT 1;
  IF NOT FOUND OR v_actor.role::text <> 'employer' THEN RAISE EXCEPTION 'EMPLOYER_ACCESS_DENIED'; END IF;
  SELECT * INTO v_batch FROM public.employer_payroll_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYROLL_BATCH_NOT_FOUND'; END IF;
  IF v_batch.status <> 'draft' THEN RAISE EXCEPTION 'PAYROLL_BATCH_ALREADY_SUBMITTED'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.employer_global_access ga WHERE ga.user_id = v_actor.id AND (ga.expires_at IS NULL OR ga.expires_at > now())) INTO v_global;
  IF NOT v_global AND v_actor.employer_id IS DISTINCT FROM v_batch.employer_id THEN RAISE EXCEPTION 'EMPLOYER_ACCESS_DENIED'; END IF;
  v_prefix := 'employer-payment-proofs/' || v_batch.employer_id::text || '/' || v_batch.id::text || '/';
  IF p_proof_file_path IS NULL OR left(p_proof_file_path, length(v_prefix)) <> v_prefix OR length(p_proof_file_path) > 1024 THEN RAISE EXCEPTION 'INVALID_PROOF_FILE_PATH'; END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'zaris-documents' AND o.name = p_proof_file_path) THEN
    RAISE EXCEPTION 'PROOF_FILE_NOT_FOUND';
  END IF;
  UPDATE public.employer_payroll_batches SET proof_file_path = p_proof_file_path, payment_date = p_payment_date WHERE id = p_batch_id;
  RETURN jsonb_build_object('success', true, 'batch_id', p_batch_id, 'proof_file_path', p_proof_file_path);
END;
$function$;

-- 6) Proof-required submission. No repayment is marked paid here.
CREATE OR REPLACE FUNCTION public.submit_employer_payroll_batch_with_proof(
  p_access_token text, p_batch_id uuid, p_remitted_amount bigint, p_payment_reference text,
  p_payment_date date, p_proof_file_path text, p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'extensions' AS $function$
DECLARE v_actor public.users%ROWTYPE; v_batch public.employer_payroll_batches%ROWTYPE; v_global boolean := false; v_prefix text;
BEGIN
  IF p_batch_id IS NULL THEN RAISE EXCEPTION 'BATCH_ID_REQUIRED'; END IF;
  IF p_remitted_amount IS NULL OR p_remitted_amount <= 0 THEN RAISE EXCEPTION 'INVALID_REMITTANCE_AMOUNT'; END IF;
  IF p_payment_reference IS NULL OR btrim(p_payment_reference) = '' THEN RAISE EXCEPTION 'PAYMENT_REFERENCE_REQUIRED'; END IF;
  IF p_payment_date IS NULL THEN RAISE EXCEPTION 'PAYMENT_DATE_REQUIRED'; END IF;
  SELECT u.* INTO v_actor FROM public.refresh_tokens rt JOIN public.users u ON u.id = rt.user_id
  WHERE (rt.access_token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex')
      OR rt.token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex'))
    AND rt.revoked = false AND rt.access_expires_at > now() AND rt.expires_at > now() AND rt.absolute_expires_at > now() AND u.is_active = true LIMIT 1;
  IF NOT FOUND OR v_actor.role::text <> 'employer' THEN RAISE EXCEPTION 'EMPLOYER_ACCESS_DENIED'; END IF;
  SELECT * INTO v_batch FROM public.employer_payroll_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYROLL_BATCH_NOT_FOUND'; END IF;
  IF v_batch.status <> 'draft' THEN RAISE EXCEPTION 'PAYROLL_BATCH_ALREADY_SUBMITTED'; END IF;
  IF COALESCE(v_batch.total_deductions, 0) <= 0 THEN RAISE EXCEPTION 'EMPTY_PAYROLL_BATCH'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.employer_global_access ga WHERE ga.user_id = v_actor.id AND (ga.expires_at IS NULL OR ga.expires_at > now())) INTO v_global;
  IF NOT v_global AND v_actor.employer_id IS DISTINCT FROM v_batch.employer_id THEN RAISE EXCEPTION 'EMPLOYER_ACCESS_DENIED'; END IF;
  v_prefix := 'employer-payment-proofs/' || v_batch.employer_id::text || '/' || v_batch.id::text || '/';
  IF p_proof_file_path IS NULL OR left(p_proof_file_path, length(v_prefix)) <> v_prefix OR length(p_proof_file_path) > 1024
    OR v_batch.proof_file_path IS DISTINCT FROM p_proof_file_path THEN RAISE EXCEPTION 'PAYMENT_PROOF_REQUIRED'; END IF;
  UPDATE public.employer_payroll_batches SET remitted_amount = p_remitted_amount, payment_reference = btrim(p_payment_reference),
    payment_date = p_payment_date, notes = NULLIF(btrim(p_notes), ''), status = 'submitted', submitted_by = v_actor.id, submitted_at = now()
  WHERE id = p_batch_id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, old_value, new_value, created_at)
  VALUES (v_actor.id, 'employer_payroll_batch_submitted', 'payroll_batch', p_batch_id, jsonb_build_object('status', v_batch.status),
    jsonb_build_object('status', 'submitted', 'remitted_amount', p_remitted_amount, 'payment_reference', btrim(p_payment_reference), 'payment_date', p_payment_date, 'proof_file_path', p_proof_file_path), now());
  RETURN jsonb_build_object('success', true, 'batch_id', p_batch_id, 'batch_reference', v_batch.batch_reference, 'status', 'submitted', 'remitted_amount', p_remitted_amount,
    'message', 'Payment evidence submitted. Repayments remain outstanding until an administrator verifies receipt.');
END;
$function$;

-- 7) Admin queue. Keep the payload aligned to confirmed columns; loans.loan_reference is not assumed.
CREATE OR REPLACE FUNCTION public.get_admin_employer_payroll_batches(p_access_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'extensions' AS $function$
DECLARE v_admin_id uuid; v_batches jsonb;
BEGIN
  SELECT u.id INTO v_admin_id FROM public.refresh_tokens rt JOIN public.users u ON u.id = rt.user_id
  WHERE (rt.access_token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex')
      OR rt.token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex'))
    AND rt.revoked = false AND rt.access_expires_at > now() AND rt.expires_at > now() AND rt.absolute_expires_at > now()
    AND u.is_active = true AND u.role::text IN ('admin', 'super_admin') LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'UNAUTHORIZED_ADMIN_ACCESS'; END IF;
  SELECT COALESCE(jsonb_agg(q.batch_json ORDER BY q.created_at DESC), '[]'::jsonb) INTO v_batches
  FROM (SELECT b.created_at, jsonb_build_object(
    'id', b.id, 'batch_reference', b.batch_reference, 'employer_id', b.employer_id, 'employer_name', e.name,
    'payroll_period_start', b.payroll_period_start, 'payroll_period_end', b.payroll_period_end, 'total_deductions', b.total_deductions,
    'remitted_amount', b.remitted_amount, 'verified_amount', b.verified_amount, 'payment_reference', b.payment_reference,
    'payment_date', b.payment_date, 'proof_file_path', b.proof_file_path, 'notes', b.notes, 'status', b.status,
    'rejection_reason', b.rejection_reason, 'submitted_at', b.submitted_at, 'reconciled_at', b.reconciled_at,
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'payroll_item_id', i.id, 'repayment_id', r.id, 'loan_id', l.id, 'user_id', u.id,
      'employee_name', trim(concat_ws(' ', u.first_name, u.last_name)), 'employee_number', l.employee_number, 'email', u.email,
      'scheduled_for', r.scheduled_for, 'repayment_status', r.status::text, 'amount', i.amount,
      'allocated_amount', COALESCE((SELECT SUM(a.amount) FROM public.employer_payroll_allocations a WHERE a.repayment_id = r.id), 0)
    ) ORDER BY r.scheduled_for NULLS LAST, r.created_at, r.id) FROM public.employer_payroll_items i
      JOIN public.repayments r ON r.id = i.repayment_id JOIN public.loans l ON l.id = i.loan_id JOIN public.users u ON u.id = i.user_id
      WHERE i.batch_id = b.id), '[]'::jsonb),
    'reconciliations', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', rec.id, 'amount_received', rec.amount_received,
      'received_on', rec.received_on, 'bank_reference', rec.bank_reference, 'notes', rec.notes, 'verified_by', rec.verified_by, 'verified_at', rec.verified_at)
      ORDER BY rec.verified_at DESC) FROM public.employer_payroll_reconciliations rec WHERE rec.batch_id = b.id), '[]'::jsonb),
    'unapplied_credit', COALESCE((SELECT SUM(c.remaining_amount) FROM public.employer_payment_credits c WHERE c.batch_id = b.id), 0)
  ) AS batch_json FROM public.employer_payroll_batches b JOIN public.employers e ON e.id = b.employer_id
    ORDER BY b.created_at DESC LIMIT 100) q;
  RETURN jsonb_build_object('success', true, 'batches', v_batches);
END;
$function$;

-- 8) Verify money received. Each call records a separate receipt and allocates it oldest-first.
CREATE OR REPLACE FUNCTION public.reconcile_employer_payroll_batch(
  p_access_token text, p_batch_id uuid, p_amount_received bigint, p_received_on date DEFAULT CURRENT_DATE,
  p_bank_reference text DEFAULT NULL, p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'extensions' AS $function$
DECLARE
  v_admin_id uuid; v_batch public.employer_payroll_batches%ROWTYPE; v_rec_id uuid; v_item record;
  v_paid_before bigint; v_item_allocated bigint; v_item_remaining bigint; v_remaining bigint; v_to_allocate bigint; v_left bigint; v_allocated bigint := 0; v_credit bigint := 0;
  v_verified bigint; v_status text; v_tx_ref text; v_loan_remaining bigint;
BEGIN
  SELECT u.id INTO v_admin_id FROM public.refresh_tokens rt JOIN public.users u ON u.id = rt.user_id
  WHERE (rt.access_token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex')
      OR rt.token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex'))
    AND rt.revoked = false AND rt.access_expires_at > now() AND rt.expires_at > now() AND rt.absolute_expires_at > now()
    AND u.is_active = true AND u.role::text IN ('admin', 'super_admin') LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'UNAUTHORIZED_ADMIN_ACCESS'; END IF;
  IF p_batch_id IS NULL THEN RAISE EXCEPTION 'BATCH_ID_REQUIRED'; END IF;
  IF p_amount_received IS NULL OR p_amount_received <= 0 THEN RAISE EXCEPTION 'INVALID_AMOUNT_RECEIVED'; END IF;
  IF p_bank_reference IS NULL OR btrim(p_bank_reference) = '' THEN RAISE EXCEPTION 'BANK_REFERENCE_REQUIRED'; END IF;
  SELECT * INTO v_batch FROM public.employer_payroll_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYROLL_BATCH_NOT_FOUND'; END IF;
  IF v_batch.status NOT IN ('submitted', 'partially_reconciled') THEN RAISE EXCEPTION 'PAYROLL_BATCH_NOT_RECONCILABLE'; END IF;
  IF EXISTS (SELECT 1 FROM public.employer_payroll_reconciliations x WHERE lower(btrim(x.bank_reference)) = lower(btrim(p_bank_reference))) THEN
    RAISE EXCEPTION 'BANK_REFERENCE_ALREADY_RECONCILED';
  END IF;
  INSERT INTO public.employer_payroll_reconciliations(batch_id, employer_id, amount_received, received_on, bank_reference, notes, verified_by)
  VALUES (v_batch.id, v_batch.employer_id, p_amount_received, COALESCE(p_received_on, CURRENT_DATE), NULLIF(btrim(p_bank_reference), ''), NULLIF(btrim(p_notes), ''), v_admin_id)
  RETURNING id INTO v_rec_id;
  v_left := p_amount_received;
  FOR v_item IN
    SELECT i.id AS payroll_item_id, i.amount::bigint AS payroll_item_amount, i.employer_id, i.repayment_id, i.loan_id, i.user_id, r.amount::bigint AS repayment_amount, r.status::text AS repayment_status
    FROM public.employer_payroll_items i JOIN public.repayments r ON r.id = i.repayment_id
    WHERE i.batch_id = v_batch.id ORDER BY r.scheduled_for NULLS LAST, r.created_at, r.id FOR UPDATE OF r
  LOOP
    EXIT WHEN v_left <= 0;
    IF v_item.repayment_status NOT IN ('scheduled', 'processing') THEN CONTINUE; END IF;
    SELECT COALESCE(SUM(t.amount)::bigint, 0) INTO v_paid_before FROM public.transactions t
      WHERE t.repayment_id = v_item.repayment_id AND t.type::text = 'loan_repayment' AND t.status::text = 'completed';
    SELECT COALESCE(SUM(a.amount), 0)::bigint INTO v_item_allocated
      FROM public.employer_payroll_allocations a WHERE a.payroll_item_id = v_item.payroll_item_id;
    v_item_remaining := GREATEST(v_item.payroll_item_amount - v_item_allocated, 0);
    v_remaining := LEAST(GREATEST(v_item.repayment_amount - v_paid_before, 0), v_item_remaining);
    IF v_remaining <= 0 THEN
      UPDATE public.repayments SET status = 'completed'::public.repayment_status,
        processed_at = COALESCE(processed_at, now()), updated_at = now()
      WHERE id = v_item.repayment_id AND status::text IN ('scheduled', 'processing');
      CONTINUE;
    END IF;
    SELECT GREATEST(COALESCE(l.total_repayable, l.approved_amount, l.requested_amount, 0)::bigint -
      COALESCE((SELECT SUM(t.amount)::bigint FROM public.transactions t WHERE t.loan_id = l.id AND t.type::text = 'loan_repayment' AND t.status::text = 'completed'), 0), 0)
    INTO v_loan_remaining FROM public.loans l WHERE l.id = v_item.loan_id;
    IF COALESCE(v_loan_remaining, 0) <= 0 THEN CONTINUE; END IF;
    v_to_allocate := LEAST(v_left, v_remaining, v_loan_remaining);
    INSERT INTO public.employer_payroll_allocations(reconciliation_id, batch_id, payroll_item_id, employer_id, repayment_id, loan_id, user_id, amount)
    VALUES (v_rec_id, v_batch.id, v_item.payroll_item_id, v_item.employer_id, v_item.repayment_id, v_item.loan_id, v_item.user_id, v_to_allocate);
    v_tx_ref := left('PAYROLL-' || COALESCE(v_batch.batch_reference, v_batch.id::text) || '-' || v_rec_id::text || '-' || v_item.repayment_id::text, 255);
    INSERT INTO public.transactions(user_id, loan_id, repayment_id, type, amount, status, title, reference, description, processed_at)
    VALUES (v_item.user_id, v_item.loan_id, v_item.repayment_id, 'loan_repayment'::public.transaction_type, v_to_allocate::integer,
      'completed'::public.transaction_status, 'Employer payroll repayment', v_tx_ref,
      'Verified employer payroll receipt ' || COALESCE(NULLIF(btrim(p_bank_reference), ''), v_tx_ref), now());
    v_paid_before := v_paid_before + v_to_allocate;
    UPDATE public.repayments SET status = CASE WHEN v_paid_before >= v_item.repayment_amount THEN 'completed'::public.repayment_status ELSE status END,
      processed_at = CASE WHEN v_paid_before >= v_item.repayment_amount THEN COALESCE(processed_at, now()) ELSE processed_at END, updated_at = now()
    WHERE id = v_item.repayment_id;
    SELECT GREATEST(COALESCE(l.total_repayable, l.approved_amount, l.requested_amount, 0)::bigint -
      COALESCE((SELECT SUM(t.amount)::bigint FROM public.transactions t WHERE t.loan_id = l.id AND t.type::text = 'loan_repayment' AND t.status::text = 'completed'), 0), 0)
    INTO v_loan_remaining FROM public.loans l WHERE l.id = v_item.loan_id;
    UPDATE public.loans SET outstanding_balance = v_loan_remaining::integer,
      status = CASE WHEN v_loan_remaining = 0 AND status::text IN ('approved', 'disbursed', 'active', 'overdue') THEN 'paid'::public.loan_status ELSE status END, updated_at = now()
    WHERE id = v_item.loan_id;
    v_left := v_left - v_to_allocate; v_allocated := v_allocated + v_to_allocate;
  END LOOP;
  v_credit := GREATEST(v_left, 0);
  IF v_credit > 0 THEN INSERT INTO public.employer_payment_credits(reconciliation_id, batch_id, employer_id, amount, remaining_amount)
    VALUES (v_rec_id, v_batch.id, v_batch.employer_id, v_credit, v_credit); END IF;
  v_verified := COALESCE(v_batch.verified_amount, 0) + p_amount_received;
  v_status := CASE WHEN v_verified >= v_batch.total_deductions THEN 'reconciled' ELSE 'partially_reconciled' END;
  UPDATE public.employer_payroll_batches SET verified_amount = v_verified, status = v_status, reconciled_by = v_admin_id, reconciled_at = now() WHERE id = v_batch.id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, old_value, new_value, created_at)
  VALUES (v_admin_id, 'employer_payroll_batch_reconciled', 'payroll_batch', v_batch.id,
    jsonb_build_object('status', v_batch.status, 'verified_amount', v_batch.verified_amount),
    jsonb_build_object('status', v_status, 'reconciliation_id', v_rec_id, 'amount_received', p_amount_received, 'total_verified_amount', v_verified, 'allocated_amount', v_allocated, 'unapplied_credit', v_credit), now());
  RETURN jsonb_build_object('success', true, 'batch_id', v_batch.id, 'reconciliation_id', v_rec_id, 'status', v_status,
    'amount_received', p_amount_received, 'total_verified_amount', v_verified, 'allocated_amount', v_allocated, 'unapplied_credit', v_credit);
END;
$function$;

-- 9) Reject a submitted batch before any funds have been reconciled.
CREATE OR REPLACE FUNCTION public.reject_employer_payroll_batch(p_access_token text, p_batch_id uuid, p_rejection_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public', 'extensions' AS $function$
DECLARE v_admin_id uuid; v_batch public.employer_payroll_batches%ROWTYPE;
BEGIN
  SELECT u.id INTO v_admin_id FROM public.refresh_tokens rt JOIN public.users u ON u.id = rt.user_id
  WHERE (rt.access_token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex')
      OR rt.token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex'))
    AND rt.revoked = false AND rt.access_expires_at > now() AND rt.expires_at > now() AND rt.absolute_expires_at > now()
    AND u.is_active = true AND u.role::text IN ('admin', 'super_admin') LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'UNAUTHORIZED_ADMIN_ACCESS'; END IF;
  IF p_rejection_reason IS NULL OR btrim(p_rejection_reason) = '' THEN RAISE EXCEPTION 'REJECTION_REASON_REQUIRED'; END IF;
  SELECT * INTO v_batch FROM public.employer_payroll_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYROLL_BATCH_NOT_FOUND'; END IF;
  IF v_batch.status <> 'submitted' OR COALESCE(v_batch.verified_amount, 0) > 0 THEN RAISE EXCEPTION 'PAYROLL_BATCH_CANNOT_BE_REJECTED'; END IF;
  UPDATE public.employer_payroll_batches SET status = 'rejected', rejection_reason = btrim(p_rejection_reason), reconciled_by = v_admin_id, reconciled_at = now() WHERE id = p_batch_id;
  INSERT INTO public.audit_logs(actor_id, action, entity_type, entity_id, old_value, new_value, created_at)
  VALUES (v_admin_id, 'employer_payroll_batch_rejected', 'payroll_batch', p_batch_id, jsonb_build_object('status', v_batch.status), jsonb_build_object('status', 'rejected', 'rejection_reason', btrim(p_rejection_reason)), now());
  RETURN jsonb_build_object('success', true, 'batch_id', p_batch_id, 'status', 'rejected');
END;
$function$;

-- 10) Existing employer dashboard, adjusted to read the transaction ledger and partial installment receipts.
CREATE OR REPLACE FUNCTION public.get_employer_dashboard(p_access_token text, p_employer_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
    v_actor public.users%rowtype;
    v_target_employer_id uuid;
    v_is_global boolean := false;
    v_result jsonb;
begin
    -- Validate the custom access token.
    select u.*
    into v_actor
    from public.refresh_tokens t
    join public.users u on u.id = t.user_id
    where t.access_token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex')
      and not t.revoked
      and t.access_expires_at > now()
      and t.expires_at > now()
      and t.absolute_expires_at > now()
      and u.is_active = true
    limit 1;

    if v_actor.id is null or v_actor.role <> 'employer' then
        raise exception 'EMPLOYER_ACCESS_DENIED';
    end if;

    -- Check whether this user has active cross-company access.
    select exists (
        select 1
        from public.employer_global_access ga
        where ga.user_id = v_actor.id
          and (ga.expires_at is null or ga.expires_at > now())
    )
    into v_is_global;

    if v_is_global then
        v_target_employer_id := p_employer_id;

        if v_target_employer_id is null then
            select e.id
            into v_target_employer_id
            from public.employers e
            where e.is_active = true
            order by e.name
            limit 1;
        end if;
    else
        if v_actor.employer_id is null then
            raise exception 'EMPLOYER_ACCESS_DENIED';
        end if;

        if p_employer_id is not null
           and p_employer_id <> v_actor.employer_id then
            raise exception 'EMPLOYER_ACCESS_DENIED';
        end if;

        v_target_employer_id := v_actor.employer_id;
    end if;

    if v_target_employer_id is null then
        raise exception 'NO_ACTIVE_EMPLOYERS_FOUND';
    end if;

    if not exists (
        select 1
        from public.employers e
        where e.id = v_target_employer_id
          and e.is_active = true
    ) then
        raise exception 'EMPLOYER_INACTIVE';
    end if;

    select jsonb_build_object(
        'is_global_admin', v_is_global,

        'employers', coalesce((
            select jsonb_agg(
                jsonb_build_object('id', e.id, 'name', e.name)
                order by e.name
            )
            from public.employers e
            where e.is_active = true
              and v_is_global
        ), '[]'::jsonb),

        'employer', (
            select jsonb_build_object(
                'id', e.id,
                'name', e.name,
                'payroll_cycle_day', e.payroll_cycle_day
            )
            from public.employers e
            where e.id = v_target_employer_id
        ),

        'summary', jsonb_build_object(
            'employee_count', (
                select count(*)
                from public.users u
                where u.employer_id = v_target_employer_id
                  and u.role = 'user'
            ),
            'pending_verifications', (
                select count(*)
                from public.employment_requests r
                where r.employer_id = v_target_employer_id
                  and r.status in ('pending', 'flagged')
            ),
            'active_loans', (
                select count(*)
                from public.loans l
                where l.employer_id = v_target_employer_id
                  and l.status::text in ('approved', 'disbursed', 'active', 'overdue')
                  and greatest(
                      coalesce(l.total_repayable, l.approved_amount, l.requested_amount, 0)
                      - coalesce((
                          select sum(t.amount)
                          from public.transactions t
                          where t.loan_id = l.id
                            and t.type::text = 'loan_repayment'
                            and t.status::text = 'completed'
                      ), 0),
                      0
                  ) > 0
            ),
            'outstanding_balance', coalesce((
                select sum(greatest(
                    coalesce(l.total_repayable, l.approved_amount, l.requested_amount, 0)
                    - coalesce((
                        select sum(t.amount)
                        from public.transactions t
                        where t.loan_id = l.id
                          and t.type::text = 'loan_repayment'
                          and t.status::text = 'completed'
                    ), 0),
                    0
                ))
                from public.loans l
                where l.employer_id = v_target_employer_id
                  and l.status::text in ('approved', 'disbursed', 'active', 'overdue')
            ), 0),
            'due_this_period', coalesce((
                select sum(greatest(r.amount - coalesce((
                    select sum(t.amount)
                    from public.transactions t
                    where t.repayment_id = r.id
                      and t.type::text = 'loan_repayment'
                      and t.status::text = 'completed'
                ), 0), 0))
                from public.repayments r
                join public.loans l on l.id = r.loan_id
                where l.employer_id = v_target_employer_id
                  and r.status in ('scheduled', 'processing')
                  and r.scheduled_for::date between
                      date_trunc('month', current_date)::date
                      and (date_trunc('month', current_date)
                           + interval '1 month - 1 day')::date
            ), 0),
            'submitted_batches', (
                select count(*)
                from public.employer_payroll_batches b
                where b.employer_id = v_target_employer_id
                  and b.status <> 'draft'
            )
        ),

        'employees', coalesce((
            select jsonb_agg(
                jsonb_build_object(
                    'id', u.id,
                    'first_name', u.first_name,
                    'last_name', u.last_name,
                    'email', u.email,
                    'employee_number', u.employee_number,
                    'monthly_salary', u.monthly_salary,
                    'employment_status', u.employment_status,
                    'created_at', u.created_at
                )
                order by u.last_name, u.first_name
            )
            from public.users u
            where u.employer_id = v_target_employer_id
              and u.role = 'user'
        ), '[]'::jsonb),

        'requests', coalesce((
            select jsonb_agg(
                jsonb_build_object(
                    'id', r.id,
                    'user_id', r.user_id,
                    'first_name', u.first_name,
                    'last_name', u.last_name,
                    'email', u.email,
                    'id_number', r.id_number,
                    'employee_number', r.employee_number,
                    'status', r.status,
                    'employee_confirmed_at', r.employee_confirmed_at,
                    'created_at', r.created_at
                )
                order by r.created_at
            )
            from public.employment_requests r
            join public.users u on u.id = r.user_id
            where r.employer_id = v_target_employer_id
              and r.status in ('pending', 'flagged')
        ), '[]'::jsonb),

        'loans', coalesce((
            select jsonb_agg(
                jsonb_build_object(
                    'id', l.id,
                    'user_id', l.user_id,
                    'employee_name', concat_ws(' ', u.first_name, u.last_name),
                    'employee_number', l.employee_number,
                    'outstanding_balance', greatest(
                        coalesce(l.total_repayable, l.approved_amount, l.requested_amount, 0)
                        - coalesce((
                            select sum(t.amount)
                            from public.transactions t
                            where t.loan_id = l.id
                              and t.type::text = 'loan_repayment'
                              and t.status::text = 'completed'
                        ), 0),
                        0
                    ),
                    'total_repayable', l.total_repayable,
                    'due_date', l.due_date,
                    'status', l.status,
                    'pay_day', l.pay_day
                )
                order by l.due_date
            )
            from public.loans l
            join public.users u on u.id = l.user_id
            where l.employer_id = v_target_employer_id
              and l.status::text in ('approved', 'disbursed', 'active', 'overdue')
              and greatest(
                  coalesce(l.total_repayable, l.approved_amount, l.requested_amount, 0)
                  - coalesce((
                      select sum(t.amount)
                      from public.transactions t
                      where t.loan_id = l.id
                        and t.type::text = 'loan_repayment'
                        and t.status::text = 'completed'
                  ), 0),
                  0
              ) > 0
        ), '[]'::jsonb),

        'batches', coalesce((
            select jsonb_agg(
                jsonb_build_object(
                    'id', b.id,
                    'batch_reference', b.batch_reference,
                    'verified_amount', b.verified_amount,
                    'payment_date', b.payment_date,
                    'rejection_reason', b.rejection_reason,
                    'payroll_period_start', b.payroll_period_start,
                    'payroll_period_end', b.payroll_period_end,
                    'total_deductions', b.total_deductions,
                    'remitted_amount', b.remitted_amount,
                    'status', b.status,
                    'payment_reference', b.payment_reference,
                    'created_at', b.created_at
                )
                order by b.created_at desc
            )
            from public.employer_payroll_batches b
            where b.employer_id = v_target_employer_id
        ), '[]'::jsonb)
    )
    into v_result;

    return v_result;
end;
$function$;

-- 11) Existing global employer portfolio, adjusted to read the transaction ledger and partial installment receipts.
CREATE OR REPLACE FUNCTION public.get_employer_portfolio(p_access_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_actor public.users%rowtype;
  v_is_global boolean := false;
  v_portfolio jsonb;
  v_employers jsonb;
  v_notifications jsonb;
begin
  if p_access_token is null or length(trim(p_access_token)) = 0 then
    return jsonb_build_object('success', false, 'message', 'A valid session is required.');
  end if;

  select u.* into v_actor
  from public.refresh_tokens t
  join public.users u on u.id = t.user_id
  where t.access_token_hash = encode(extensions.digest(convert_to(p_access_token, 'UTF8'), 'sha256'), 'hex')
    and not t.revoked
    and t.access_expires_at > now()
    and t.expires_at > now()
    and t.absolute_expires_at > now()
    and u.is_active = true
  limit 1;

  if not found then
    return jsonb_build_object('success', false, 'message', 'Your session has expired. Please sign in again.');
  end if;

  if v_actor.role <> 'employer' then
    return jsonb_build_object('success', false, 'message', 'Employer access is required.');
  end if;

  select exists (
    select 1 from public.employer_global_access ga
    where ga.user_id = v_actor.id
      and (ga.expires_at is null or ga.expires_at > now())
  ) into v_is_global;

  if not v_is_global then
    return jsonb_build_object('success', false, 'message', 'Global employer access is required.');
  end if;

  with active_employers as (
    select e.id, e.name
    from public.employers e
    where e.is_active = true
  ),
  employee_counts as (
    select u.employer_id, count(*)::integer as employee_count
    from public.users u
    where u.role = 'user' and u.employer_id is not null
    group by u.employer_id
  ),
  request_counts as (
    select er.employer_id, count(*)::integer as pending_verifications
    from public.employment_requests er
    where er.status in ('pending', 'flagged')
    group by er.employer_id
  ),
  loan_balances as (
    select
      l.id,
      l.employer_id,
      l.status::text as status,
      greatest(
        coalesce(l.total_repayable, l.approved_amount, l.requested_amount, 0)
        - coalesce((
            select sum(t.amount)
            from public.transactions t
            where t.loan_id = l.id
              and t.type::text = 'loan_repayment'
              and t.status::text = 'completed'
        ), 0),
        0
      )::bigint as remaining_balance
    from public.loans l
    where l.employer_id is not null
  ),
  loan_counts as (
    select lb.employer_id,
      count(*) filter (where lb.status = 'pending')::integer as new_loan_applications,
      count(*) filter (where lb.status = 'approved')::integer as approved_applications,
      count(*) filter (
        where lb.status in ('approved', 'disbursed', 'active', 'overdue')
          and lb.remaining_balance > 0
      )::integer as active_loans,
      coalesce(sum(lb.remaining_balance) filter (
        where lb.status in ('approved', 'disbursed', 'active', 'overdue')
      ), 0)::bigint as outstanding_balance,
      coalesce(sum(lb.remaining_balance) filter (
        where lb.status = 'overdue'
      ), 0)::bigint as overdue_balance
    from loan_balances lb
    group by lb.employer_id
  ),
  repayment_counts as (
    select l.employer_id,
      coalesce(sum(greatest(r.amount - coalesce((
        select sum(t.amount) from public.transactions t
        where t.repayment_id = r.id
          and t.type::text = 'loan_repayment'
          and t.status::text = 'completed'
      ), 0), 0)), 0)::bigint as overdue_repayments
    from public.repayments r
    join public.loans l on l.id = r.loan_id
    where r.status in ('scheduled', 'processing')
      and r.scheduled_for < current_date
      and l.employer_id is not null
    group by l.employer_id
  ),
  summaries as (
    select ae.id, ae.name,
      coalesce(ec.employee_count, 0) as employee_count,
      coalesce(rc.pending_verifications, 0) as pending_verifications,
      coalesce(lc.new_loan_applications, 0) as new_loan_applications,
      coalesce(lc.approved_applications, 0) as approved_applications,
      coalesce(lc.active_loans, 0) as active_loans,
      coalesce(lc.outstanding_balance, 0) as outstanding_balance,
      coalesce(lc.overdue_balance, 0) as overdue_balance,
      coalesce(pc.overdue_repayments, 0) as overdue_repayments
    from active_employers ae
    left join employee_counts ec on ec.employer_id = ae.id
    left join request_counts rc on rc.employer_id = ae.id
    left join loan_counts lc on lc.employer_id = ae.id
    left join repayment_counts pc on pc.employer_id = ae.id
  )
  select
    jsonb_build_object(
      'total_employers', count(*)::integer,
      'employee_count', coalesce(sum(employee_count), 0)::bigint,
      'pending_verifications', coalesce(sum(pending_verifications), 0)::bigint,
      'new_loan_applications', coalesce(sum(new_loan_applications), 0)::bigint,
      'approved_applications', coalesce(sum(approved_applications), 0)::bigint,
      'active_loans', coalesce(sum(active_loans), 0)::bigint,
      'total_outstanding', coalesce(sum(outstanding_balance), 0)::bigint,
      'overdue_balance', coalesce(sum(overdue_balance), 0)::bigint,
      'overdue_repayments', coalesce(sum(overdue_repayments), 0)::bigint
    ),
    coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'name', name, 'employee_count', employee_count,
      'pending_verifications', pending_verifications,
      'new_loan_applications', new_loan_applications,
      'approved_applications', approved_applications,
      'active_loans', active_loans,
      'outstanding_balance', outstanding_balance,
      'overdue_balance', overdue_balance,
      'overdue_repayments', overdue_repayments
    ) order by name), '[]'::jsonb)
  into v_portfolio, v_employers
  from summaries;

  with active_employers as (
    select id, name from public.employers where is_active = true
  ),
  notices as (
    select 'employment:' || er.id::text as id, 'employment'::text as type,
      ae.id as employer_id, ae.name as employer_name,
      'Employment approval needed'::text as title,
      'An employee employment request is awaiting review.'::text as message,
      er.created_at
    from public.employment_requests er
    join active_employers ae on ae.id = er.employer_id
    where er.status in ('pending', 'flagged')
    union all
    select 'loan:' || l.id::text, 'loan', ae.id, ae.name,
      'New loan application', 'A new employee loan application is awaiting review.', l.created_at
    from public.loans l
    join active_employers ae on ae.id = l.employer_id
    where l.status = 'pending'
    union all
    select 'overdue:' || l.id::text, 'overdue', ae.id, ae.name,
      'Overdue employee loan', 'An employee loan is marked overdue.', coalesce(l.updated_at, l.created_at)
    from public.loans l
    join active_employers ae on ae.id = l.employer_id
    where l.status = 'overdue'
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'type', type, 'employer_id', employer_id,
    'employer_name', employer_name, 'title', title,
    'message', message, 'created_at', created_at
  ) order by created_at desc), '[]'::jsonb)
  into v_notifications
  from (select * from notices order by created_at desc limit 30) n;

  return jsonb_build_object(
    'success', true,
    'is_global_admin', true,
    'portfolio', v_portfolio,
    'employer_summaries', v_employers,
    'notifications', v_notifications
  );
end;
$function$;

-- 12) Function grants. The custom access token is checked inside every RPC.
REVOKE ALL ON FUNCTION public.create_employer_payroll_batch(text, date, date, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.attach_employer_payroll_proof(text, uuid, text, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_employer_payroll_batch_with_proof(text, uuid, bigint, text, date, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_admin_employer_payroll_batches(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reconcile_employer_payroll_batch(text, uuid, bigint, date, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reject_employer_payroll_batch(text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_employer_payroll_batch(text, date, date, uuid) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.attach_employer_payroll_proof(text, uuid, text, date) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_employer_payroll_batch_with_proof(text, uuid, bigint, text, date, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_employer_payroll_batches(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_employer_payroll_batch(text, uuid, bigint, date, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reject_employer_payroll_batch(text, uuid, text) TO anon, authenticated, service_role;

-- Legacy proof-less submission RPCs remain available during staging/cutover.
-- A separate post-deployment hardening migration disables them only after the
-- employer app has been updated to submit proof through the new workflow.

COMMIT;
