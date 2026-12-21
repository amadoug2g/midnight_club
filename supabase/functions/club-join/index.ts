// The Midnight Club: takes the two seats, once each, for whoever holds the private invite link.
// Public sign-up stays off. This is the only way in, and it closes itself when both seats are taken.
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
class Oops extends Error { status: number; constructor(message: string, status = 400) { super(message); this.status = status; } }

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const call = (path: string, method = "GET", body?: unknown) =>
      fetch(url + path, { method, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const rows = async (path: string) => {
      const r = await call(path);
      if (!r.ok) throw new Error(`database said ${r.status}`);
      return r.json();
    };

    const body = (await req.json().catch(() => null)) ?? {};
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(body.code ?? "")));
    const hash = [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (!(await rows(`/rest/v1/invite?select=code_hash&code_hash=eq.${hash}`)).length) throw new Oops("This invite link is no longer valid.", 403);

    const taken: { seat: string; name: string }[] = await rows("/rest/v1/members?select=seat,name");
    if (body.action !== "join") return reply({ taken });

    const seat = String(body.seat), name = String(body.name ?? "").trim();
    // Nobody has to invent or remember anything: the login is random, used once to sign this device in,
    // and Face ID takes over from there. Devices without passkeys send an email and password instead.
    const own = body.email !== undefined, random = () => crypto.randomUUID().replace(/-/g, "");
    const email = own ? String(body.email).trim().toLowerCase() : `${name.normalize("NFD").toLowerCase().replace(/[^a-z0-9]/g, "") || "member"}-${random().slice(0, 6)}@midnight-club.invalid`;
    const password = own ? String(body.password ?? "") : random() + random();
    if (!["a", "b"].includes(seat)) throw new Oops("Choose a seat.");
    if (taken.some((t) => t.seat === seat)) throw new Oops("That seat was just taken. Choose the other one.", 409);
    if (!name || name.length > 20) throw new Oops("Your name can be up to 20 characters.");
    if (password.length < 10) throw new Oops("Use a password of at least 10 characters.");

    const made = await call("/auth/v1/admin/users", "POST", { email, password, email_confirm: true });
    const user = await made.json();
    if (!made.ok) {
      if (user.error_code === "email_exists") throw new Oops("That email already has an account.", 409);
      if (user.error_code === "weak_password") throw new Oops("Choose a stronger password.");
      if (made.status < 500) throw new Oops("Check that email address and try again.");
      throw new Error(`auth said ${made.status}`);
    }
    // The database allows each seat once, so two people racing for one seat cannot both get it.
    const sat = await call("/rest/v1/members", "POST", { user_id: user.id, seat, name });
    if (!sat.ok) {
      await call(`/auth/v1/admin/users/${user.id}`, "DELETE");
      throw new Oops("That seat was just taken. Choose the other one.", 409);
    }
    if ((await rows("/rest/v1/members?select=seat")).length >= 2) await call("/rest/v1/invite?code_hash=not.is.null", "DELETE");
    return reply({ email, password });
  } catch (e) {
    if (e instanceof Oops) return reply({ error: e.message }, e.status);
    console.error(e);
    return reply({ error: "Something went wrong at the door. Try again." }, 500);
  }
});
