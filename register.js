// Submit the customer registration form to the Worker API.
document.getElementById("registerForm").addEventListener("submit", async event => {
  event.preventDefault();
  const message = document.getElementById("registerMessage");
  const response = await fetch("/api/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: document.getElementById("registerEmail").value.trim(), mobile: document.getElementById("registerMobile").value.trim(), password: document.getElementById("registerPassword").value }) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) { message.textContent = result.error || "Could not create account"; return; }
  message.textContent = "Account created successfully. Redirecting to the homepage...";
  setTimeout(() => { window.location.href = "index.html"; }, 1200);
});
