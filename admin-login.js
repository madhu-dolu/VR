// Submit the admin login form to the Cloudflare Worker API.
document.getElementById("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  const error = document.getElementById("error");
  error.textContent = "";
  const identity = document.getElementById("identity").value.trim();
  const password = document.getElementById("password").value;
  try {
    const response = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identity, password }) });
    if (!response.ok) { const result = await response.json().catch(() => ({})); error.textContent = response.status === 404 ? "This account is not registered. Please create an account first." : (result.error || "The password is incorrect."); return; }
    const result = await response.json();
    window.location.href = result.role === "owner" ? "admin.html" : "customer.html";
  } catch (requestError) {
    error.textContent = "The login service is not available yet";
  }
});

