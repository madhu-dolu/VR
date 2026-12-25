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

// Check that the session cookie was created by this Worker and has not expired.
async function isAdmin(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const token = getCookie(request, "svsp_admin");
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const expires = Number(parts[0]);
  if (!Number.isFinite(expires) || expires < Date.now()) return false;
  return parts[1] === await sign(parts[0], env.ADMIN_PASSWORD);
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
    if (url.pathname === "/api/login" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const identity = String(body.identity || "").trim().toLowerCase();
      const username = String(env.ADMIN_USERNAME || "").trim().toLowerCase();
      if (!username || !env.ADMIN_PASSWORD || identity !== username || body.password !== env.ADMIN_PASSWORD) return json({ error: "Invalid username or password" }, 401);
      const expires = Date.now() + 8 * 60 * 60 * 1000;
      const token = `${expires}.${await sign(String(expires), env.ADMIN_PASSWORD)}`;
      return new Response(JSON.stringify({ success: true }), { headers: { "Content-Type": "application/json", "Set-Cookie": `svsp_admin=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800` } });
    }
    if (url.pathname === "/api/logout" && request.method === "POST") return new Response(null, { status: 204, headers: { "Set-Cookie": "svsp_admin=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0" } });
    if (url.pathname === "/api/me" && request.method === "GET") return json({ authenticated: await isAdmin(request, env) });
    if (url.pathname === "/api/products" && request.method === "GET") {
      const result = await env.DB.prepare("SELECT id, name, category, price, description, image, status, is_visible AS isVisible FROM products ORDER BY created_at DESC").all();
      return json({ products: result.results || [] });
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
