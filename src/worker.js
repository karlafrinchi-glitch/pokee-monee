// Cozee & Monee — API comptes + sauvegarde. Les fichiers de /public sont servis tels quels.
const DAY = 86400000, YEAR = 365 * DAY, MAX_STATE = 8 * 1024 * 1024;
const enc = new TextEncoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const rand = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return a; };
const sha = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

async function hashPass(pw, saltB64) {
  const salt = Uint8Array.from(atob(saltB64), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256));
}
function same(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const err = (msg, status = 400) => json({ error: msg }, status);
const cookie = (tok, age) => `cm_s=${tok}; Path=/api; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;

function premiumOf(u, env) {
  const now = Date.now(), payOn = env.PAY_ON === 'true';
  const paid = u.plan !== 'free' && u.plan_end > now, trial = u.trial_end > now;
  return { premium: !payOn || paid || trial, paid, trial: !paid && trial, trialEnd: u.trial_end, plan: u.plan, planEnd: u.plan_end, payOn };
}
const me = (u, env) => ({ email: u.email, created: u.created, news: !!u.news, planner: !!u.planner, home: u.home || null, ...premiumOf(u, env) });
const skey = u => 's:' + u.id;   // chacun garde ses propres données, même dans un foyer
// Dans un foyer, un abonnement Premium (ou le planner) d'un membre profite à tous.
// Un foyer ne fusionne plus les données : chacun voit les dépenses des autres, en lecture seule.
async function leaveHome(env, u, deleting) {
  const home = u.home;
  await env.DB.prepare('UPDATE users SET home=NULL WHERE id=?').bind(u.id).run();
  const n = (await env.DB.prepare('SELECT COUNT(*) n FROM users WHERE home=?').bind(home).first()).n;
  if (!n) await env.DATA.delete('h:' + home);
}
// Passage à l'ancien foyer commun -> comptes séparés (une seule fois par membre).
// hmig=1 : ce membre récupère les données communes (h:) ; hmig=2 : il garde les siennes (s:).
async function migrate(u, env) {
  if (!u.hmig) return;
  if (u.hmig === 1 && u.home) {
    const h = await env.DATA.getWithMetadata('h:' + u.home, { type: 'text' });
    if (h.value) await env.DATA.put('s:' + u.id, h.value, { metadata: { updated: Date.now() } });
  }
  await env.DB.prepare('UPDATE users SET hmig=0 WHERE id=?').bind(u.id).run();
  u.hmig = 0;
}
// Ce qu'un membre du foyer voit du budget d'un autre (lecture seule) : revenus, dépenses, factures, épargne.
function peekOf(raw) {
  let d = null; try { d = JSON.parse(raw || 'null'); } catch (_) {}
  const B = (d && d.bud) || {}; const months = {};
  for (const [k, m] of Object.entries(B.months || {})) {
    if (!m) continue;
    months[k] = { rev: (m.rev || []).map(x => ({ l: x.l, a: x.a, day: x.day })), fix: (m.fix || []).map(x => ({ l: x.l, a: x.a, day: x.day, paid: x.paid })), ep: (m.ep || []).map(x => ({ l: x.l, a: x.a })),
      env: (m.env || []).map(x => ({ id: x.id, l: x.l, p: x.p, c: x.c })), dep: (m.dep || []).map(x => ({ a: x.a, l: x.l, env: x.env, d: x.d, t: x.t })),
      nsd: [], skip: m.skip || [], dskip: m.dskip || [], dpaid: m.dpaid || [], start: '' };
  }
  return { who: String(B.who || '').slice(0, 24), months, subs: B.subs || [], debts: B.debts || [], sales: (B.sales || []).filter(x => x.st === 'vendu').map(x => ({ l: x.l, pv: x.pv, fee: x.fee, d: x.d, st: x.st })), salesRev: B.salesRev !== false, goals: [], ch: {} };
}
async function meA(u, env) {
  const m = me(u, env);
  if (!u.home) return m;
  const rows = (await env.DB.prepare('SELECT * FROM users WHERE home=?').bind(u.home).all()).results || [];
  m.members = rows.map(r => r.id === u.id ? 'toi' : r.email);
  for (const r of rows) { const pr = premiumOf(r, env); if (pr.paid) { m.premium = true; m.paid = true; } if (r.planner) m.planner = true; }
  return m;
}

// ---- Brevo (emails) : actif seulement si le secret BREVO_KEY et les ids de listes sont posés ----
const brevoOn = env => !!(env.BREVO_KEY && env.BREVO_LIST_ACCOUNTS);
async function brevo(env, method, path, body) {
  if (!env.BREVO_KEY) return null;
  const r = await fetch('https://api.brevo.com/v3' + path, { method, headers: { 'api-key': env.BREVO_KEY, 'content-type': 'application/json', accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok && r.status !== 404) console.error('brevo', method, path, r.status, await r.text().catch(() => ''));
  return r;
}
function brevoUpsert(env, email, news, source) {
  if (!brevoOn(env)) return Promise.resolve();
  const lists = [+env.BREVO_LIST_ACCOUNTS];
  if (news && env.BREVO_LIST_NEWS) lists.push(+env.BREVO_LIST_NEWS);
  const body = { email, updateEnabled: true, listIds: lists };
  if (!news && env.BREVO_LIST_NEWS) body.unlinkListIds = [+env.BREVO_LIST_NEWS];
  return brevo(env, 'POST', '/contacts', body);
}
function brevoNews(env, email, on, source) {
  if (!env.BREVO_KEY || !env.BREVO_LIST_NEWS) return Promise.resolve();
  const lid = source === 'grille' ? +(env.BREVO_LIST_GRILLE || 7) : +env.BREVO_LIST_NEWS;
  if (on) return brevo(env, 'POST', '/contacts', { email, updateEnabled: true, listIds: [lid] });
  return brevo(env, 'POST', `/contacts/lists/${+env.BREVO_LIST_NEWS}/contacts/remove`, { emails: [email] });
}

async function newSession(env, uid) {
  const tok = b64(rand(32)).replace(/[+/=]/g, c => ({ '+': '-', '/': '_', '=': '' })[c]);
  const now = Date.now();
  await env.DB.prepare('INSERT INTO sessions (token_hash,user_id,created,expires) VALUES (?,?,?,?)').bind(await sha(tok), uid, now, now + YEAR).run();
  return tok;
}
async function currentUser(req, env) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)cm_s=([^;]+)/);
  if (!m) return null;
  const th = await sha(m[1]);
  const row = await env.DB.prepare('SELECT u.*, s.token_hash AS th, s.expires AS sexp FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?').bind(th).first();
  if (!row || row.sexp < Date.now()) return null;
  return row;
}
async function limited(env, key, max = 8, win = 15 * 60000) {
  const now = Date.now(), r = await env.DB.prepare('SELECT n, first FROM attempts WHERE key=?').bind(key).first();
  if (!r || now - r.first > win) { await env.DB.prepare('INSERT OR REPLACE INTO attempts (key,n,first) VALUES (?,?,?)').bind(key, 1, now).run(); return false; }
  if (r.n >= max) return true;
  await env.DB.prepare('UPDATE attempts SET n=n+1 WHERE key=?').bind(key).run(); return false;
}
const cleanEmail = e => String(e || '').trim().toLowerCase();
const okEmail = e => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e) && e.length <= 254;

async function api(req, env, url, ctx) {
  const p = url.pathname, method = req.method;
  if (method !== 'GET' && method !== 'HEAD') {
    const origin = req.headers.get('origin');
    if (origin && new URL(origin).host !== url.host) return err('Origine refusée', 403);
    if (!(req.headers.get('content-type') || '').includes('application/json')) return err('Format invalide', 415);
  }
  const body = method === 'POST' || method === 'PUT' ? await req.json().catch(() => ({})) : {};
  const ip = req.headers.get('cf-connecting-ip') || 'x';

  if (p === '/api/signup' && method === 'POST') {
    const email = cleanEmail(body.email), pw = String(body.password || '');
    if (!okEmail(email)) return err('Adresse email invalide');
    if (pw.length < 8) return err('Le mot de passe doit faire au moins 8 caractères');
    if (await limited(env, 'signup:' + ip, 10, 3600000)) return err('Trop d’essais, réessaie dans une heure', 429);
    if (await env.DB.prepare('SELECT 1 FROM users WHERE email=?').bind(email).first()) return err('Un compte existe déjà avec cet email. Connecte-toi.', 409);
    const salt = b64(rand(16)), id = crypto.randomUUID(), now = Date.now();
    const news = body.news === true ? 1 : 0;
    await env.DB.prepare('INSERT INTO users (id,email,pass,salt,created,trial_end,news) VALUES (?,?,?,?,?,?,?)').bind(id, email, await hashPass(pw, salt), salt, now, now + (+env.TRIAL_DAYS || 7) * DAY, news).run();
    ctx.waitUntil(brevoUpsert(env, email, news, 'appli'));
    const tok = await newSession(env, id);
    const u = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first();
    return json({ me: await meA(u, env), hasData: false }, 200, { 'set-cookie': cookie(tok, YEAR / 1000) });
  }
  if (p === '/api/login' && method === 'POST') {
    const email = cleanEmail(body.email), pw = String(body.password || '');
    if (await limited(env, 'login:' + email) || await limited(env, 'loginip:' + ip, 30)) return err('Trop d’essais. Réessaie dans 15 minutes.', 429);
    const u = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
    const h = u ? await hashPass(pw, u.salt) : await hashPass(pw, 'AAAAAAAAAAAAAAAAAAAAAA==');
    if (!u || !same(h, u.pass)) return err('Email ou mot de passe incorrect', 401);
    await env.DB.prepare('DELETE FROM attempts WHERE key=?').bind('login:' + email).run();
    const tok = await newSession(env, u.id);
    const meta = await env.DATA.getWithMetadata(skey(u), { type: 'text' });
    return json({ me: await meA(u, env), hasData: !!meta.value, updated: meta.metadata?.updated || 0 }, 200, { 'set-cookie': cookie(tok, YEAR / 1000) });
  }
  if (p === '/api/forgot' && method === 'POST') {
    const email = cleanEmail(body.email);
    if (!okEmail(email)) return err('Adresse email invalide');
    if (await limited(env, 'forgot:' + email, 3, 3600000) || await limited(env, 'forgotip:' + ip, 10, 3600000)) return err('Trop de demandes. Réessaie dans une heure.', 429);
    if (!env.BREVO_KEY) return err('Envoi impossible pour le moment. Écris à bonjour@cozeemonee.com', 503);
    const u = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first();
    if (u) {
      const tok = b64(rand(32)).replace(/[+/=]/g, c => ({ '+': '-', '/': '_', '=': '' })[c]);
      await env.DB.prepare('DELETE FROM resets WHERE expires<?').bind(Date.now()).run();
      await env.DB.prepare('INSERT INTO resets (token_hash,user_id,expires) VALUES (?,?,?)').bind(await sha(tok), u.id, Date.now() + 3600000).run();
      const link = 'https://app.cozeemonee.com/?reset=' + tok;
      const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;padding:28px;color:#1C1714;background:#FFFFFF"><p style="font-family:Georgia,serif;font-size:24px;font-weight:bold;margin:0 0 18px">Cozee <span style="color:#D9A441">&amp;</span> Monee</p><p style="font-size:16px;line-height:1.7">Bonjour, tu as demandé à changer ton mot de passe. Touche le bouton ci-dessous pour en choisir un nouveau. Le lien marche pendant 1 heure.</p><p style="margin:26px 0"><a href="${link}" style="background:#8A5A14;color:#FFFFFF;text-decoration:none;font-weight:bold;padding:14px 26px;border-radius:999px;display:inline-block">Choisir un mot de passe</a></p><p style="font-size:13px;line-height:1.6;color:#6B5E52">Ce n’est pas toi ? Ignore cet email, ton mot de passe ne change pas.</p><p style="font-size:12px;color:#6B5E52;margin-top:26px">Cozee &amp; Monee · Miramas, France</p></div>`;
      ctx.waitUntil(brevo(env, 'POST', '/smtp/email', { sender: { name: 'Cozee & Monee', email: 'bonjour@cozeemonee.com' }, to: [{ email }], subject: 'Ton nouveau mot de passe Cozee & Monee', htmlContent: html, tags: ['reset'] }));
    }
    return json({ ok: true });
  }
  if (p === '/api/reset' && method === 'POST') {
    const tok = String(body.token || ''), pw = String(body.password || '');
    if (pw.length < 8) return err('Le mot de passe doit faire au moins 8 caractères');
    if (await limited(env, 'reset:' + ip, 10, 3600000)) return err('Trop d’essais, réessaie plus tard', 429);
    const th = await sha(tok), r = await env.DB.prepare('SELECT * FROM resets WHERE token_hash=?').bind(th).first();
    if (!tok || !r || r.expires < Date.now()) return err('Ce lien a expiré. Redemande un email depuis « Mot de passe oublié ».', 400);
    const salt = b64(rand(16));
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET pass=?, salt=? WHERE id=?').bind(await hashPass(pw, salt), salt, r.user_id),
      env.DB.prepare('DELETE FROM resets WHERE user_id=?').bind(r.user_id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(r.user_id)]);
    const u = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(r.user_id).first();
    const s2 = await newSession(env, u.id);
    const meta = await env.DATA.getWithMetadata(skey(u), { type: 'text' });
    return json({ me: await meA(u, env), hasData: !!meta.value, updated: meta.metadata?.updated || 0 }, 200, { 'set-cookie': cookie(s2, YEAR / 1000) });
  }
  if (p === '/api/newsletter' && method === 'POST') {
    const email = cleanEmail(body.email);
    if (!okEmail(email)) return err('Adresse email invalide');
    if (body.consent !== true) return err('Coche la case pour recevoir nos emails');
    if (await limited(env, 'news:' + ip, 10, 3600000)) return err('Trop d’essais, réessaie plus tard', 429);
    if (!env.BREVO_KEY || !env.BREVO_LIST_NEWS) return err('Inscription bientôt ouverte, reviens très vite !', 503);
    const r = await brevoNews(env, email, true, String(body.source || 'site').slice(0, 30));
    if (!r || !r.ok) return err('Inscription impossible pour le moment, réessaie plus tard', 502);
    return json({ ok: true });
  }
  if (p === '/api/hit' && method === 'POST') {
    // Compteur anonyme : un total par jour et par événement, sans email, sans cookie, sans IP stockée.
    const EV = ['grille_vue', 'grille_pdf', 'grille_vers_appli', 'appli_depuis_grille', 'compte_depuis_grille'];
    const e = String(body.e || '');
    if (!EV.includes(e)) return err('?', 400);
    if (await limited(env, 'hit:' + e + ':' + (await sha(ip)).slice(0, 16), 20, 3600000)) return json({ ok: true });
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare('INSERT INTO stats (day, ev, n) VALUES (?, ?, 1) ON CONFLICT(day, ev) DO UPDATE SET n = n + 1').bind(day, e).run();
    return json({ ok: true });
  }
  if (p === '/api/logout' && method === 'POST') {
    const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)cm_s=([^;]+)/);
    if (m) await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha(m[1])).run();
    return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
  }

  const u = await currentUser(req, env);
  if (p === '/api/me' && method === 'GET') return u ? json({ me: await meA(u, env) }) : json({ me: null, payOn: env.PAY_ON === 'true' });
  if (!u) return err('Connecte-toi d’abord', 401);

  await migrate(u, env);
  if (p === '/api/state' && method === 'GET') {
    const r = await env.DATA.getWithMetadata(skey(u), { type: 'text' });
    return json({ data: r.value ? JSON.parse(r.value) : null, updated: r.metadata?.updated || 0, home: u.home || null, solo: 1 });
  }
  if (p === '/api/state' && method === 'PUT') {
    const raw = JSON.stringify(body.data ?? null);
    if (u.home && body.solo !== 1) return err('Mets à jour l’appli : ferme-la complètement puis rouvre-la.', 426);
    if (raw.length > MAX_STATE) return err('Données trop lourdes (photos ?)', 413);
    if (body.base != null && !body.force) {
      const cur = await env.DATA.getWithMetadata(skey(u), { type: 'text' });
      const cu = cur.metadata?.updated || 0;
      if (cur.value && cu !== body.base) return json({ conflict: true, data: JSON.parse(cur.value), updated: cu }, 409);
    }
    const updated = Date.now();
    await env.DATA.put(skey(u), raw, { metadata: { updated } });
    return json({ ok: true, updated });
  }
  if (p === '/api/news' && method === 'POST') {
    const on = body.on === true ? 1 : 0;
    await env.DB.prepare('UPDATE users SET news=? WHERE id=?').bind(on, u.id).run();
    ctx.waitUntil(brevoNews(env, u.email, !!on, 'appli'));
    return json({ ok: true, news: !!on });
  }
  if (p === '/api/password' && method === 'POST') {
    const pw = String(body.newPassword || '');
    if (pw.length < 8) return err('Le mot de passe doit faire au moins 8 caractères');
    if (!same(await hashPass(String(body.password || ''), u.salt), u.pass)) return err('Mot de passe actuel incorrect', 401);
    const salt = b64(rand(16));
    await env.DB.prepare('UPDATE users SET pass=?, salt=? WHERE id=?').bind(await hashPass(pw, salt), salt, u.id).run();
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').bind(u.id, u.th).run();
    return json({ ok: true });
  }
  if (p === '/api/aquarelle' && method === 'POST') {
    // La photo d'un plat, repeinte en aquarelle façon Cozee & Monee (fal.ai, FLUX Kontext pro).
    if (!env.FAL_KEY) return err('Aquarelle bientôt disponible', 503);
    const img = String(body.image || '');
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(img) || img.length > 1500000) return err('Photo invalide', 400);
    if (!(await meA(u, env)).premium) return err('Réservé au Premium', 402);
    if (await limited(env, 'aq:' + u.id, 8, 86400000)) return err('Tu as peint assez de plats pour aujourd’hui, reviens demain !', 429);
    const prompt = 'Repaint this food photo as a soft hand-painted watercolor illustration, cozy storybook style: delicate brown ink outlines, gentle washes of warm honey yellow, sage green and terracotta, visible paper texture, soft light, clean white paper background around the dish. Keep exactly the same dish, plate and composition. No text, no people, no hands.';
    let r;
    try {
      r = await fetch('https://fal.run/fal-ai/flux-pro/kontext', { method: 'POST', headers: { Authorization: 'Key ' + env.FAL_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({ prompt, image_url: img, num_images: 1, output_format: 'jpeg', guidance_scale: 3.5 }) });
    } catch (_) { return err('Aquarelle indisponible, réessaie plus tard', 502); }
    if (!r.ok) return err('Aquarelle indisponible, réessaie plus tard', 502);
    const out = await r.json().catch(() => null);
    const url = out && out.images && out.images[0] && out.images[0].url;
    if (!url) return err('Aquarelle indisponible, réessaie plus tard', 502);
    if (url.startsWith('data:')) return json({ image: url });
    const ir = await fetch(url); if (!ir.ok) return err('Aquarelle indisponible, réessaie plus tard', 502);
    const buf = new Uint8Array(await ir.arrayBuffer()); let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return json({ image: 'data:' + (ir.headers.get('content-type') || 'image/jpeg') + ';base64,' + btoa(bin) });
  }
  if (p === '/api/home' && method === 'GET') {
    if (!u.home) return json({ home: null });
    const rows = (await env.DB.prepare('SELECT id,email FROM users WHERE home=?').bind(u.home).all()).results || [];
    return json({ home: u.home, members: rows.map(r => ({ me: r.id === u.id, email: r.email })) });
  }
  if (p === '/api/home/peek' && method === 'GET') {
    if (!u.home) return json({ home: null, members: [] });
    const rows = (await env.DB.prepare('SELECT id,email FROM users WHERE home=? AND id<>?').bind(u.home, u.id).all()).results || [];
    const members = [];
    for (const r of rows) members.push({ email: r.email, bud: peekOf(await env.DATA.get('s:' + r.id)) });
    return json({ home: u.home, members });
  }
  if (p === '/api/home/invite' && method === 'POST') {
    let home = u.home;
    if (!home) {
      home = crypto.randomUUID();
      await env.DB.prepare('UPDATE users SET home=? WHERE id=?').bind(home, u.id).run();
    }
    const n = (await env.DB.prepare('SELECT COUNT(*) n FROM users WHERE home=?').bind(home).first()).n;
    if (n >= 6) return err('Ton foyer compte déjà 6 personnes', 400);
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const r = rand(6); let code = ''; for (const b of r) code += A[b % A.length];
    await env.DATA.put('inv:' + code, home, { expirationTtl: 172800 });
    return json({ code, home, expires: Date.now() + 172800000 });
  }
  if (p === '/api/home/join' && method === 'POST') {
    const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (await limited(env, 'join:' + u.id, 10)) return err('Trop d’essais. Réessaie plus tard.', 429);
    const home = code.length === 6 ? await env.DATA.get('inv:' + code) : null;
    if (!home) return err('Ce code n’existe pas ou a expiré. Demande un nouveau code.', 400);
    if (u.home === home) return err('Tu fais déjà partie de ce foyer', 400);
    const n = (await env.DB.prepare('SELECT COUNT(*) n FROM users WHERE home=?').bind(home).first()).n;
    if (n >= 6) return err('Ce foyer compte déjà 6 personnes', 400);
    if (u.home) await leaveHome(env, u);
    await env.DB.prepare('UPDATE users SET home=? WHERE id=?').bind(home, u.id).run();
    u.home = home;
    return json({ me: await meA(u, env) });
  }
  if (p === '/api/home/leave' && method === 'POST') {
    if (!u.home) return json({ ok: true });
    await leaveHome(env, u);
    u.home = null;
    return json({ me: await meA(u, env) });
  }
  if (p === '/api/account' && method === 'POST' && body.action === 'delete') {
    if (!same(await hashPass(String(body.password || ''), u.salt), u.pass)) return err('Mot de passe incorrect', 401);
    await env.DATA.delete('s:' + u.id);
    if (u.home) await leaveHome(env, u, true);
    ctx.waitUntil(brevo(env, 'DELETE', '/contacts/' + encodeURIComponent(u.email)));
    await env.DB.batch([env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(u.id), env.DB.prepare('DELETE FROM users WHERE id=?').bind(u.id)]);
    return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
  }
  return err('Introuvable', 404);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, url, ctx); }
      catch (e) { console.error(e); return err('Oups, petit souci serveur. Réessaie.', 500); }
    }
    // cozeemonee.com = le site vitrine ; app.cozeemonee.com (et l'adresse workers.dev) = l'appli
    if (url.hostname === 'www.cozeemonee.com') return Response.redirect('https://cozeemonee.com' + url.pathname + url.search, 301);
    if (url.hostname === 'cozeemonee.com') {
      if (url.pathname === '/app' || url.pathname === '/app/') return Response.redirect('https://app.cozeemonee.com/', 302);
      const keep = /^\/(site|defi|menu)\//.test(url.pathname) || /^\/(apple-touch-icon|icon-\d+|favicon)/.test(url.pathname);
      if (!keep) {
        const u = new URL(req.url); u.pathname = '/site' + (url.pathname === '/' ? '/' : url.pathname);
        const r = await env.ASSETS.fetch(new Request(u, req));
        if (r.status !== 404) return r;
      }
    }
    return env.ASSETS.fetch(req);
  }
};
