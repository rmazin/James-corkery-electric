export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = env.ALLOWED_ORIGIN || "";
    const cors = {
      "Access-Control-Allow-Origin": origin === allowed ? origin : allowed,
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,Authorization",
      "Vary": "Origin"
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    const url = new URL(request.url);
    try {
      if (url.pathname === "/health" && request.method === "GET") {
        return json({ ok: true, service: "James Corkery Electric lead API" }, 200, cors);
      }
      if (url.pathname === "/api/leads" && request.method === "POST") {
        return await createLead(request, env, cors);
      }
      if (url.pathname === "/api/admin/leads" && request.method === "GET") {
        if (!env.ADMIN_API_TOKEN || request.headers.get("Authorization") !== `Bearer ${env.ADMIN_API_TOKEN}`) {
          return json({ error: "Unauthorized" }, 401, cors);
        }
        const { results } = await env.DB.prepare(
          "SELECT id, created_at, service, location, details, timing, name, phone, email, status, photo_keys FROM leads ORDER BY created_at DESC LIMIT 250"
        ).all();
        return json({ leads: results || [] }, 200, cors);
      }
      return json({ error: "Not found" }, 404, cors);
    } catch (error) {
      console.error("Lead API error", error);
      return json({ error: "Unable to process this request" }, 500, cors);
    }
  }
};

async function createLead(request, env, cors) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const form = await request.formData();
  const fields = Object.fromEntries(["service","location","details","timing","name","phone","email"].map(k => [k, String(form.get(k) || "").trim()]));
  if (!fields.service || !fields.location || !fields.details || !fields.name || (!fields.phone && !fields.email)) {
    return json({ error: "Please provide your name, message, project details, and at least one contact method (email or phone)." }, 400, cors);
  }
  if (fields.details.length > 30000 || fields.name.length > 160 || fields.phone.length > 50 || fields.email.length > 254) {
    return json({ error: "One or more fields exceed the allowed length." }, 400, cors);
  }
  const rate = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM lead_events WHERE ip = ? AND created_at > datetime('now','-1 hour')"
  ).bind(ip).first();
  if ((rate?.n || 0) >= 8) return json({ error: "Too many requests. Please try again later." }, 429, cors);

  const id = crypto.randomUUID();
  const photoKeys = [];
  const files = form.getAll("photos").filter(x => x && typeof x === "object" && "arrayBuffer" in x);
  if (files.length > 5) return json({ error: "You can attach up to five photos." }, 400, cors);
  for (const file of files) {
    if (!file.size) continue;
    if (file.size > 5 * 1024 * 1024 || !["image/jpeg","image/png","image/webp","application/pdf"].includes(file.type)) {
      return json({ error: "Attachments must be JPG, PNG, WebP, or PDF files under 5 MB each." }, 400, cors);
    }
    const key = `leads/${id}/${crypto.randomUUID()}`;
    await env.UPLOADS.put(key, file.stream(), { httpMetadata: { contentType: file.type } });
    photoKeys.push(key);
  }
  await env.DB.prepare(
    "INSERT INTO leads (id, service, location, details, timing, name, phone, email, photo_keys) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(id, fields.service, fields.location, fields.details, fields.timing, fields.name, fields.phone, fields.email, JSON.stringify(photoKeys)).run();
  await env.DB.prepare("INSERT INTO lead_events (ip) VALUES (?)").bind(ip).run();

  const [emailResult] = await Promise.allSettled([
    sendEmail(env, id, fields, photoKeys.length),
    sendSms(env, id, fields)
  ]);
  const emailSent = emailResult.status === "fulfilled" && emailResult.value === true;
  return json({ ok: true, id, emailSent, message: emailSent ? "Your request has been received and emailed." : "Your request was saved, but the email notification was not delivered." }, 201, cors);
}

async function sendEmail(env, id, f, photoCount) {
  if (!env.RESEND_API_KEY || !env.NOTIFY_EMAIL || !env.FROM_EMAIL) return false;
  const body = [
    "New James Corkery Electric website lead",
    `Lead: ${id}`, `Service: ${f.service}`, `Location: ${f.location}`,
    `Timing: ${f.timing}`, `Name: ${f.name}`, `Phone: ${f.phone}`,
    `Email: ${f.email || "Not provided"}`, `Photos uploaded: ${photoCount}`, "", f.details
  ].join("\n");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.FROM_EMAIL, to: [env.NOTIFY_EMAIL], subject: `New electrical project lead: ${f.service}`, text: body })
  });
  if (!response.ok) {
    console.error("Resend email failed", response.status, await response.text());
    return false;
  }
  return true;
}
async function sendSms(env, id, f) {
  if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_FROM || !env.NOTIFY_PHONE) return;
  const text = `New JCE lead ${id.slice(0,8)}: ${f.service}, ${f.location}. Call ${f.name} at ${f.phone}.`;
  const auth = btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`);
  const data = new URLSearchParams({ From: env.TWILIO_FROM, To: env.NOTIFY_PHONE, Body: text });
  await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
    method: "POST", headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" }, body: data
  });
}
function json(data, status, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...headers } });
}
