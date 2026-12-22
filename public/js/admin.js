// Admin pages: chart read-outs (hover, touch, arrow keys) and member search.
// Text goes in with textContent only.
(() => {
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.setAttribute('role', 'status');
  tip.hidden = true;
  document.body.append(tip);

  const show = (chart, col) => {
    chart.querySelector('.col.on')?.classList.remove('on');
    if (!col) { tip.hidden = true; return; }
    col.classList.add('on');
    const day = document.createElement('p');
    day.textContent = col.dataset.label;
    tip.replaceChildren(day, ...col.dataset.parts.split('\n').map((part) => {
      const [tone, name, value] = part.split('|');
      const row = document.createElement('div');
      const key = document.createElement('i');
      key.className = tone;
      const n = document.createElement('b');
      n.textContent = value;
      row.append(key, n, ` ${name}`);
      return row;
    }));
    tip.hidden = false;
    const box = col.getBoundingClientRect();
    const plot = chart.getBoundingClientRect();
    const left = box.left + box.width / 2 - tip.offsetWidth / 2;
    tip.style.left = `${Math.max(8, Math.min(left, document.documentElement.clientWidth - tip.offsetWidth - 8))}px`;
    tip.style.top = `${Math.max(8, plot.top - tip.offsetHeight - 8)}px`;
  };

  document.querySelectorAll('.chart').forEach((chart) => {
    const cols = [...chart.querySelectorAll('.col')];
    let at = -1;
    const pick = (i) => { at = i; show(chart, cols[i]); };
    const nearest = (e) => {
      const box = chart.querySelector('.cols').getBoundingClientRect();
      pick(Math.max(0, Math.min(cols.length - 1, Math.floor(((e.clientX - box.left) / box.width) * cols.length))));
    };
    chart.addEventListener('pointermove', nearest);
    chart.addEventListener('pointerdown', nearest);
    chart.addEventListener('pointerleave', () => pick(-1));
    chart.addEventListener('blur', () => pick(-1));
    chart.addEventListener('keydown', (e) => {
      const from = at < 0 ? cols.length : at;
      const to = { ArrowLeft: from - 1, ArrowRight: at < 0 ? 0 : at + 1, Home: 0, End: cols.length - 1 }[e.key];
      if (e.key === 'Escape') pick(-1);
      if (to === undefined) return;
      e.preventDefault();
      pick(Math.max(0, Math.min(cols.length - 1, to)));
    });
  });
  window.addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });

  // Search stays in the browser, so names and emails never reach a web address or a log.
  const search = document.getElementById('member-search');
  if (search) {
    const rows = [...document.querySelectorAll('#members tbody tr')];
    const count = document.getElementById('member-count');
    search.addEventListener('input', () => {
      const words = search.value.trim().toLowerCase();
      let shown = 0;
      rows.forEach((row) => {
        row.hidden = !row.cells[0].textContent.toLowerCase().includes(words);
        if (!row.hidden) shown += 1;
      });
      count.textContent = `${shown} shown`;
    });
  }

  document.querySelectorAll('form.send-email').forEach((form) => {
    form.addEventListener('submit', (e) => {
      const n = Number(form.elements.count.value);
      if (!confirm(`Send “${form.dataset.subject}” to ${n} ${n === 1 ? 'person' : 'people'}?`)) e.preventDefault();
    });
  });

  const invite = document.getElementById('invite-form');
  if (invite) {
    invite.addEventListener('submit', (e) => { if (!confirm('Send invite emails to the selected people?')) e.preventDefault(); });
    document.getElementById('select-all').addEventListener('change', (e) => {
      document.querySelectorAll('input[name=ids]').forEach((c) => { c.checked = e.target.checked; });
    });
  }
})();
