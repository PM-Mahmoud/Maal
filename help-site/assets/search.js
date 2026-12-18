// Filters the article cards on the Help Centre home page as you type.
// No network calls: every card carries its own lowercase search text.
(function () {
  var input = document.getElementById('hc-q');
  var empty = document.getElementById('hc-empty');
  if (!input) return;
  var cards = Array.prototype.slice.call(document.querySelectorAll('.hc-card'));
  var sections = Array.prototype.slice.call(document.querySelectorAll('.hc-col'));
  input.form.addEventListener('submit', function (e) { e.preventDefault(); });
  input.addEventListener('input', function () {
    var words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    var shown = 0;
    cards.forEach(function (card) {
      var text = card.getAttribute('data-search') || '';
      var match = words.every(function (w) { return text.indexOf(w) !== -1; });
      card.hidden = !match;
      if (match) shown += 1;
    });
    sections.forEach(function (s) { s.hidden = !s.querySelector('.hc-card:not([hidden])'); });
    empty.hidden = shown > 0;
  });
})();
