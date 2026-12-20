// Applies the saved theme before first paint so there is no flash of the wrong palette.
// Kept as an external file (not inline) so the strict Content-Security-Policy allows it.
(function () {
  try {
    var stored = localStorage.getItem("ai-tutor-theme");
    var theme = stored === "light" || stored === "dark" || stored === "system" ? stored : "system";
    var prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    var dark = theme === "dark" || (theme === "system" && prefersDark);
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#14110d" : "#f5efe4");
  } catch {
    // Storage may be unavailable (private mode); the default light theme still applies.
  }
})();
