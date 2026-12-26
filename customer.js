// Confirm that the visitor is a signed-in customer before showing the account page.
fetch("/api/me").then(response=>response.json()).then(result=>{if(result.role==="owner")window.location.href="admin.html";else if(result.role!=="customer")window.location.href="admin-login.html"}).catch(()=>window.location.href="admin-login.html");

// End the server session and return to the public website.
document.getElementById("logoutButton").addEventListener("click",async()=>{await fetch("/api/logout",{method:"POST"});window.location.href="index.html"});

// Delete the customer account after confirmation.
document.getElementById("deleteAccountButton").addEventListener("click",async()=>{if(!confirm("Delete your account and bookings?"))return;const response=await fetch("/api/account",{method:"DELETE"});if(response.ok)window.location.href="index.html"});
