/* Home page: theme toggle (same storage key as PaperMod) and the layer filter of the diagram wall. */
(function () {
  "use strict";
  var tgl = document.querySelector("[data-theme-toggle]");
  if (tgl) tgl.addEventListener("click", function () {
    var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("pref-theme", next); } catch (e) {}
  });

  var chips = [].slice.call(document.querySelectorAll(".chip"));
  var cards = [].slice.call(document.querySelectorAll(".card"));
  var title = document.querySelector(".wall__title");
  var count = document.querySelector(".wall__count");
  if (!chips.length || !title || !count) return;
  function pick(layer, name) {
    var n = 0;
    cards.forEach(function (c) { var on = !layer || c.getAttribute("data-layer") === layer; c.hidden = !on; if (on) n++; });
    chips.forEach(function (c) { c.setAttribute("aria-pressed", String((c.getAttribute("data-layer") || "") === layer)); });
    title.textContent = name || title.getAttribute("data-all");
    count.textContent = count.getAttribute("data-fmt").replace("%d", n).replace("%d", cards.length);
  }
  chips.forEach(function (c) {
    c.addEventListener("click", function () { pick(c.getAttribute("data-layer") || "", c.getAttribute("data-name")); });
  });
})();
