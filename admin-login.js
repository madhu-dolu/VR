// Submit the admin login form to the Cloudflare Worker API.
document.getElementById("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  const error = document.getElementById("error");
  error.textContent = "";
  const identity = document.getElementById("identity").value.trim();
  const password = document.getElementById("password").value;
  try {
    const response = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identity, password }) });
    if (!response.ok) { error.textContent = "The username or password is incorrect"; return; }
    const result = await response.json();
    window.location.href = result.role === "owner" ? "admin.html" : "customer.html";
  } catch (requestError) {
    error.textContent = "The login service is not available yet";
  }
});

// Add a simple customer registration form below the shared login form.
document.querySelector(".admin-login-card").insertAdjacentHTML("beforeend", `<hr><h2>Create customer account</h2><form id="registerForm"><label>Email<input id="registerEmail" type="email" placeholder="Optional if using mobile"></label><label>Mobile number<input id="registerMobile" type="tel" placeholder="Optional if using email"></label><label>Password<input id="registerPassword" type="password" minlength="8" required></label><button class="button button-dark full-width" type="submit">Create account</button><p id="registerMessage" class="login-error"></p></form>`);

// Create a customer account through the Worker API.
document.getElementById("registerForm").addEventListener("submit", async event => {
  event.preventDefault();
  const message = document.getElementById("registerMessage");
  const response = await fetch("/api/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: document.getElementById("registerEmail").value.trim(), mobile: document.getElementById("registerMobile").value.trim(), password: document.getElementById("registerPassword").value }) });
  const result = await response.json().catch(() => ({}));
  message.textContent = response.ok ? "Account created. You can now log in." : (result.error || "Could not create account");
});
