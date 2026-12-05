document.addEventListener("submit", (event) => {
  const submitter = event.submitter;
  const target = submitter?.dataset.confirmDelete;
  if (!target) return;
  const message = target === "product"
    ? "Delete this product from the draft? Unsaved changes are discarded; the live storefront will keep it until you publish."
    : "Delete this look from the draft? The live storefront will keep it until you publish.";
  if (!window.confirm(message)) {
    event.preventDefault();
  }
});
