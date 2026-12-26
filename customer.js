// Confirm that the visitor is a signed-in customer before showing the account page.
fetch("/api/me").then(response=>response.json()).then(result=>{if(!result.authenticated)window.location.href="admin-login.html"}).catch(()=>window.location.href="admin-login.html");

// End the server session and return to the public website.
document.getElementById("logoutButton").addEventListener("click",async()=>{await fetch("/api/logout",{method:"POST"});window.location.href="index.html"});
