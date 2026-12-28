import { createClient } from 'npm:@supabase/supabase-js@2'

type RequestBody = {
  action?: string
  password?: string
  query?: string
  name?: string
  id?: string
  confirmation?: string
}

const encoder = new TextEncoder()

function response(body: unknown, status = 200, origin = '*') {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-admin-session, x-client-info',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Vary': 'Origin',
    },
  })
}

function allowedOrigin(request: Request) {
  const origin = request.headers.get('origin') ?? ''
  const configured = Deno.env.get('ADMIN_ALLOWED_ORIGIN')
  if (!configured) return '*'
  return configured.split(',').map((item) => item.trim()).includes(origin) ? origin : null
}

function serverKey() {
  const modern = Deno.env.get('SUPABASE_SECRET_KEYS')
  if (modern) return JSON.parse(modern).default as string
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
}

function adminClient() {
  const key = serverKey()
  const url = Deno.env.get('SUPABASE_URL')
  if (!url || !key) throw new Error('Configuration serveur incomplète.')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function equalSecret(value: string, expected: string) {
  const [left, right] = await Promise.all([sha256(value), sha256(expected)])
  let difference = 0
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  }
  return difference === 0 && value.length === expected.length
}

function token() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

async function fingerprint(request: Request) {
  const ip = request.headers.get('cf-connecting-ip')
    ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? 'unknown-gateway'
  return sha256(ip)
}

async function recordFailure(client: ReturnType<typeof adminClient>, key: string) {
  const { data } = await client.from('admin_login_attempts')
    .select('failed_count, window_started_at')
    .eq('fingerprint', key)
    .maybeSingle()

  const now = new Date()
  const oldWindow = data?.window_started_at ? new Date(data.window_started_at) : null
  const count = !oldWindow || now.getTime() - oldWindow.getTime() > 15 * 60_000
    ? 1
    : (data?.failed_count ?? 0) + 1

  await client.from('admin_login_attempts').upsert({
    fingerprint: key,
    failed_count: count,
    window_started_at: count === 1 ? now.toISOString() : oldWindow?.toISOString(),
    blocked_until: count >= 5 ? new Date(now.getTime() + 15 * 60_000).toISOString() : null,
    updated_at: now.toISOString(),
  })
}

async function isBlocked(client: ReturnType<typeof adminClient>, key: string) {
  const { data } = await client.from('admin_login_attempts')
    .select('blocked_until')
    .eq('fingerprint', key)
    .maybeSingle()

  return Boolean(data?.blocked_until && new Date(data.blocked_until).getTime() > Date.now())
}

async function session(client: ReturnType<typeof adminClient>, request: Request) {
  const bearer = request.headers.get('x-admin-session')
  if (!bearer || bearer.length < 32) return null

  const tokenHash = await sha256(bearer)
  const { data } = await client.from('admin_sessions')
    .select('id, expires_at, revoked_at')
    .eq('token_hash', tokenHash)
    .maybeSingle()

  if (!data || data.revoked_at || new Date(data.expires_at).getTime() <= Date.now()) return null

  await client.from('admin_sessions')
    .update({ last_seen_at: new Date().toISOString() })
    .eq('id', data.id)

  return { id: data.id, tokenHash }
}

async function rpc(
  client: ReturnType<typeof adminClient>,
  name: string,
  args: Record<string, unknown> = {},
) {
  const { data, error } = await client.rpc(name, args)
  if (error) throw new Error(error.message)
  return data
}

Deno.serve(async (request) => {
  const origin = allowedOrigin(request)
  if (!origin) return response({ error: 'Origine non autorisée.' }, 403)
  if (request.method === 'OPTIONS') return response(null, 204, origin)
  if (request.method !== 'POST') return response({ error: 'Méthode non autorisée.' }, 405, origin)

  try {
    const body = await request.json() as RequestBody
    const client = adminClient()

    if (body.action === 'login') {
      const attemptKey = await fingerprint(request)
      if (await isBlocked(client, attemptKey)) {
        return response({ error: 'Trop de tentatives. Réessayez plus tard.' }, 429, origin)
      }

      const password = typeof body.password === 'string' ? body.password : ''
      const expected = Deno.env.get('ADMIN_PASSWORD')

      if (!expected || !(await equalSecret(password, expected))) {
        await recordFailure(client, attemptKey)
        return response({ error: 'Mot de passe invalide.' }, 401, origin)
      }

      await client.from('admin_login_attempts').delete().eq('fingerprint', attemptKey)

      const sessionToken = token()
      const expiresAt = new Date(Date.now() + 8 * 60 * 60_000).toISOString()
      const { error } = await client.from('admin_sessions').insert({
        token_hash: await sha256(sessionToken),
        expires_at: expiresAt,
      })

      if (error) throw error
      return response({ sessionToken, expiresAt }, 200, origin)
    }

    const activeSession = await session(client, request)
    if (!activeSession) {
      return response({ error: 'Session administrateur invalide ou expirée.' }, 401, origin)
    }

    if (body.action === 'logout') {
      await client.from('admin_sessions')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', activeSession.id)
      return response({ ok: true }, 200, origin)
    }

    const actions: Record<string, () => Promise<unknown>> = {
      dashboard: () => rpc(client, 'edge_admin_dashboard'),

      participants: () => rpc(client, 'edge_admin_participants', {
        p_query: typeof body.query === 'string' ? body.query : null,
      }),

      addParticipant: async () => {
        const name = typeof body.name === 'string' ? body.name : ''
        if (!name.trim()) throw new Error('Le prénom est obligatoire.')

        const enrollmentCode = token()
        const id = await rpc<string>(client, 'edge_admin_add_participant', {
          p_name: name,
          p_enrollment_code_hash: await sha256(enrollmentCode),
        })

        return { id, enrollmentCode }
      },

      issueEnrollmentCode: async () => {
        const id = typeof body.id === 'string' ? body.id : ''
        if (!id) throw new Error('Participant invalide.')

        const enrollmentCode = token()
        await rpc(client, 'edge_admin_issue_enrollment_code', {
          p_id: id,
          p_enrollment_code_hash: await sha256(enrollmentCode),
        })

        return { enrollmentCode }
      },

      updateParticipant: () => rpc(client, 'edge_admin_update_participant', {
        p_id: body.id,
        p_name: body.name,
      }),

      deleteParticipant: () => rpc(client, 'edge_admin_delete_participant', {
        p_id: body.id,
      }),

      prepareDraw: () => rpc(client, 'edge_admin_prepare_draw'),
      launchDraw: () => rpc(client, 'edge_admin_launch_draw'),
      resetDraw: () => rpc(client, 'edge_admin_reset_draw', {
        p_confirmation: 'RÉINITIALISER LE TIRAGE',
      }),
    }

    const handler = body.action ? actions[body.action] : undefined
    if (!handler) return response({ error: 'Action inconnue.' }, 400, origin)

    return response({ data: await handler() }, 200, origin)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Opération impossible.'
    return response({ error: message }, 400, origin)
  }
})
