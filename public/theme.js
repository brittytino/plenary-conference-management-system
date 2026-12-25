// Runs before the first paint, so dark mode does not flash.
try {
  if (localStorage.getItem("plenary-dark") === "1") document.documentElement.classList.add("dark");
} catch {
  /* storage is blocked */
}
