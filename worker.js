// Cloudflare Worker entry point for the SVSP Events website.

// Return a JSON response with the correct content type.
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

// Read the signed admin session cookie from the browser request.
function getCookie(request, name) {
  const cookies = request.headers.get("Cookie") || "";
  const item = cookies.split(";").map(value => value.trim()).find(value => value.startsWith(`${name}=`));
  return item ? decodeURIComponent(item.substring(name.length + 1)) : "";
}

// Convert bytes to a URL-safe Base64 string.
function toBase64(bytes) {
  let text = "";
  bytes.forEach(byte => { text += String.fromCharCode(byte); });
  return btoa(text).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

// Convert a URL-safe Base64 string back to bytes.
function fromBase64(value) {
  const text = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = text + "=".repeat((4 - text.length % 4) % 4);
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
}

// Create a cryptographic signature for a session value.
async function sign(value, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  return toBase64(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value))));
}

// Create a strong password hash before saving a customer password.
async function hashPassword(password, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, key, 256);
  return `${toBase64(salt)}.${toBase64(new Uint8Array(bits))}`;
}

// Compare a password with a previously saved password hash.
async function verifyPassword(password, savedHash) {
  const parts = String(savedHash || "").split(".");
  if (parts.length !== 2) return false;
  const expected = await hashPassword(password, fromBase64(parts[0]));
  return expected === savedHash;
}

// Create a signed cookie for an authenticated customer or owner.
async function createSession(role, userId, secret) {
  const value = `${role}:${userId}:${Date.now() + 8 * 60 * 60 * 1000}`;
  return `${toBase64(new TextEncoder().encode(value))}.${await sign(value, secret)}`;
}

// Check that the session cookie was created by this Worker and has not expired.
async function isAdmin(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const token = getCookie(request, "svsp_admin");
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const value = new TextDecoder().decode(fromBase64(parts[0]));
  const values = value.split(":");
  const expires = Number(values[2]);
  if (values[0] !== "owner" || !Number.isFinite(expires) || expires < Date.now()) return false;
  return parts[1] === await sign(value, env.ADMIN_PASSWORD);
}

// Check whether the request contains a valid customer session cookie.
async function isCustomer(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const token = getCookie(request, "svsp_user").split(".");
  if (token.length !== 2) return false;
  const value = new TextDecoder().decode(fromBase64(token[0]));
  const parts = value.split(":");
  return parts[0] === "customer" && Number(parts[2]) > Date.now() && token[1] === await sign(value, env.ADMIN_PASSWORD);
}

// Return the customer ID from a valid customer cookie.
async function customerId(request, env) {
  if (!await isCustomer(request, env)) return "";
  return new TextDecoder().decode(fromBase64(getCookie(request, "svsp_user").split(".")[0])).split(":")[1];
}

// Validate and normalize a product received from an admin request.
function productFromBody(body, existing = {}) {
  const price = Number(body.price);
  if (!body.name || !body.category || !Number.isFinite(price) || price < 0) return null;
  const status = ["available", "coming_soon", "not_available"].includes(body.status) ? body.status : "available";
  return { name: String(body.name).trim(), category: String(body.category).trim(), price: Math.round(price), description: String(body.description || "").trim(), image: String(body.image || ""), status, isVisible: body.isVisible === false ? 0 : 1, id: existing.id || crypto.randomUUID() };
}

