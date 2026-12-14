import { createClient } from 'npm:@supabase/supabase-js@2';

const BUCKET = 'zari-bank-verification';
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

async function sha256hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function extensionFor(file: File): string {
  if (file.type === 'application/pdf') return 'pdf';
  if (file.type === 'image/jpeg') return 'jpg';
  if (file.type === 'image/png') return 'png';
  throw new Error('Only PDF, JPG and PNG files are accepted.');
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceKey) return json({ error: 'Storage service is not configured.' }, 500);

    const db = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const contentType = req.headers.get('content-type') ?? '';
    const isMultipart = contentType.includes('multipart/form-data');

    let action = '', accessToken = '', accountId = '', file: File | null = null;

    if (isMultipart) {
      const form = await req.formData();
      action      = String(form.get('action') ?? '');
      accessToken = String(form.get('access_token') ?? '');
      accountId   = String(form.get('account_id') ?? '');
      const candidate = form.get('file');
      file = candidate instanceof File ? candidate : null;
    } else {
      const body  = await req.json();
      action      = String(body.action ?? '');
      accessToken = String(body.access_token ?? '');
      accountId   = String(body.account_id ?? '');
    }

    if (!accessToken || accessToken.length > 4096 || !['upload', 'download'].includes(action)) {
      return json({ error: 'Invalid request.' }, 400);
    }

    // Validate session via access_token_hash
    const tokenHash = await sha256hex(accessToken);
    const { data: session, error: sessionError } = await db
      .from('refresh_tokens')
      .select('user_id, revoked, access_expires_at, expires_at, absolute_expires_at')
      .eq('access_token_hash', tokenHash)
      .eq('revoked', false)
      .gt('access_expires_at', new Date().toISOString())
      .gt('expires_at', new Date().toISOString())
      .gt('absolute_expires_at', new Date().toISOString())
      .maybeSingle();

    if (sessionError || !session) return json({ error: 'Session expired. Sign in again.' }, 401);

    const { data: actor, error: actorError } = await db
      .from('users')
      .select('id, role, is_active')
      .eq('id', session.user_id)
      .eq('is_active', true)
      .maybeSingle();

    if (actorError || !actor) return json({ error: 'Account is inactive.' }, 403);

    // ── Upload ────────────────────────────────────────────────────────────────
    if (action === 'upload') {
      if (actor.role !== 'user') return json({ error: 'Only employees can upload bank proof.' }, 403);
      if (!file) return json({ error: 'Please select a proof document.' }, 400);
      if (!ALLOWED_TYPES.has(file.type)) return json({ error: 'Only PDF, JPG and PNG are accepted.' }, 415);
      if (file.size <= 0 || file.size > MAX_FILE_SIZE) return json({ error: 'File must be no larger than 5 MB.' }, 413);

      const path = `${actor.id}/bank-accounts/${crypto.randomUUID()}.${extensionFor(file)}`;
      const { error: uploadError } = await db.storage.from(BUCKET).upload(path, file, {
        contentType: file.type,
        upsert: false,
      });
      if (uploadError) {
        console.error('Bank proof upload failed:', uploadError.message);
        return json({ error: 'Could not upload bank proof.' }, 500);
      }
      return json({ success: true, path });
    }

    // ── Download (admin only) ─────────────────────────────────────────────────
    if (!['admin', 'super_admin'].includes(actor.role)) {
      return json({ error: 'Only administrators can view bank proof.' }, 403);
    }
    if (!accountId) return json({ error: 'Bank account record is required.' }, 400);

    const { data: detail, error: detailError } = await db.rpc('get_admin_bank_account_detail', {
      p_access_token: accessToken,
      p_account_id: accountId,
    });
    if (detailError || !detail || detail.error) {
      return json({ error: detail?.error ?? 'Could not access bank account.' }, 403);
    }

    const record = detail.account ?? detail.record ?? detail;
    const proofPath: string = record.proof_storage_path;
    const ownerId: string   = record.user_id;

    if (typeof proofPath !== 'string' || typeof ownerId !== 'string' ||
        !proofPath.startsWith(`${ownerId}/bank-accounts/`)) {
      return json({ error: 'Invalid bank proof storage path.' }, 409);
    }

    const { data: signed, error: signedError } = await db.storage
      .from(BUCKET)
      .createSignedUrl(proofPath, 120);

    if (signedError || !signed?.signedUrl) {
      return json({ error: 'Could not create secure proof link.' }, 500);
    }

    return json({ success: true, signed_url: signed.signedUrl, expires_in: 120 });

  } catch (err) {
    console.error('bank-account-proof error:', err);
    return json({ error: err instanceof Error ? err.message : 'Unexpected server error.' }, 500);
  }
});
