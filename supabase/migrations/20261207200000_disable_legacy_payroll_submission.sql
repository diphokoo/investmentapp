-- Run ONLY after the app is deployed with EmployerPayrollSubmissionCard and
-- the employer-payroll-proof Edge Function is deployed and verified.
BEGIN;
REVOKE ALL ON FUNCTION public.submit_employer_payroll_batch(text, uuid, bigint, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_employer_payroll_batch(text, uuid, numeric, text, text) FROM PUBLIC, anon, authenticated;
COMMIT;