// Handle API requests and serve the existing static website files.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    if (url.pathname === "/api/register" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const email = String(body.email || "").trim().toLowerCase() || null;
      const mobile = String(body.mobile || "").replace(/\D/g, "") || null;
      const password = String(body.password || "");
      if ((!email && !mobile) || password.length < 8) return json({ error: "Enter an email or mobile number and a password of at least 8 characters" }, 400);
      const duplicate = await env.DB.prepare("SELECT id FROM users WHERE (email = ? AND email IS NOT NULL) OR (mobile = ? AND mobile IS NOT NULL)").bind(email, mobile).first();
      if (duplicate) return json({ error: "This email or mobile number is already registered" }, 409);
      const id = crypto.randomUUID();
      await env.DB.prepare("INSERT INTO users (id, email, mobile, password_hash, role) VALUES (?, ?, ?, ?, 'customer')").bind(id, email, mobile, await hashPassword(password)).run();
      return json({ success: true, role: "customer" }, 201);
    }
    if (url.pathname === "/api/login" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const identity = String(body.identity || "").trim().toLowerCase();
      const username = String(env.ADMIN_USERNAME || "").trim().toLowerCase();
      if (username && env.ADMIN_PASSWORD && identity === username && body.password === env.ADMIN_PASSWORD) {
        const token = await createSession("owner", "owner", env.ADMIN_PASSWORD);
        return new Response(JSON.stringify({ success: true, role: "owner" }), { headers: { "Content-Type": "application/json", "Set-Cookie": `svsp_admin=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800` } });
      }
      const user = await env.DB.prepare("SELECT id, password_hash, role FROM users WHERE LOWER(email) = ? OR mobile = ?").bind(identity, identity.replace(/\D/g, "")).first();
      if (!user) return json({ error: "This account is not registered. Please create an account first." }, 404);
      if (!(await verifyPassword(body.password, user.password_hash))) return json({ error: "Invalid username or password" }, 401);
      const token = await createSession(user.role, user.id, env.ADMIN_PASSWORD);
      return new Response(JSON.stringify({ success: true, role: user.role }), { headers: { "Content-Type": "application/json", "Set-Cookie": `svsp_user=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800` } });
    }
    if (url.pathname === "/api/logout" && request.method === "POST") { const headers = new Headers(); headers.append("Set-Cookie", "svsp_admin=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0"); headers.append("Set-Cookie", "svsp_user=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0"); return new Response(null, { status: 204, headers }); }
    if (url.pathname === "/api/me" && request.method === "GET") {
      if (await isAdmin(request, env)) return json({ authenticated: true, role: "owner" });
      if (await isCustomer(request, env)) return json({ authenticated: true, role: "customer" });
      return json({ authenticated: false, role: null });
    }
    if (url.pathname === "/api/products" && request.method === "GET") {
      const result = await env.DB.prepare("SELECT id, name, category, price, description, image, status, is_visible AS isVisible FROM products ORDER BY created_at DESC").all();
      return json({ products: result.results || [] });
    }
    if (url.pathname === "/api/requests" && request.method === "POST") {
      const userId = await customerId(request, env);
      if (!userId) return json({ error: "Customer login required" }, 401);
      const body = await request.json().catch(() => ({}));
      const items = Array.isArray(body.items) ? body.items : [];
      if (!items.length) return json({ error: "Add at least one item" }, 400);
      const days = Math.max(1, Number(body.days) || 1);
      const requestId = crypto.randomUUID();
      const total = items.reduce((sum, item) => sum + Math.max(0, Number(item.price) || 0) * Math.max(1, Number(item.quantity) || 1) * days, 0);
      await env.DB.prepare("INSERT INTO requests (id, user_id, original_total, final_total) VALUES (?, ?, ?, ?)").bind(requestId, userId, total, total).run();
      for (const item of items) await env.DB.prepare("INSERT INTO request_items (id, request_id, product_id, product_name, quantity, customer_price, owner_price, days) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(crypto.randomUUID(), requestId, String(item.productId), String(item.productName), Math.max(1, Number(item.quantity) || 1), Number(item.price) || 0, Number(item.price) || 0, days).run();
      return json({ success: true, requestId }, 201);
    }
    if (url.pathname === "/api/account" && request.method === "DELETE") {
      const userId = await customerId(request, env);
      if (!userId) return json({ error: "Customer login required" }, 401);
      await env.DB.prepare("DELETE FROM request_items WHERE request_id IN (SELECT id FROM requests WHERE user_id = ?)").bind(userId).run();
      await env.DB.prepare("DELETE FROM requests WHERE user_id = ?").bind(userId).run();
      await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId).run();
      return json({ success: true });
    }
    if (!await isAdmin(request, env)) return json({ error: "Admin login required" }, 401);
    if (url.pathname === "/api/products" && request.method === "POST") {
      const product = productFromBody(await request.json().catch(() => ({})));
      if (!product) return json({ error: "Name, category, and valid price are required" }, 400);
      await env.DB.prepare("INSERT INTO products (id, name, category, price, description, image, status, is_visible) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(product.id, product.name, product.category, product.price, product.description, product.image, product.status, product.isVisible).run();
      return json({ product }, 201);
    }
    const match = url.pathname.match(/^\/api\/products\/([^/]+)$/);
    if (match && ["PATCH", "DELETE"].includes(request.method)) {
      const id = match[1];
      if (request.method === "DELETE") { await env.DB.prepare("DELETE FROM products WHERE id = ?").bind(id).run(); return new Response(null, { status: 204 }); }
      const current = await env.DB.prepare("SELECT * FROM products WHERE id = ?").bind(id).first();
      if (!current) return json({ error: "Product not found" }, 404);
      const product = productFromBody(await request.json().catch(() => ({})), current);
      if (!product) return json({ error: "Name, category, and valid price are required" }, 400);
      await env.DB.prepare("UPDATE products SET name=?, category=?, price=?, description=?, image=?, status=?, is_visible=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(product.name, product.category, product.price, product.description, product.image, product.status, product.isVisible, id).run();
      return json({ product });
    }
    return json({ error: "API route not found" }, 404);
  }
};
