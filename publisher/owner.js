const form = document.getElementById("lookup");
const out = document.getElementById("lookup-result");
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const nonce = document.getElementById("nonce").value.trim();
  const response = await fetch(`./api/prescreen-requests/${encodeURIComponent(nonce)}`, { cache: "no-store" });
  const body = await response.json();
  out.textContent = response.ok ? JSON.stringify(body.record, null, 2) : body.error;
});
