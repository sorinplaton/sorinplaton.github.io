/* Home page: theme toggle (same storage key as PaperMod) and the layer filter of the post list.
   Both changes go through swap(), so they glide where the browser has view transitions. */
(function () {
  "use strict";
  var root = document.documentElement;
  var calm = matchMedia("(prefers-reduced-motion: reduce)");

  /* Run a change to the page as a view transition; without them, or with reduced motion, just run it. */
  function swap(fn) {
    if (!document.startViewTransition || calm.matches) { fn(); return; }
    document.startViewTransition(fn);
  }

  /* Arrival: each [data-rise] block eases in once, the first time it enters the screen. home.css
     holds it back only while <html> has "js" and motion is allowed; here it gets "in", then the
     hook is removed so the block goes back to its own hover transitions. */
  window.homeReady = true;
  var rises = [].slice.call(document.querySelectorAll("[data-rise]"));
  var io = null;
  function settle(el) { if (io) io.unobserve(el); el.removeAttribute("data-rise"); el.classList.remove("in"); el.style.removeProperty("--d"); }
  if (!("IntersectionObserver" in window) || calm.matches) rises.forEach(settle);
  else {
    io = new IntersectionObserver(function (entries) {
      var i = 0;
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        var el = e.target, wait = Math.min(i++ * 60, 180);
        io.unobserve(el);
        el.style.setProperty("--d", wait + "ms");
        el.classList.add("in");
        setTimeout(function () { settle(el); }, wait + 600);
      });
    }, { rootMargin: "0px 0px -8% 0px" });
    rises.forEach(function (el) { io.observe(el); });
  }

  var tgl = document.querySelector("[data-theme-toggle]");
  if (tgl) tgl.addEventListener("click", function () {
    var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    try { localStorage.setItem("pref-theme", next); } catch (e) {}
    swap(function () { root.setAttribute("data-theme", next); });
  });

  var chips = [].slice.call(document.querySelectorAll(".chip"));
  var rows = [].slice.call(document.querySelectorAll(".post"));
  var title = document.querySelector(".wall__title");
  var count = document.querySelector(".wall__count");
  if (!chips.length || !title || !count) return;
  /* A name per row lets each one travel to its new place on its own. */
  rows.forEach(function (c, i) { c.style.viewTransitionName = "post-" + i; });
  function pick(layer, name) {
    var n = 0;
    rows.forEach(function (c) { var on = !layer || c.getAttribute("data-layer") === layer; c.hidden = !on; if (on) n++; });
    chips.forEach(function (c) { c.setAttribute("aria-pressed", String((c.getAttribute("data-layer") || "") === layer)); });
    title.textContent = name || title.getAttribute("data-all");
    count.textContent = count.getAttribute("data-fmt").replace("%d", n).replace("%d", rows.length);
  }
  chips.forEach(function (c) {
    c.addEventListener("click", function () {
      rows.forEach(settle); /* a filtered list is shown whole, with no arrival left to play */
      swap(function () { pick(c.getAttribute("data-layer") || "", c.getAttribute("data-name")); });
    });
  });
})();
