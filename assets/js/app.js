/* ----------------------------------------------------------------
   app.js - portfolio static scripts
   ---------------------------------------------------------------- */

/* Fill footer copyright year */
(function () {
  var el = document.getElementById('year');
  if (el) {
    el.textContent = new Date().getFullYear();
  }
}());

/* Accordion: click to expand/collapse collection entries.
   Multiple panels may be open simultaneously. */
(function () {
  var buttons = document.querySelectorAll('.accordion-btn');

  buttons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var expanded = this.getAttribute('aria-expanded') === 'true';
      var panelId  = this.getAttribute('aria-controls');
      var panel    = panelId ? document.getElementById(panelId) : null;

      if (!panel) return;

      this.setAttribute('aria-expanded', expanded ? 'false' : 'true');
      panel.hidden = expanded;
    });
  });
}());
