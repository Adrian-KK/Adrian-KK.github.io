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
