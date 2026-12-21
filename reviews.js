(() => {
  // Adicione as avaliações de cinco estrelas do Van's como objetos { author, text }.
  const reviews = [];

  const track = $('#reviewTrack');
  const controls = $('#reviewControls');
  if (!reviews.length) return;

  for (const [index, { author, text }] of reviews.entries()) {
    const card = document.createElement('article');
    card.className = 'review-card';
    card.setAttribute('aria-label', `Avaliação ${index + 1} de ${reviews.length}`);
    card.innerHTML = `<div class="review-author">
        <span class="review-initials" aria-hidden="true">${escapeHtml(initials(author))}</span>
        <strong>${escapeHtml(author)}</strong>
      </div>
      <div class="review-stars" role="img" aria-label="5 de 5 estrelas">★★★★★</div>
      <blockquote>${escapeHtml(text)}</blockquote>`;
    track.append(card);
  }

  track.hidden = false;
  const cards = [...track.children];
  const offset = (card) => card.offsetLeft - cards[0].offsetLeft;
  function updatePosition() {
    controls.hidden = track.scrollWidth <= track.clientWidth + 1;
    const visible = cards.filter((card) => offset(card) + card.offsetWidth / 2 >= track.scrollLeft &&
      offset(card) + card.offsetWidth / 2 < track.scrollLeft + track.clientWidth);
    if (!visible.length) return;
    const first = cards.indexOf(visible[0]) + 1;
    const last = cards.indexOf(visible.at(-1)) + 1;
    const label = `${first === last ? first : first + '–' + last} de ${cards.length}`;
    if ($('#reviewPosition').textContent !== label) $('#reviewPosition').textContent = label;
  }

  function move(direction) {
    const width = offset(cards[1]);
    const max = track.scrollWidth - track.clientWidth;
    const current = Math.round(track.scrollLeft / width);
    const left = direction < 0 && track.scrollLeft <= 1 ? max
      : direction > 0 && track.scrollLeft >= max - 1 ? 0
      : (current + direction) * width;
    track.scrollTo({ left, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  $('#reviewPrev').onclick = () => move(-1);
  $('#reviewNext').onclick = () => move(1);
  track.onkeydown = (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || controls.hidden) return;
    event.preventDefault();
    move(event.key === 'ArrowRight' ? 1 : -1);
  };
  track.addEventListener('scroll', updatePosition, { passive: true });
  new ResizeObserver(updatePosition).observe(track);
  updatePosition();
})();
