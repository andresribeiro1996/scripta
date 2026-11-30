(function () {
  var stored = null;
  try {
    stored = localStorage.getItem("theme");
  } catch (err) {}
  document.documentElement.dataset.theme =
    stored && stored !== "system"
      ? stored
      : matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
  var displayFont = null;
  var textFont = null;
  try {
    displayFont = localStorage.getItem("fontDisplay");
    textFont = localStorage.getItem("fontText");
  } catch (err) {}
  if (displayFont && displayFont !== "theme") document.documentElement.dataset.fontDisplay = displayFont;
  if (textFont && textFont !== "theme") document.documentElement.dataset.fontText = textFont;
})();
