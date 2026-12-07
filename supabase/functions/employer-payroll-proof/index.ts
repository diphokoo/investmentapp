import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const BUCKET = 'zaris-documents';
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256(value: string) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

function safeExtension(file: File) {
  if (file.type === 'application/pdf') return 'pdf';
  if (file.type === 'image/jpeg') return 'jpg';
  if (file.type === 'image/png') return 'png';
  throw new Error('Only PDF, JPG and PNG files are accepted.');
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  try {
    const url = Deno.env.get('SUPABASE_URL');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !serviceKey) return json({ error: 'Storage service is not configured.' }, 500);

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    let action: string;
    let accessToken: string;
    let batchId: string;
    let file: File | null = null;

    if ((req.headers.get('content-type') ?? '').includes('multipart/form-data')) {
      const form = await req.formData();
      action = String(form.get('action') ?? 'upload');
      accessToken = String(form.get('access_token') ?? '');
      batchId = String(form.get('batch_id') ?? '');
      const candidate = form.get('file');
      file = candidate instanceof File ? candidate : null;
    } else {
      const body = await req.json();
      action = String(body.action ?? '');
      accessToken = String(body.access_token ?? '');
      batchId = String(body.batch_id ?? '');
    }

    if (!accessToken || accessToken.length > 4096 || !batchId) {
      return json({ error: 'A valid session and payroll batch are required.' }, 400);
    }

    const tokenHash = await sha256(accessToken);
    const { data: session, error: sessionError } = await admin
      .from('refresh_tokens')
      .select('user_id, revoked, access_expires_at, expires_at, absolute_expires_at')
      .or(`access_token_hash.eq.${tokenHash},token_hash.eq.${tokenHash}`)
      .eq('revoked', false)
      .gt('access_expires_at', new Date().toISOString())
      .gt('expires_at', new Date().toISOString())
      .gt('absolute_expires_at', new Date().toISOString())
      .maybeSingle();

    if (sessionError || !session) return json({ error: 'Your session has expired. Please sign in again.' }, 401);

    const { data: actor, error: actorError } = await admin
      .from('users')
      .select('id, role, employer_id, is_active')
      .eq('id', session.user_id)
      .eq('is_active', true)
      .maybeSingle();

    if (actorError || !actor) return json({ error: 'Your account is inactive.' }, 403);

    const { data: batch, error: batchError } = await admin
      .from('employer_payroll_batches')
      .select('id, employer_id, status, proof_file_path')
      .eq('id', batchId)
      .maybeSingle();

    if (batchError || !batch) return json({ error: 'Payroll batch not found.' }, 404);

    const isAdmin = actor.role === 'admin' || actor.role === 'super_admin';
    const isEmployer = actor.role === 'employer';
    let hasGlobalAccess = false;

    if (isEmployer) {
      const { data: grant } = await admin
        .from('employer_global_access')
        .select('user_id')
        .eq('user_id', actor.id)
        .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
        .limit(1)
        .maybeSingle();
      hasGlobalAccess = !!grant;
    }

    if (action === 'upload') {
      if (!isEmployer || (!hasGlobalAccess && actor.employer_id !== batch.employer_id)) {
        return json({ error: 'You do not have access to upload proof for this batch.' }, 403);
      }
      if (batch.status !== 'draft') return json({ error: 'Proof can only be uploaded to a draft batch.' }, 409);
      if (!file) return json({ error: 'Payment proof file is required.' }, 400);
      if (!ALLOWED_TYPES.has(file.type)) return json({ error: 'Only PDF, JPG and PNG files are accepted.' }, 415);
      if (file.size <= 0 || file.size > MAX_FILE_SIZE) return json({ error: 'The proof file must be between 1 byte and 10 MB.' }, 413);

      const path = `employer-payment-proofs/${batch.employer_id}/${batch.id}/${crypto.randomUUID()}.${safeExtension(file)}`;
      const { error: uploadError } = await admin.storage.from(BUCKET).upload(path, file, {
        contentType: file.type,
        upsert: false,
      });
      if (uploadError) {
        console.error('Payroll proof upload failed:', uploadError.message);
        return json({ error: 'Could not upload payment proof.' }, 500);
      }
      return json({ success: true, path });
    }

    if (action === 'download') {
      if (!isAdmin && !(isEmployer && (hasGlobalAccess || actor.employer_id === batch.employer_id))) {
        return json({ error: 'You do not have access to this payment proof.' }, 403);
      }
      if (!batch.proof_file_path) return json({ error: 'No payment proof has been uploaded.' }, 404);
      const expectedPrefix = `employer-payment-proofs/${batch.employer_id}/${batch.id}/`;
      if (!batch.proof_file_path.startsWith(expectedPrefix)) return json({ error: 'Invalid proof file path.' }, 409);
      const { data: signed, error: signedError } = await admin.storage
        .from(BUCKET)
        .createSignedUrl(batch.proof_file_path, 120);
      if (signedError || !signed?.signedUrl) return json({ error: 'Could not open payment proof.' }, 500);
      return json({ success: true, signed_url: signed.signedUrl, expires_in: 120 });
    }

    return json({ error: 'Unsupported action.' }, 400);
  } catch (error) {
    console.error('Employer payroll proof function failed:', error);
    return json({ error: error instanceof Error ? error.message : 'Unexpected server error.' }, 500);
  }
});
