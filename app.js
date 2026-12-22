const $ = (selector, root = document) => root.querySelector(selector),
  $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
let hours = { rules: {}, revision: null };
let visitScheduling = false;
const studioClockFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

// Estado da interface
const state = {
  route: 'home',
  user: null,
  authRole: 'client',
  booking: emptyBooking(),
  agendaDate: calendarDate(studioClock().date),
  adminProfessional: 'all',
  adminStatus: 'all',
  agendaView: 'day',
  filter: '',
};

function emptyBooking() {
  return {
    step: 1,
    team: {},
    services: [],
    date: null,
    calendarMonth: null,
    time: null,
    notes: '',
  };
}

// Contato do salão

const studioAddress = 'Av. Nagib Farah Maluf, 675 - Itaquera, São Paulo - SP, 08253-005';
const studioContact = {
  address: studioAddress,
  phone: '(11) 2521-5893',
  contactUrl: 'https://wa.me/5511947509744',
  instagram: 'https://www.instagram.com/vans_studiohair/',
  googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(studioAddress),
  googleReviewsUrl: 'https://www.google.com/search?q=vans+studio+hair#lrd=0x94ce6428e6097b55:0x557edf7dffe4f076,1,,,,',
  mapEmbedUrl: 'https://maps.google.com/maps?q=' + encodeURIComponent(studioAddress) + '&output=embed',
};

let services = [], professionals = [], albums = [], appointments = [];
let catalogLoaded = false;
let initializing = true;
const busySlots = new Map();
let catalogRequest = 0;
let appointmentsRequest = 0;

async function refreshStudioData({ includeAppointments = false } = {}) {
  const user = state.user;
  const catalogueVersion = ++catalogRequest;
  const bookingsVersion = includeAppointments ? ++appointmentsRequest : null;
  const [catalogue, bookings] = await Promise.all([
    studioDatabase.publicData(),
    includeAppointments && user ? studioDatabase.appointments() : Promise.resolve(null),
  ]);
  if (user !== state.user) return;
  if (catalogueVersion === catalogRequest) {
    ({ services, professionals, albums, visitScheduling } = catalogue);
    if (hours.revision === null || (catalogue.hours.revision !== null && catalogue.hours.revision >= hours.revision))
      hours = catalogue.hours;
    catalogLoaded = true;
  }
  if (bookings && bookingsVersion === appointmentsRequest) appointments = bookings;
}

function databaseMessage(error) {
  if (error.code === '23P01') return 'Esse horário acabou de ser ocupado. Escolha outro.';
  if (error.code === '42501') return 'Sua conta não tem permissão para esta ação.';
  if (error.code === '23505') return 'Já existe um registro com esses dados.';
  if (error.code === 'PGRST202') return 'Esta ação precisa da migração de integração no Supabase.';
  if (error.code === 'invalid_credentials') return 'Confira o e-mail e a senha.';
  if (error.code === 'email_not_confirmed') return 'Confirme seu e-mail pelo link enviado antes de entrar.';
  if (error instanceof TypeError || error.name === 'AuthRetryableFetchError')
    return 'Não foi possível conectar ao Supabase. Confira sua internet e tente novamente.';
  return error.message || 'Não foi possível completar a ação.';
}

async function withDatabaseWrite(operation, { refresh = true } = {}) {
  const user = state.user;
  try {
    if (!user) return false;
    if (refresh) await refreshStudioData({ includeAppointments: true });
    if (state.user !== user) return false;
    return await operation();
  } catch (error) {
    toast(databaseMessage(error));
    return false;
  }
}

function sameRecord(previous, current) {
  return Boolean(previous && current) && JSON.stringify(previous) === JSON.stringify(current);
}

async function refreshAfterSave() {
  try {
    await refreshStudioData({ includeAppointments: true });
    renderPublic();
    return true;
  } catch {
    toast('A alteração foi salva. Atualize a página para ver os dados novos.');
    return false;
  }
}

// Formatação e avisos
function money(value) {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function isoDate(date) {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function calendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00`);
  return isoDate(date) === value ? date : null;
}

function studioClock() {
  const parts = Object.fromEntries(studioClockFormatter.formatToParts(new Date())
    .map(({ type, value }) => [type, value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minute: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

function searchText(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

function normalizedEmail(value) {
  return String(value ?? '').trim().toLowerCase();
}

function qualified(person, serviceId) {
  return !visitScheduling || person.serviceIds?.includes(serviceId);
}

function bookingServices(booking) {
  const catalogue = new Map(activeServices().map((item) => [item.id, item]));
  return booking.services.map((id) => catalogue.get(id)).filter(Boolean);
}

function bookingGroups(booking) {
  const groups = [];
  for (const service of bookingServices(booking)) {
    const professional = professionals.find((p) => p.id === booking.team[service.id] && p.active);
    if (!professional || !qualified(professional, service.id)) return [];
    let group = groups.at(-1);
    if (group?.professional !== professional.id) {
      group = { professional: professional.id, name: professional.name, services: [], duration: 0, cents: 0 };
      groups.push(group);
    }
    group.services.push(service);
    group.duration += service.duration;
    group.cents += Math.round(service.price * 100);
  }
  return groups;
}

function visitTimeline(groups, start) {
  return groups.map((group) => {
    const part = { ...group, from: start, to: start + group.duration };
    start = Math.ceil(part.to / StudioSchedule.step) * StudioSchedule.step;
    return part;
  });
}

function availableVisitTimes(booking, groups) {
  if (!booking.date || !groups.length) return [];
  const duration = visitTimeline(groups, 0).at(-1).to;
  const own = appointments.filter((item) => item.clientId === state.user?.id && item.date === booking.date);
  return availableStartTimes({ date: booking.date, professional: groups[0].professional, duration }, null, [])
    .filter((time) => {
      const start = minutesOf(time);
      if (clientHasConflict(state.user?.id, booking.date, start, start + duration, own)) return false;
      return visitTimeline(groups, start).every((part) => {
        const busy = busySlots.get(part.professional + '/' + booking.date);
        return Array.isArray(busy) && !busy.some((item) => overlapsAppointment(item, part.from, part.to));
      });
    });
}

function serviceHasProfessional(service) {
  return professionals.some((person) => person.active && qualified(person, service.id));
}

function shortestService(person, catalogue) {
  if (!person?.active) return null;
  return catalogue.reduce((best, service) =>
    qualified(person, service.id) && (!best || service.duration < best.duration) ? service : best, null);
}

function bookableTeam(people) {
  const catalogue = activeServices();
  return people.map((person) => ({ person, service: shortestService(person, catalogue) }))
    .filter(({ service }) => service);
}

function visitSlotStates(booking, groups) {
  return [...new Set(groups.map((group) => group.professional))]
    .map((id) => busySlots.get(id + '/' + booking.date));
}

async function loadBusySlots(booking, { force = false, background = false } = {}) {
  const { date } = booking;
  if (!date || state.user?.role !== 'client') return;
  const user = state.user;
  const ids = [...new Set(bookingGroups(booking).map((group) => group.professional))];
  const requests = ids.filter((id) => force || !busySlots.has(id + '/' + date));
  if (!requests.length) return;
  await Promise.all(requests.map(async (id) => {
    const key = id + '/' + date;
    // Na atualização automática, mantenha a grade visível enquanto a consulta roda.
    const pending = background ? busySlots.get(key) : {};
    if (!background) busySlots.set(key, pending);
    let slots;
    try {
      slots = await studioDatabase.busy(id, date);
    } catch {
      if (background) return;
      slots = 'error';
    }
    if (busySlots.get(key) === pending) busySlots.set(key, slots);
  }));
  if (state.user !== user || state.booking !== booking || booking.step !== 3 || booking.date !== date) return;
  if (background) {
    const shown = $$('[data-time]', $('#bookingStage')).map((item) => item.dataset.time);
    const times = availableVisitTimes(booking, bookingGroups(booking));
    if (isClientBookingDate(date) && sameRecord(times, shown)) return;
  }
  const chosen = booking.time;
  renderBooking();
  if (chosen && !booking.time && !visitSlotStates(booking, bookingGroups(booking)).includes('error'))
    toast('O horário escolhido ficou indisponível. Escolha outro início.');
}

function clientBookingRange() {
  const today = calendarDate(studioClock().date);
  const lastDay = new Date(today);
  lastDay.setDate(lastDay.getDate() + 30);
  return { today, min: isoDate(today), max: isoDate(lastDay) };
}

function isClientBookingDate(date) {
  const range = clientBookingRange();
  return (
    Boolean(calendarDate(date)) &&
    date >= range.min &&
    date <= range.max &&
    !isStudioClosed(date)
  );
}

function clientCalendarMonth(booking, range) {
  const minMonth = range.min.slice(0, 7);
  const maxMonth = range.max.slice(0, 7);
  const selected = booking.calendarMonth || booking.date?.slice(0, 7) || minMonth;
  return selected < minMonth ? minMonth : selected > maxMonth ? maxMonth : selected;
}

function nextCalendarMonth(month, direction) {
  const first = calendarDate(`${month}-01`);
  first.setMonth(first.getMonth() + direction);
  return isoDate(first).slice(0, 7);
}

function renderClientCalendar(booking, range) {
  const month = clientCalendarMonth(booking, range);
  const first = calendarDate(`${month}-01`);
  const end = calendarDate(`${nextCalendarMonth(month, 1)}-01`);
  end.setDate(0);
  const weekdays = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  const blanks = (first.getDay() + 6) % 7;
  const cells = Array.from({ length: end.getDate() }, (_, index) => {
    const day = index + 1;
    const date = `${month}-${String(day).padStart(2, '0')}`;
    const enabled = date >= range.min && date <= range.max && !isStudioClosed(date);
    const selected = date === booking.date;
    const label = calendarDate(date).toLocaleDateString('pt-BR', { dateStyle: 'full' }) +
      ', ' + dayDescription(date, hours.rules);
    return `<button type="button" class="date-pill${selected ? ' selected' : ''}" data-date="${date}"
      aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}" aria-pressed="${selected}"
      ${date === range.min ? 'aria-current="date"' : ''} ${enabled ? '' : 'disabled'}>${day}</button>`;
  }).join('');
  return `<div class="booking-calendar-head">
      <button type="button" data-calendar-month="-1" aria-label="Mês anterior" ${month === range.min.slice(0, 7) ? 'disabled' : ''}>‹</button>
      <strong id="bookingCalendarMonth" aria-live="polite">${first.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}</strong>
      <button type="button" data-calendar-month="1" aria-label="Próximo mês" ${month === range.max.slice(0, 7) ? 'disabled' : ''}>›</button>
    </div>
    <div class="date-picker" role="group" aria-labelledby="bookingCalendarMonth">
      ${weekdays.map((day) => `<span class="booking-weekday" aria-hidden="true">${day}</span>`).join('')}
      ${'<span aria-hidden="true"></span>'.repeat(blanks)}${cells}
    </div>`;
}

function minutesOf(time) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function formatTime(minutes) {
  return [Math.floor(minutes / 60), minutes % 60]
    .map((value) => String(value).padStart(2, '0'))
    .join(':');
}

function isStudioClosed(date) {
  return !StudioSchedule.forDate(date, hours.rules).length;
}

function overlapsAppointment(appointment, start, end) {
  const begins = minutesOf(appointment.time);
  return start < begins + appointment.duration && end > begins;
}

function appointmentHasStarted(appointment, clock = studioClock()) {
  return appointment.date < clock.date ||
    (appointment.date === clock.date && minutesOf(appointment.time) <= clock.minute);
}

function clientHasConflict(clientId, date, start, end, records, ignoredId, ignoredVisit) {
  return Boolean(clientId) && records.some((item) =>
    item.clientId === clientId && item.date === date && item.status !== 'cancelled' &&
    item.id !== ignoredId && (!ignoredVisit || item.visitId !== ignoredVisit) &&
    overlapsAppointment(item, start, end));
}

function bookingConflict(booking, ignoredId, records = appointments, clock = studioClock(), { existing = false } = {}) {
  if (
    !calendarDate(booking.date) ||
    !professionals.some((person) => person.id === booking.professional) ||
    !Number.isFinite(minutesOf(booking.time)) ||
    !Number.isInteger(booking.duration) || booking.duration <= 0
  )
    return 'Preencha profissional, serviço, data e horário.';
  const start = minutesOf(booking.time);
  const end = start + booking.duration;
  if (!existing && (start % StudioSchedule.step ||
    !StudioSchedule.fits(StudioSchedule.forDate(booking.date, hours.rules), start, booking.duration)))
    return 'O atendimento precisa caber em um período disponível. ' + dayDescription(booking.date, hours.rules);
  if (appointmentHasStarted(booking, clock))
    return 'Escolha um horário futuro.';
  if (clientHasConflict(booking.clientId, booking.date, start, end, records, ignoredId))
    return 'Esta cliente já tem outro atendimento nesse intervalo.';
  const conflict = records.some(
    (appointment) =>
      appointment.id !== ignoredId &&
      appointment.date === booking.date &&
      appointment.professional === booking.professional &&
      appointment.status !== 'cancelled' &&
      overlapsAppointment(appointment, start, end),
  );
  return conflict
    ? 'Já existe um atendimento nesse intervalo com essa pessoa.'
    : '';
}

function availableStartTimes(booking, ignoredId, records = appointments, clock = studioClock()) {
  const times = [];
  if (!calendarDate(booking.date) || !Number.isInteger(booking.duration) || booking.duration < 1) return times;
  for (const [start, end] of StudioSchedule.forDate(booking.date, hours.rules)) {
    const step = StudioSchedule.step;
    for (let minute = Math.ceil(start / step) * step; minute + booking.duration <= end; minute += step) {
      const time = formatTime(minute);
      if (!bookingConflict({ ...booking, time }, ignoredId, records, clock)) times.push(time);
    }
  }
  return times;
}

function escapeHtml(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character],
  );
}

let toastTimer;
function toast(message) {
  const toastElement = $('#toast');
  toastElement.textContent = message;
  toastElement.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastElement.classList.remove('show'), 3000);
}

function renderContact() {
  $('#contactAddress').textContent =
    studioContact.address || 'Endereço em breve';
  const actions = [
    studioContact.contactUrl &&
      `<a class="primary-btn" href="${studioContact.contactUrl}" target="_blank" rel="noopener noreferrer">Falar pelo WhatsApp</a>`,
    `<a class="outline-btn" href="tel:+55${studioContact.phone.replace(/\D/g, '')}">Ligar ${studioContact.phone}</a>`,
    studioContact.instagram &&
      `<a class="outline-btn" href="${studioContact.instagram}" target="_blank" rel="noopener noreferrer">Ver Instagram</a>`,
    studioContact.googleMapsUrl &&
      `<a class="outline-btn" href="${studioContact.googleMapsUrl}" target="_blank" rel="noopener noreferrer">Como chegar</a>`,
  ];
  $('#contactActions').innerHTML = actions.filter(Boolean).join('');
  $('#googleReviews').href = studioContact.googleReviewsUrl;
  if (studioContact.mapEmbedUrl) {
    $('#contactMap').innerHTML =
      `<iframe title="Localização do Van's Studio Hair" src="${studioContact.mapEmbedUrl}" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>`;
  }
}

// Navegação
const siteHeader = $('#siteHeader');
function updateHeader() {
  siteHeader.classList.toggle('over-hero', state.route === 'home' && window.scrollY < 8);
}
window.addEventListener('scroll', updateHeader, { passive: true });

function photoNavigation(root, count, onChange) {
  let index = 0;
  function move(step) {
    index = (index + step + count) % count;
    onChange(index);
  }

  $$('[data-step]', root).forEach((button) => {
    button.onclick = () => move(Number(button.dataset.step));
  });
  root.addEventListener('keydown', (event) => {
    if (!['ArrowRight', 'ArrowLeft'].includes(event.key)) return;
    event.preventDefault();
    move(event.key === 'ArrowRight' ? 1 : -1);
  });

  let start;
  root.addEventListener('touchstart', (event) => {
    start = event.touches.length === 1 ? event.touches[0] : null;
  }, { passive: true });
  root.addEventListener('touchend', (event) => {
    if (!start) return;
    const end = event.changedTouches[0];
    const dx = end.clientX - start.clientX;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(end.clientY - start.clientY) * 1.5) {
      move(dx < 0 ? 1 : -1);
    }
    start = null;
  });
}

const heroPhotos = $$('.hero-images img');
const photoCaptions = ['Cabelo castanho com mechas em tons de caramelo.', 'Cachos naturais com volume.', 'Loiro com ondas suaves.'];
photoNavigation($('.hero'), heroPhotos.length, (index) => {
  heroPhotos.forEach((image, i) => image.classList.toggle('current', i === index));
  $('#heroIndex').textContent = String(index + 1).padStart(2, '0');
  $('.hero-progress').style.setProperty('--progress', `${(index + 1) * 100 / heroPhotos.length}%`);
  $('#heroStatus').textContent = `${index + 1} de ${heroPhotos.length}. ${photoCaptions[index]}`;
});

function updateAccountButton() {
  if (demoMode) {
    for (const button of $$('[data-demo-role]'))
      button.setAttribute('aria-pressed', button.dataset.demoRole === state.user?.role);
  }
  $('#mainNav [data-logout]').hidden = !state.user;
  const label = $('#accountButtonLabel');
  if (!label) return;
  label.textContent = state.user
    ? state.user.role === 'admin'
      ? 'Painel administrativo'
      : 'Minha área'
    : 'Área do cliente';
}

function setMobileMenu(open) {
  $('#mainNav').classList.toggle('open', open);
  $('#menuToggle').setAttribute('aria-expanded', open);
  $('#menuToggle').setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
}

function navigate(route, { replace = false } = {}) {
  if (route !== 'contact' && !$$('.page').some((page) => page.dataset.page === route)) route = 'home';
  if (route === 'booking' && state.user?.role === 'admin') route = 'admin';
  const requiredRole = { admin: 'admin', booking: 'client' }[route];
  if (requiredRole && state.user?.role !== requiredRole) {
    if (location.hash === `#${route}`) navigate('home', { replace: true });
    openLogin(requiredRole);
    return;
  }
  closeLogin();
  closeEditor();
  state.route = route;
  const pageRoute = route === 'contact' ? 'home' : route;
  $$('.page').forEach((p) =>
    p.classList.toggle('active', p.dataset.page === pageRoute),
  );
  $$('#mainNav [data-route], #mainNav [data-contact]').forEach((link) => {
    const current = (link.dataset.route || 'contact') === route;
    link.classList.toggle('active', current);
    if (current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  const app = ['booking', 'admin'].includes(route);
  $('#siteFooter').style.display = app ? 'none' : '';
  setMobileMenu(false);
  updateAccountButton();
  window.scrollTo({ top: 0, behavior: 'instant' });
  updateHeader();
  if (route === 'booking') {
    renderBooking();
    renderClientAppointments();
  }
  if (route === 'admin') renderAdmin();
  if (app && state.user) refreshVisibleData();
  if (location.hash !== `#${route}`) {
    if (replace) history.replaceState(null, '', `#${route}`);
    else location.hash = route;
  }
  if (route === 'contact')
    requestAnimationFrame(() =>
      $('#contactSection').scrollIntoView(),
    );
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('#mainNav, #menuToggle')) setMobileMenu(false);
  if (e.target.closest('[data-contact]')) {
    navigate('contact');
  }
  const r = e.target.closest('[data-route]');
  if (r) {
    e.preventDefault();
    navigate(r.dataset.route);
  }
  if (e.target.closest('[data-open-login]')) {
    state.user
      ? navigate(state.user.role === 'admin' ? 'admin' : 'booking')
      : openLogin();
  }
  if (e.target.closest('[data-start-booking]')) {
    if (state.user?.role === 'client') selectClientTab('booking');
    state.user ? navigate('booking') : openLogin();
  }
  if (e.target.matches('[data-close-modal]') || e.target === $('#loginModal'))
    closeLogin();
  if (e.target.matches('[data-close-editor]') || e.target === $('#editorModal'))
    closeEditor();
});

$('#menuToggle').onclick = () => setMobileMenu(!$('#mainNav').classList.contains('open'));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && $('#mainNav').classList.contains('open')) {
    setMobileMenu(false);
    $('#menuToggle').focus();
  }
});

// Catálogo público e galeria
function servicePhoto(service) {
  const match = (text) => {
    const value = searchText(text);
    if (/corte|franja|aparar/.test(value)) return 'corte';
    if (/penteado|coque|noiva|tranca/.test(value)) return 'penteado';
    if (/hidrat|nutri|reconstr|tratamento|terapia/.test(value)) return 'tratamento';
    if (/moren[ao]|iluminad/.test(value)) return 'avela';
    if (/mecha|loiro|cor|colora|luzes|balayage/.test(value)) return 'mechas';
    if (/cacho|crespo|cachead/.test(value)) return 'curto-cacheado';
  };
  return match(service.name) || match(service.category) || 'camadas';
}

function serviceCard(s) {
  return /* HTML */ `<article class="service-card">
    <img src="assets/images/${servicePhoto(s)}.jpg" alt="" loading="lazy">
    <h3>${escapeHtml(s.name)}</h3>
    ${s.desc ? `<p>${escapeHtml(s.desc)}</p>` : ''}
    <div class="service-meta">
      <b>A partir de ${money(s.price)}</b>
      ${serviceHasProfessional(s) ? `<button type="button" data-service-book="${escapeHtml(s.id)}" aria-label="Agendar ${escapeHtml(s.name)}">
        Agendar <svg class="nav-icon" aria-hidden="true"><use href="#arrow-out"/></svg>
      </button>` : '<small>Sem profissional disponível</small>'}
    </div>
  </article>`;
}

function unavailableCatalog() {
  if (!catalogLoaded && initializing) return '<p class="catalogue-empty">Carregando serviços…</p>';
  return `<div class="catalogue-empty">
    <p>${catalogLoaded ? 'Consulte os serviços disponíveis com a equipe.' : 'Não foi possível carregar o catálogo. Consulte os serviços e horários pelo WhatsApp.'}</p>
    <a class="outline-btn" href="${studioContact.contactUrl}" target="_blank" rel="noopener noreferrer">Falar com o studio</a>
  </div>`;
}

function activeServices() {
  return services.filter((service) => service.active !== false);
}

function renderPublic() {
  renderOpeningHours();
  $('#featuredServices').innerHTML = activeServices().slice(0, 6).map(serviceCard).join('') || unavailableCatalog();
  const cats = ['', ...new Set(activeServices().map((s) => s.category))];
  if (!cats.includes(state.filter)) state.filter = '';
  $('#serviceFilters').innerHTML = cats
    .map(
      (c) =>
        /* HTML */ `<button
          class="${state.filter === c ? 'active' : ''}"
          data-filter="${escapeHtml(c)}"
          aria-pressed="${state.filter === c}"
        >
          ${escapeHtml(c || 'Todos')}
        </button>`,
    )
    .join('');
  renderServiceList();
  renderGallery();
}

const inspirations = [
  ['avela', 'Morena iluminada'],
  ['curto-cacheado', 'Cachos curtos'],
  ['acobreado', 'Ruivo acobreado'],
  ['bob', 'Bob com ondas'],
  ['coque', 'Coque com pérolas'],
  ['camadas', 'Corte em camadas'],
];

function renderGallery() {
  const visible = albums.filter((album) => albumPhotos(album).length);
  const gallery = $('#publicAlbums');
  const hasAlbums = visible.length > 0;
  gallery.classList.toggle('inspirations', !hasAlbums);
  $('#galleryTitle').textContent = hasAlbums ? 'Galeria de resultados' : 'Galeria de inspirações';
  $('#galleryIntro').textContent = hasAlbums
    ? 'Conheça os trabalhos do studio por serviço.'
    : 'Imagens ilustrativas para ajudar você a escolher o próximo visual.';
  if (!hasAlbums) {
    gallery.innerHTML = inspirations.map(([image, title], index) =>
      `<button type="button" class="inspiration" data-inspiration="${index}" aria-label="Ampliar foto de ${title}">
        <img src="assets/images/${image}.jpg" alt="" loading="lazy" width="450" height="564">
        <span>${title}<svg class="nav-icon" aria-hidden="true"><use href="#enlarge"/></svg></span>
      </button>`
    ).join('');
    return;
  }
  gallery.innerHTML = visible
    .map(
      (a) =>
        /* HTML */ `<button
          type="button"
          class="album-card"
          data-open-album="${a.id}"
        >
          <div class="album-cover">
            ${albumCoverImage(a)}
            <span>Ver álbum</span>
          </div>
          <div class="album-info">
            <h3>${escapeHtml(a.name)}</h3>
            <span>${albumPhotos(a).length} ${albumPhotos(a).length === 1 ? "foto" : "fotos"}</span>
          </div>
        </button>`,
    )
    .join('');
}

function openInspiration(first) {
  openEditor(`<div class="photo-preview">
    <h3 aria-live="polite"></h3>
    <img alt="">
    <div class="preview-footer">
      <a target="_blank" rel="noopener noreferrer">Consultar pelo WhatsApp</a>
      ${$('.hero-controls .photo-controls').outerHTML}
    </div>
  </div>`);
  const preview = $('.photo-preview');
  const show = (offset) => {
    const [image, name] = inspirations[(first + offset) % inspirations.length];
    $('h3', preview).textContent = name;
    $('img', preview).src = `assets/images/${image}.jpg`;
    $('a', preview).href = studioContact.contactUrl + '?text=' + encodeURIComponent(
      `Olá! Vi a inspiração “${name}” no site do Van's Studio Hair e gostaria de saber mais.`
    );
  };
  show(0);
  photoNavigation(preview, inspirations.length, show);
  $('button', preview).focus({ preventScroll: true });
}

$('#publicAlbums').onclick = (event) => {
  const inspiration = event.target.closest('[data-inspiration]');
  if (inspiration) return openInspiration(Number(inspiration.dataset.inspiration));
  const albumButton = event.target.closest('[data-open-album]');
  if (!albumButton) return;
  const album = albums.find(
    (item) => item.id === albumButton.dataset.openAlbum,
  );
  if (!album) return;
  const photos = albumPhotos(album);
  const images = photos.map(imageUrl).filter(Boolean).map((url, index) =>
    `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(url)}" alt="Foto ${index + 1} de ${escapeHtml(album.name)}" loading="lazy"></a>`,
  ).join('');
  openEditor(`<h3>${escapeHtml(album.name)}</h3><div class="album-photo-grid">${images}</div>
    ${images ? '' : '<p>As fotos estão indisponíveis neste navegador.</p>'}
    <div class="editor-actions"><button type="button" class="secondary-btn" data-close-editor>Fechar</button></div>`);
};

function renderServiceList() {
  const q = searchText($('#serviceSearch').value);
  const list = activeServices().filter(
    (s) =>
      (!state.filter || s.category === state.filter) &&
      searchText(`${s.name} ${s.category} ${s.desc || ''}`).includes(q),
  );
  $('#serviceCount').textContent = !catalogLoaded ? '' : list.length === 1 ? '1 serviço encontrado' : `${list.length} serviços encontrados`;
  $('#allServices').innerHTML = list.map(serviceCard).join('') || (activeServices().length
    ? '<p class="catalogue-empty">Nenhum serviço encontrado. Tente outro termo ou categoria.</p>'
    : unavailableCatalog());
}

$('#serviceSearch').oninput = renderServiceList;

$('#serviceFilters').onclick = (e) => {
  const button = e.target.closest('[data-filter]');
  if (!button) return;
  state.filter = button.dataset.filter;
  $$('#serviceFilters button').forEach((item) => {
    item.classList.toggle('active', item === button);
    item.setAttribute('aria-pressed', item === button);
  });
  renderServiceList();
};

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-service-book]');
  if (b) {
    if (state.user?.role === 'admin') return navigate('admin');
    if (!state.user) return openLogin('client', b.dataset.serviceBook);
    state.booking = emptyBooking();
    state.booking.services = [b.dataset.serviceBook];
    selectClientTab('booking');
    navigate('booking');
  }
});

// Diálogos
const modalTriggers = new WeakMap();

function showDialog(modal) {
  if (!modal.classList.contains('open')) modalTriggers.set(modal, document.activeElement);
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  $$('#siteHeader, #app, #siteFooter, #demoBar').forEach((element) => { element.inert = true; });
  document.body.classList.add('dialog-open');
  $('[role="dialog"]', modal).focus();
}

function dismissDialog(modal) {
  if (!modal.classList.contains('open')) return;
  if (modal === $('#loginModal')) $$('.auth-form', modal).forEach((form) => form.reset());
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  $$('#siteHeader, #app, #siteFooter, #demoBar').forEach((element) => { element.inert = false; });
  document.body.classList.remove('dialog-open');
  modalTriggers.get(modal)?.focus({ preventScroll: true });
  modalTriggers.delete(modal);
}

$$('.modal-backdrop').forEach((modal) => modal.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    dismissDialog(modal);
  }
  if (event.key !== 'Tab') return;
  const items = $$('button, input, select, textarea, a[href]', modal)
    .filter((item) => !item.matches(':disabled') && item.getClientRects().length);
  if (!items.length) return;
  const first = items[0], last = items.at(-1);
  if (event.shiftKey && (document.activeElement === first || !items.includes(document.activeElement))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}));

// Acesso pelo Supabase

function setAuthRole(role) {
  state.authRole = role;
  const admin = role === 'admin';
  const form = $('[data-auth-form="login"]');
  $('#bookingContact').hidden = admin;
  $('h3', form).textContent = admin ? 'Acesso da administradora' : 'Que bom ter você aqui';
  $('#loginSubmit').textContent = admin ? 'Abrir painel administrativo' : 'Entrar';
  $('[data-auth-admin]', form).textContent = admin ? 'Voltar para acesso do cliente' : 'Entrar como administradora';
  $('[data-auth-tab="register"]').hidden = admin;
}

function openLogin(role = 'client', serviceId = '') {
  if (demoMode) return studioDatabase.enter?.(role, serviceId);
  $('#loginModal').dataset.service = serviceId;
  const service = activeServices().find((item) => item.id === serviceId);
  const message = service
    ? `Olá! Gostaria de agendar o serviço ${service.name}. Quais horários estão disponíveis?`
    : "Olá! Gostaria de agendar um horário no Van's Studio Hair.";
  $('#bookingContact').href = studioContact.contactUrl + '?text=' + encodeURIComponent(message);
  closeEditor();
  setMobileMenu(false);
  setAuthRole(role);
  $('[data-auth-tab="login"]').click();
  showDialog($('#loginModal'));
  $('[data-auth-form="login"] input').focus();
}

function closeLogin() {
  dismissDialog($('#loginModal'));
}

$$('[data-auth-tab]').forEach(
  (b) =>
    (b.onclick = () => {
      $$('[data-auth-tab]').forEach((x) => {
        x.classList.toggle('active', x === b);
        x.setAttribute('aria-pressed', x === b);
      });
      $$('[data-auth-form]').forEach((f) =>
        f.classList.toggle('active', f.dataset.authForm === b.dataset.authTab),
      );
    }),
);

$('#loginModal [data-auth-admin]').onclick = () => {
  $$('input[type="password"]', $('#loginModal')).forEach((input) => { input.value = ''; });
  setAuthRole(state.authRole === 'admin' ? 'client' : 'admin');
  $('[data-auth-form="login"] input').focus();
};

$$('.auth-form').forEach((form) => {
  form.onsubmit = async (event) => {
    event.preventDefault();
    const button = $('button[type="submit"]', form);
    if (button.disabled) return;
    const fields = new FormData(form);
    const email = normalizedEmail(fields.get('email'));
    const password = fields.get('password');
    const register = form.dataset.authForm === 'register';
    const name = String(fields.get('name') || '').trim();
    const requestedRole = register ? 'client' : state.authRole;
    const selectedService = $('#loginModal').dataset.service;
    if (register && !name) return toast('Informe seu nome.');
    button.disabled = true;
    let signedIn = false;
    try {
      const auth = studioDatabase.client().auth;
      const result = register
        ? await studioDatabase.read(auth.signUp({ email, password, options: { data: { name, phone: String(fields.get('phone') || '').trim() } } }))
        : await studioDatabase.read(auth.signInWithPassword({ email, password }));
      if (!result.session) {
        if (!register) return toast('Não foi possível iniciar a sessão. Tente entrar novamente.');
        form.reset();
        $('[data-auth-tab="login"]').click();
        $('[data-auth-form="login"] input[name="email"]').value = email;
        return toast('Confira seu e-mail e abra o link de confirmação para ativar sua conta.');
      }
      signedIn = true;
      if (!(await activateSession(result.session.user, requestedRole))) return;
      if (state.user.role === 'client' && activeServices().some((s) => s.id === selectedService)) {
        state.booking.services = [selectedService];
      }
      $$('.auth-form').forEach((item) => item.reset());
      navigate(state.user.role === 'admin' ? 'admin' : 'booking');
      toast(register ? 'Conta criada. Você já pode agendar.' : 'Você entrou na sua conta.');
    } catch (error) {
      if (signedIn) {
        await studioDatabase.client().auth.signOut({ scope: 'local' }).catch(() => {});
        clearAccount();
      }
      toast(databaseMessage(error));
    } finally {
      button.disabled = false;
    }
  };
});

function fillClientProfile(profile) {
  state.user.name = profile.name;
  $('.profile-card h3').textContent = profile.name;
  $('.profile-card .large-avatar').textContent = initials(profile.name);
  $('.avatar-btn').textContent = initials(profile.name);
  const fields = $('#profileForm').elements;
  for (const field of ['name', 'phone', 'birthday', 'email']) fields[field].value = profile[field] || '';
  fields.birthday.max = studioClock().date;
}

async function activateSession(user, requestedRole) {
  const admin = await studioDatabase.rpc('eh_administrador');
  if (requestedRole === 'admin' && !admin) {
    await studioDatabase.read(studioDatabase.client().auth.signOut({ scope: 'local' }));
    clearAccount();
    $('[data-auth-form="login"] input[name="password"]').value = '';
    $('[data-auth-form="login"] input[name="email"]').focus();
    toast('Essa conta ainda não tem acesso de administradora.');
    return false;
  }
  const profile = admin ? null : await studioDatabase.profile(user);
  if (profile && !profile.exists) await studioDatabase.saveProfile(user.id, profile, { create: true });
  state.booking = emptyBooking();
  appointments = [];
  busySlots.clear();
  const account = { id: user.id, role: admin ? 'admin' : 'client', email: normalizedEmail(user.email),
    name: profile?.name || 'Administradora' };
  state.user = account;
  await refreshStudioData({ includeAppointments: true });
  if (state.user !== account) return false;
  renderPublic();
  if (profile) {
    fillClientProfile(profile);
    selectClientTab('booking');
  }
  return true;
}

function clearAccount() {
  state.user = null;
  state.booking = emptyBooking();
  state.adminProfessional = 'all';
  state.adminStatus = 'all';
  state.agendaView = 'day';
  state.agendaDate = calendarDate(studioClock().date);
  appointments = [];
  services = services.filter((service) => service.active);
  professionals = professionals.filter((person) => person.active);
  busySlots.clear();
  $('#dashboardFilters').reset();
  delete $('#dashboardFilters').dataset.initialized;
  $('#dashboardAllHistory').setAttribute('aria-pressed', 'false');
  $$('#dashboardAppointments, #dashboardCards, #agendaSummary, #agendaBoard, #agendaAvailability, #clientAppointments')
    .forEach((section) => section.replaceChildren());
  $('#profileForm').reset();
  $('.profile-card h3').textContent = '';
  $('.profile-card .large-avatar').textContent = '';
  $('.avatar-btn').textContent = '';
  $('#bookingSummary').replaceChildren();
  $('#bookingStage').replaceChildren();
  $('#editorContent').replaceChildren();
}

$$('[data-logout]').forEach((button) => {
  button.onclick = async () => {
    try {
      await studioDatabase.read(studioDatabase.client().auth.signOut({ scope: 'local' }));
      clearAccount();
      renderPublic();
      renderClientAppointments();
      navigate('home');
      toast('Você saiu da conta.');
    } catch (error) {
      toast(databaseMessage(error));
    }
  };
});

// Área do cliente
const clientTitles = {
  booking: 'Novo agendamento',
  appointments: 'Meus horários',
  profile: 'Meu perfil',
};

function selectClientTab(tab) {
  $$('.client-sidebar [data-client-tab]').forEach((button) => {
    const active = button.dataset.clientTab === tab;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active);
  });
  $$('[data-client-panel]').forEach((panel) => panel.classList.toggle('active', panel.dataset.clientPanel === tab));
  $('#clientTitle').textContent = clientTitles[tab];
  if (tab === 'booking') renderBooking();
  if (tab === 'appointments') renderClientAppointments();
  if (tab === 'appointments' && state.route === 'booking') refreshVisibleData();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

$$('[data-client-tab]').forEach((button) => {
  button.onclick = () => selectClientTab(button.dataset.clientTab);
});

// Agendamento em quatro etapas
function renderBooking() {
  const s = state.booking;
  const catalogue = activeServices();
  const selected = bookingServices(s).filter(serviceHasProfessional).map(({ id }) => id);
  if (selected.length !== s.services.length) {
    s.services = selected;
    s.step = 1;
    s.time = null;
    toast('Um serviço ficou indisponível. Revise a seleção antes de continuar.');
  }
  for (const [id, personId] of Object.entries(s.team)) {
    if (selected.includes(id) && professionals.some((p) => p.active && p.id === personId && qualified(p, id))) continue;
    delete s.team[id];
    s.time = null;
    if (s.step >= 2) toast('A equipe mudou. Confira quem vai atender você.');
  }
  const groups = bookingGroups(s);
  if (s.step > 1 && !s.services.length) s.step = 1;
  if (s.step > 2 && !groups.length) s.step = 2;
  if (s.date && !isClientBookingDate(s.date)) {
    s.date = null;
    s.time = null;
    if (s.step === 4) s.step = 3;
  }
  $$('.booking-steps > span').forEach((step, index) => {
    step.classList.toggle('active', index + 1 <= s.step);
    if (index + 1 === s.step) step.setAttribute('aria-current', 'step');
    else step.removeAttribute('aria-current');
  });
  let html = '';
  if (s.step === 1)
    html = /* HTML */ `<div class="stage-title">
        <h3>Selecione um ou mais serviços</h3>
        <p>Escolha os serviços na ordem em que quer fazê-los.</p>
      </div>
      <div class="choice-grid">
        ${catalogue
          .map(
            (v) =>
              /* HTML */ `<label
                class="choice-card service-choice ${s.services.includes(v.id)
                  ? 'selected'
                  : ''}"
                ><input
                  type="checkbox"
                  data-book-service="${v.id}"
                  ${s.services.includes(v.id) ? 'checked' : ''}
                  ${serviceHasProfessional(v) ? '' : 'disabled'}
                /><span class="service-icon">${escapeHtml(v.icon)}</span
                ><span
                  ><h4>${escapeHtml(v.name)}</h4>
                  <p>${money(v.price)} · ${v.duration} min</p>
                  ${serviceHasProfessional(v) ? '' : '<small>Sem profissional disponível</small>'}</span
                ></label
              >`,
          )
          .join('') ||
        '<p>Nenhum serviço disponível para agendar no momento.</p>'}
      </div>
      <div class="stage-actions">
        <button class="secondary-btn" data-back>Voltar</button
        ><button class="primary-btn" data-next>Escolher profissionais</button>
      </div>`;
  if (s.step === 2) {
    const choices = visitScheduling ? bookingServices(s) : [{ id: '', name: 'Todos os serviços' }];
    html = `<div class="stage-title">
        <h3>Quem vai atender você?</h3>
        <p>${visitScheduling ? 'Escolha um profissional para cada serviço.' : 'Escolha uma pessoa para esta reserva.'}</p>
      </div>
      ${choices.map((service, index) => {
        const selected = s.team[service.id || s.services[0]];
        const eligible = professionals.filter((person) => person.active && (!service.id || qualified(person, service.id)));
        return `<fieldset class="service-team"><legend>${index + 1}. ${escapeHtml(service.name)}</legend>
          <div class="choice-grid">${eligible.map((person) => `<button type="button"
            class="choice-card ${selected === person.id ? 'selected' : ''}"
            data-pro="${person.id}" data-for-service="${service.id}" aria-pressed="${selected === person.id}">
            <h4>${escapeHtml(person.name)}</h4>
            ${person.role ? `<p>${escapeHtml(person.role)}</p>` : ''}
          </button>`).join('') || '<p>Nenhum profissional disponível para este serviço.</p>'}</div>
        </fieldset>`;
      }).join('')}
      <div class="stage-actions">
        <button class="secondary-btn" data-back>Voltar</button>
        <button class="primary-btn" data-next ${groups.length ? '' : 'disabled'}>Escolher data e horário</button>
      </div>`;
  }
  if (s.step === 3) {
    const range = clientBookingRange();
    const slots = visitSlotStates(s, groups);
    if (s.date && slots.some((result) => result === undefined)) loadBusySlots(s);
    const times = availableVisitTimes(s, groups);
    if ((slots.includes('error') || slots.every(Array.isArray)) && !times.includes(s.time)) s.time = null;
    html = /* HTML */ `<div class="stage-title">
        <h3>Quando você prefere?</h3>
        <p>Agende até 30 dias à frente. Feriados só abrem em datas liberadas pelo studio. Horário de São Paulo.</p>
      </div>
      <div class="booking-calendar" id="clientCalendar">${renderClientCalendar(s, range)}</div>
      <h4>Horários disponíveis${s.date ? ` · ${calendarDate(s.date).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })}` : ''}</h4>
      ${groups.length > 1 ? '<p class="visit-guidance">Escolha o início da visita. Só aparecem horários em que toda a equipe escolhida pode atender na sequência.</p>' : ''}
      ${times.length ? `<div class="time-grid">
        ${times
          .map(
            (t) =>
              /* HTML */ `<button
                class="${s.time === t ? 'selected' : ''}"
                data-time="${t}"
                aria-pressed="${s.time === t}"
              >
                ${t}
              </button>`,
          )
          .join('')}
      </div>` : `<p class="booking-availability-empty" role="status">${!s.date ? 'Escolha uma data para ver os horários.'
        : slots.includes('error') ? 'Não foi possível consultar a agenda. <button type="button" class="secondary-btn" data-retry-slots>Tentar novamente</button>'
        : slots.every(Array.isArray) ? 'A sequência não cabe nessa data. Escolha outro dia ou troque algum profissional.'
        : 'Consultando horários…'}</p>`}
      <div class="stage-actions">
        <button class="secondary-btn" data-back>Voltar</button
        ><button class="primary-btn" data-next ${times.includes(s.time) ? '' : 'disabled'}>Revisar agendamento</button>
      </div>`;
  }
  if (s.step === 4)
    html = /* HTML */ `<div class="stage-title">
        <h3>Está tudo certo?</h3>
        <p>
          ${groups.length > 1 ? 'Confira a sequência. O salão confirma cada etapa separadamente.' : 'Revise os dados. O horário ficará pendente até a confirmação do salão.'}
        </p>
      </div>
      <label style="display:grid;gap:8px;margin-top:25px;font-weight:600"
        >Observações para a equipe<textarea
          class="notes"
          id="bookingNotes"
          maxlength="1000"
          placeholder="Ex.: prefiro tons quentes, tenho química anterior..."
        >
${escapeHtml(s.notes)}</textarea
        >
      </label>
      <div class="stage-actions">
        <button class="secondary-btn" data-back>Voltar</button
        ><button class="primary-btn" data-confirm-booking>
          Solicitar agendamento
        </button>
      </div>`;
  $('#bookingStage').innerHTML = html;
  renderSummary();
}

function renderSummary() {
  const booking = state.booking;
  const chosen = bookingServices(booking);
  const groups = bookingGroups(booking);
  const start = minutesOf(booking.time);
  const timeline = groups.length && Number.isFinite(start) ? visitTimeline(groups, start) : [];
  $('#bookingSummary').innerHTML = `<h3>Resumo</h3>
    ${chosen.length ? '' : '<p class="summary-empty">Suas escolhas aparecerão aqui.</p>'}
    ${chosen.map((service) => {
      const person = professionals.find((item) => item.id === booking.team[service.id]);
      return `<div class="summary-row"><span>${escapeHtml(service.name)}
        ${person ? `<small class="visit-person">${escapeHtml(person.name)}</small>` : ''}
        </span><b>${money(service.price)}</b></div>`;
    }).join('')}
    ${booking.date ? `<div class="summary-row"><span>Data</span>
      <b>${calendarDate(booking.date).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}</b></div>` : ''}
    ${timeline.map((part) => `<div class="summary-row"><span>${escapeHtml(part.name)}</span>
      <b>${formatTime(part.from)}–${formatTime(part.to)}</b></div>`).join('')}
    ${chosen.length ? `<div class="summary-row"><span>Duração da visita</span>
      <b>${timeline.length ? timeline.at(-1).to - start : groups.length ? visitTimeline(groups, 0).at(-1).to : chosen.reduce((total, item) => total + item.duration, 0)} min</b></div>
      <div class="summary-row"><strong>Total estimado</strong>
      <strong>${money(chosen.reduce((total, item) => total + Math.round(item.price * 100), 0) / 100)}</strong></div>` : ''}`;
}

$('#bookingStage').onclick = (e) => {
  const b = state.booking;
  if (e.target.closest('[data-retry-slots]')) {
    loadBusySlots(b, { force: true });
    renderBooking();
    return;
  }
  const monthButton = e.target.closest('[data-calendar-month]:not(:disabled)');
  if (monthButton) {
    const range = clientBookingRange();
    const direction = Number(monthButton.dataset.calendarMonth);
    const target = nextCalendarMonth(clientCalendarMonth(b, range), direction);
    if (target < range.min.slice(0, 7) || target > range.max.slice(0, 7)) return;
    b.calendarMonth = target;
    b.date = null;
    b.time = null;
    renderBooking();
    const calendar = $('#clientCalendar');
    const nextFocus = $(`[data-calendar-month="${direction}"]:not(:disabled)`, calendar) || $('[data-calendar-month]:not(:disabled)', calendar);
    nextFocus?.focus({ preventScroll: true });
    return;
  }
  const proButton = e.target.closest('[data-pro]');
  if (proButton) {
    const { pro, forService } = proButton.dataset;
    for (const id of forService ? [forService] : b.services) b.team[id] = pro;
    b.time = null;
    renderBooking();
    $(`[data-pro="${pro}"][data-for-service="${forService}"]`)?.focus({ preventScroll: true });
  }
  if (e.target.closest('[data-date]:not(:disabled)')) {
    const date = e.target.closest('[data-date]:not(:disabled)').dataset.date;
    selectClientBookingDate(date);
    $(`[data-date="${date}"]`)?.focus();
  }
  if (e.target.closest('[data-time]:not(:disabled)')) {
    const time = e.target.closest('[data-time]').dataset.time;
    $('#toast').classList.remove('show');
    b.time = time;
    renderBooking();
    $(`[data-time="${time}"]`)?.focus();
  }
  if (e.target.closest('[data-back]')) {
    if (b.step === 1) return navigate('services');
    if (b.step === 4) b.notes = $('#bookingNotes').value;
    b.step--;
    renderBooking();
    focusBookingStep();
  }
  if (e.target.closest('[data-next]')) {
    if (b.step === 1 && !b.services.length) return toast('Escolha pelo menos um serviço.');
    const groups = bookingGroups(b);
    if (b.step === 2 && !groups.length) return toast('Escolha quem vai fazer cada serviço.');
    if (b.step === 3) {
      if (!availableVisitTimes(b, groups).includes(b.time)) return toast('Escolha a data e o horário.');
      b.quote = bookingQuote(groups);
      b.visitId = crypto.randomUUID();
    }
    b.step++;
    renderBooking();
    focusBookingStep();
  }
  if (e.target.closest('[data-confirm-booking]')) confirmBooking();
};

function focusBookingStep() {
  const reviewOnMobile = state.booking.step === 4 && matchMedia('(max-width: 900px)').matches;
  const heading = $(reviewOnMobile ? '#bookingSummary h3' : '#bookingStage h3');
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  heading.scrollIntoView({ block: 'start', behavior: 'instant' });
}

function selectClientBookingDate(date) {
  if (!isClientBookingDate(date)) {
    return toast(
      'Escolha uma data disponível nos próximos 30 dias.',
    );
  }
  state.booking.date = date;
  state.booking.calendarMonth = date.slice(0, 7);
  state.booking.time = null;
  loadBusySlots(state.booking, { force: true });
  renderBooking();
}

$('#bookingStage').addEventListener('change', (event) => {
  if (event.target.matches('[data-book-service]')) {
    const id = event.target.dataset.bookService;
    const booking = state.booking;
    if (event.target.checked && booking.services.length >= 10) {
      event.target.checked = false;
      return toast('Escolha até dez serviços por visita.');
    }
    booking.services = booking.services.filter((serviceId) => serviceId !== id);
    if (event.target.checked) booking.services.push(id);
    else delete booking.team[id];
    booking.time = null;
    event.target.closest('.service-choice').classList.toggle('selected', event.target.checked);
    renderSummary();
  }
});

$('#bookingStage').addEventListener('input', (event) => {
  if (event.target.id === 'bookingNotes') state.booking.notes = event.target.value;
});

function bookingQuote(groups) {
  return JSON.stringify(groups.map((group) => [group.professional,
    group.services.map(({ id, name, price, duration }) => [id, name, price, duration])]));
}

async function confirmBooking() {
  const user = state.user;
  const draft = state.booking;
  const button = $('[data-confirm-booking]');
  if (user?.role !== 'client' || draft.step !== 4 || !button || draft.saving) return;
  draft.saving = true;
  const navigation = $$('[data-back], [data-confirm-booking]', $('#bookingStage'));
  for (const control of navigation) control.disabled = true;
  try {
    const result = await withDatabaseWrite(async () => {
      if (state.user !== user || state.booking !== draft) return false;
      if (bookingServices(draft).length !== draft.services.length) return 'catalogue';
      const groups = bookingGroups(draft);
      if (!groups.length) return 'team';
      const quote = bookingQuote(groups);
      if (quote !== draft.quote) return 'quote';
      if (!isClientBookingDate(draft.date) || !draft.time) return 'unavailable';
      const start = minutesOf(draft.time);
      const end = visitTimeline(groups, start).at(-1).to;
      if (clientHasConflict(user.id, draft.date, start, end, appointments, null, draft.visitId)) return 'overlap';
      const inicio = studioDatabase.timestamp(draft.date, draft.time);
      const notes = draft.notes.trim();
      try {
        if (visitScheduling) {
          await studioDatabase.rpc('criar_visita', {
            p_visita_id: draft.visitId, p_inicio: inicio, p_observacoes: notes,
            p_etapas: groups.map((group) => ({
              profissional_id: group.professional, servicos: group.services.map((service) => service.id),
              preco_centavos: group.cents, duracao: group.duration,
            })),
          });
        } else {
          if (groups.length !== 1) return 'team';
          await studioDatabase.rpc('criar_agendamento', {
            p_profissional_id: groups[0].professional, p_inicio: inicio,
            p_servicos: draft.services, p_observacoes: notes,
          });
        }
      } catch (error) {
        if (error.message === 'O catálogo mudou. Confira o resumo atualizado.') return 'quote';
        if (['23P01', '40001', '40P01'].includes(error.code) || /não está disponível na agenda|expediente|Escolha um horário futuro/.test(error.message))
          return 'unavailable';
        throw error;
      }
      busySlots.clear();
      await refreshAfterSave();
      return 'saved';
    });
    if (state.user !== user || state.booking !== draft) return;
    if (result === 'saved') {
      state.booking = emptyBooking();
      selectClientTab('appointments');
      $('#clientAppointmentsTitle').focus();
      toast('Agendamento enviado para confirmação!');
    } else if (result) {
      draft.step = { catalogue: 1, team: 2, unavailable: 3, quote: 3, overlap: 3 }[result];
      draft.time = null;
      busySlots.clear();
      renderBooking();
      focusBookingStep();
      toast({
        team: 'A disponibilidade da equipe mudou. Revise suas escolhas.',
        catalogue: 'A lista de serviços mudou. Revise sua escolha.',
        unavailable: 'A sequência não está mais disponível. Escolha outro horário.',
        overlap: 'Você já tem um atendimento nesse intervalo. Escolha outro horário.',
        quote: 'O catálogo mudou. Escolha um horário e confira o novo resumo.',
      }[result]);
    }
  } finally {
    draft.saving = false;
    for (const control of navigation) control.disabled = false;
  }
}

// Agendamentos e perfil do cliente
function hasOtherStages(item) {
  return Boolean(item?.visitId) && appointments.some((other) => other.id !== item.id && other.visitId === item.visitId);
}

function visitLabel(item) {
  if (!hasOtherStages(item)) return '';
  return `<small class="visit-person">Etapa ${item.visitOrder} da visita</small>`;
}

function renderClientAppointments() {
  const user = state.user;
  const list = appointments
    .filter(
      (appointment) =>
        user?.role === 'client' && appointment.clientId === user.id,
    )
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const clock = studioClock();
  const isUpcoming = (item) => ['pending', 'confirmed'].includes(item.status) && !appointmentHasStarted(item, clock);
  const upcoming = list.filter(isUpcoming);
  const history = list.filter((item) => !isUpcoming(item)).reverse();
  const row = (a) => /* HTML */ `<article class="appointment-item ${escapeHtml(a.status)}" data-client-appointment="${a.id}" tabindex="-1">
              <div class="appointment-date">
                <b>${new Date(a.date + 'T12:00').getDate()}</b
                ><span
                  >${new Date(a.date + 'T12:00').toLocaleDateString('pt-BR', {
                    month: 'short',
                  })}</span
                >
              </div>
              <div>
                <b>${escapeHtml(a.service)}</b>${visitLabel(a)}
                <div>
                  <time datetime="${escapeHtml(a.date)}T${escapeHtml(a.time)}">${calendarDate(a.date)?.toLocaleDateString('pt-BR')} às ${escapeHtml(a.time)}</time> ·
                  ${escapeHtml(professionals.find((p) => p.id === a.professional)?.name || 'Profissional indisponível')}
                </div>
                ${a.notes
                  ? /* HTML */ `<small>Obs.: ${escapeHtml(a.notes)}</small>`
                  : ''}
                ${a.status === 'cancelled' && a.cancellationReason
                  ? `<small>Motivo do cancelamento: ${escapeHtml(a.cancellationReason)}</small>`
                  : ''}
              </div>
              <div class="client-appointment-actions">
                <span class="status-tag ${escapeHtml(a.status)}"
                  >${statusLabel(a.status)}</span
                >
                ${canCancelClientAppointment(a)
                  ? `<button type="button" class="editor-danger" data-client-cancel="${a.id}">Cancelar horário</button>`
                  : ''}
              </div>
            </article>`;
  $('#clientAppointments').innerHTML = list.length
    ? `<section><h4>Próximos horários</h4>${upcoming.map(row).join('') || '<p>Você não tem horários futuros.</p>'}</section>
       ${history.length ? `<section><h4>Histórico</h4>${history.map(row).join('')}</section>` : ''}`
    : '<p>Seus agendamentos aparecerão aqui assim que você marcar um horário.</p>';
}

function canCancelClientAppointment(appointment) {
  return (
    state.user?.role === 'client' &&
    appointment.clientId === state.user.id &&
    ['pending', 'confirmed'].includes(appointment.status) &&
    !appointmentHasStarted(appointment)
  );
}

$('#clientAppointments').onclick = (event) => {
  const button = event.target.closest('[data-client-cancel]');
  if (!button) return;
  const appointment = appointments.find(
    (item) => item.id === button.dataset.clientCancel,
  );
  if (!appointment || !canCancelClientAppointment(appointment)) {
    renderClientAppointments();
    return toast('Este horário não pode mais ser cancelado por aqui.');
  }
  openCancellationEditor(appointment, 'client');
};

function openCancellationEditor(appointment, role) {
  const reasons = role === 'admin'
    ? ['Solicitação da cliente', 'Profissional indisponível', 'Imprevisto no salão', 'Agendamento em duplicidade', 'Outro']
    : ['Imprevisto pessoal', 'Problema de saúde', 'Não poderei comparecer nesse horário', 'Desejo reagendar', 'Outro'];
  openEditor(`<h3>Cancelar agendamento</h3>
    <p>${escapeHtml(appointment.service)} · ${escapeHtml(appointment.time)}</p>
    <p>${hasOtherStages(appointment) ? 'Você vai cancelar apenas esta etapa. Os outros horários da visita serão mantidos.' : 'Após o cancelamento, a disponibilidade seguirá os horários do studio.'}</p>
    <form class="editor-form" id="cancellationForm">
      <label>Motivo do cancelamento
        <select name="reason" required>
          <option value="" disabled selected>Selecione um motivo</option>
          ${reasons.map((reason) => `<option value="${escapeHtml(reason)}">${escapeHtml(reason)}</option>`).join('')}
        </select>
      </label>
      <div id="cancellationDetails" hidden>
        <label>Descreva o motivo<textarea name="details" rows="3" maxlength="500" disabled></textarea></label>
      </div>
      <div class="editor-actions">
        <button type="button" class="secondary-btn" id="backFromCancellation">Voltar</button>
          <button type="submit" class="editor-danger">Confirmar cancelamento</button>
      </div>
    </form>`);
  const form = $('#cancellationForm');
  const reason = form.elements.reason;
  const details = form.elements.details;
  reason.onchange = () => {
    const other = reason.value === 'Outro';
    $('#cancellationDetails').hidden = !other;
    details.disabled = !other;
    details.required = other;
    details.setCustomValidity('');
    if (other) details.focus();
  };
  details.oninput = () => details.setCustomValidity('');
  $('#backFromCancellation').onclick = () => {
    if (role === 'admin') openBookingEditor({ appointment });
    else closeEditor();
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!form.reportValidity() || !reasons.includes(reason.value)) return;
    if (reason.value === 'Outro' && !details.value.trim()) {
      details.setCustomValidity('Descreva o motivo do cancelamento.');
      details.reportValidity();
      return;
    }
    const cancellationReason = reason.value === 'Outro'
      ? details.value.trim()
      : reason.value;
    const submit = $('button[type="submit"]', form);
    if (submit.disabled) return;
    submit.disabled = true;
    const outcome = await withDatabaseWrite(async () => {
      const current = appointments.find((item) => item.id === appointment.id);
      if (!current || state.user?.role !== role) return 'changed';
      const allowed = role === 'client'
        ? canCancelClientAppointment(current)
        : ['pending', 'confirmed'].includes(current.status);
      if (!allowed || ['date', 'time', 'service', 'professional'].some((field) => current[field] !== appointment[field]))
        return 'changed';
      await studioDatabase.rpc('cancelar_agendamento', { p_id: current.id, p_motivo: cancellationReason });
      busySlots.delete(`${current.professional}/${current.date}`);
      await refreshAfterSave();
      return 'saved';
    });
    submit.disabled = false;
    if (!outcome) return;
    const message = outcome === 'saved'
      ? 'Agendamento cancelado.'
      : 'O agendamento mudou. Confira os dados e tente novamente.';
    if (role === 'admin') finishAppointment(message, appointment.id);
    else {
      closeEditor();
      renderClientAppointments();
      $(`[data-client-appointment="${appointment.id}"]`)?.focus({ preventScroll: true });
      toast(message);
    }
  };
}

$('#profileForm').onsubmit = async (e) => {
  e.preventDefault();
  const user = state.user;
  if (user?.role !== 'client') return;
  const profile = Object.fromEntries(new FormData(e.target));
  profile.name = String(profile.name).trim();
  profile.phone = String(profile.phone).trim();
  profile.email = user.email;
  if (!profile.name) return toast('Informe seu nome.');
  const button = $('button[type="submit"]', e.target);
  if (button.disabled) return;
  button.disabled = true;
  const saved = await withDatabaseWrite(async () => {
    if (state.user !== user) return false;
    await studioDatabase.saveProfile(user.id, profile);
    return true;
  }, { refresh: false });
  button.disabled = false;
  if (saved && state.user === user) {
    fillClientProfile(profile);
    toast('Informações atualizadas!');
  }
};

function statusLabel(s) {
  return (
    {
      pending: 'Pendente',
      confirmed: 'Confirmado',
      done: 'Concluído',
      cancelled: 'Cancelado',
    }[s] || 'Status indisponível'
  );
}

// Painel administrativo
const adminTitles = {
  dashboard: 'Dashboard',
  agenda: 'Agenda',
  services: 'Serviços',
  gallery: 'Galeria',
  professionals: 'Equipe',
};

function selectAdminTab(tab) {
  if (state.user?.role !== 'admin') return;
  $$('[data-admin-tab]').forEach((button) => {
    const active = button.dataset.adminTab === tab;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active);
  });
  $$('[data-admin-panel]').forEach((panel) => panel.classList.toggle('active', panel.dataset.adminPanel === tab));
  $('#adminTitle').textContent = adminTitles[tab];
  renderAdmin();
  refreshVisibleData();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

$$('[data-admin-tab]').forEach((button) => {
  button.onclick = () => selectAdminTab(button.dataset.adminTab);
});

function renderAdmin() {
  const tab = $('[data-admin-panel].active').dataset.adminPanel;
  if (tab === 'dashboard') renderAdminDashboard();
  if (tab === 'agenda') renderAgenda();
  if (tab === 'services') renderAdminServices();
  if (tab === 'gallery') renderAdminAlbums();
  if (tab === 'professionals') renderAdminProfessionals();
}

function renderAdminProfessionals() {
  $('#adminProfessionals').innerHTML = professionals.map((person) => `<tr>
    <td>${escapeHtml(person.name)}</td><td>${escapeHtml(person.role || '—')}
      ${visitScheduling ? `<small class="visit-person">${escapeHtml(services.filter((s) => person.serviceIds?.includes(s.id)).map((s) => s.name).join(', ') || 'Sem serviços vinculados')}</small>` : ''}</td>
    <td>${person.active ? 'Ativa' : 'Pausada'}</td>
    <td><button type="button" data-edit-professional="${person.id}">Editar</button></td>
  </tr>`).join('') || '<tr><td colspan="4">Ninguém na equipe ainda.</td></tr>';
}

function openProfessionalEditor(person) {
  if (state.user?.role !== 'admin') return;
  openEditor(`<h3>${person ? 'Editar profissional' : 'Cadastrar profissional'}</h3>
    <form id="professionalForm" class="editor-form">
      <label>Nome<input name="name" required maxlength="100" value="${escapeHtml(person?.name)}"></label>
      <label>Especialidade<input name="role" maxlength="150" value="${escapeHtml(person?.role)}"></label>
      ${visitScheduling ? `<fieldset class="service-team editor-qualifications">
        <legend>Serviços que esta pessoa atende</legend>
        ${services.map(s => `<label><input type="checkbox" name="serviceIds" value="${s.id}"
          ${person?.serviceIds?.includes(s.id) ? 'checked' : ''}>${escapeHtml(s.name)}${s.active ? '' : ' (pausado)'}</label>`).join('') ||
          '<p>Cadastre os serviços na aba Serviços para poder vinculá-los.</p>'}
      </fieldset>` : ''}
      <label>Disponibilidade<select name="active"><option value="yes">Ativa</option><option value="no" ${person?.active === false ? 'selected' : ''}>Pausada</option></select></label>
      <div class="editor-actions"><button type="button" class="secondary-btn" data-close-editor>Voltar</button><button type="submit" class="primary-btn">Salvar</button></div>
    </form>`);
  $('#professionalForm').onsubmit = async (event) => {
    event.preventDefault();
    const fields = new FormData(event.target);
    const name = fields.get('name').trim();
    if (!name) return toast('Informe o nome de quem vai atender.');
    const button = $('button[type="submit"]', event.target);
    if (button.disabled) return;
    button.disabled = true;
    const saved = await withDatabaseWrite(async () => {
      if (person && !sameRecord(person, professionals.find((item) => item.id === person.id))) {
        throw new Error('O cadastro mudou. Reabra o formulário.');
      }
      await studioDatabase.saveProfessional({ id: person?.id || crypto.randomUUID(), name,
        role: fields.get('role').trim(), active: fields.get('active') === 'yes',
        serviceIds: visitScheduling ? fields.getAll('serviceIds') : undefined,
      });
      return true;
    });
    button.disabled = false;
    if (saved) {
      closeEditor();
      if (await refreshAfterSave()) { renderAdminProfessionals(); toast('Cadastro salvo.'); }
    }
  };
}

$('#addProfessional').onclick = () => openProfessionalEditor();
$('#adminProfessionals').onclick = (event) => {
  const button = event.target.closest('[data-edit-professional]');
  if (button) openProfessionalEditor(professionals.find((item) => item.id === button.dataset.editProfessional));
};

// Dashboard e pesquisa do histórico
let dashboardPage = 1;
const dashboardPageSize = 15;

function appointmentServiceNames(appointment) {
  if (Array.isArray(appointment.serviceNames) && appointment.serviceNames.length)
    return appointment.serviceNames;
  if (services.some((service) => service.name === appointment.service)) return [appointment.service];
  return String(appointment.service || '').split(' + ').filter(Boolean);
}

function appointmentEstimate(appointment) {
  if (Number.isFinite(appointment.price) && appointment.price >= 0)
    return { value: appointment.price, source: appointment.priceSource || 'booking' };
  const matches = appointmentServiceNames(appointment).map((name) =>
    services.find((service) => service.name === name),
  );
  return {
    value: matches.length && matches.every((service) => Number.isFinite(service?.price))
      ? matches.reduce((total, service) => total + Math.round(service.price * 100), 0) / 100
      : null,
    source: 'catalogue',
  };
}

function dashboardMatches(appointment, filters) {
  const person = professionals.find((item) => item.id === appointment.professional);
  const haystack = searchText([appointment.client, appointment.service, person?.name].join(' '));
  return appointment.date >= filters.start && appointment.date <= filters.end &&
    (filters.professional === 'all' || appointment.professional === filters.professional) &&
    (filters.service === 'all' || appointmentServiceNames(appointment).includes(filters.service.slice(5))) &&
    filters.terms.every((term) => haystack.includes(term));
}

function dashboardSummary(items) {
  const counts = { done: 0, pending: 0, confirmed: 0, cancelled: 0 };
  let revenue = 0, forecast = 0, missingPrices = 0, cataloguePrices = 0, historicalEstimates = 0;
  for (const item of items) {
    if (Object.hasOwn(counts, item.status)) counts[item.status]++;
    if (item.status === 'cancelled') continue;
    const estimate = appointmentEstimate(item);
    if (estimate.value === null) missingPrices++;
    else {
      if (estimate.source === 'catalogue') cataloguePrices++;
      if (estimate.source === 'estimate') historicalEstimates++;
      if (item.status === 'done') revenue += Math.round(estimate.value * 100);
      if (['pending', 'confirmed'].includes(item.status)) forecast += Math.round(estimate.value * 100);
    }
  }
  return { ...counts, total: items.length, revenue: revenue / 100, forecast: forecast / 100, missingPrices, cataloguePrices, historicalEstimates };
}

function setDashboardMonth(month) {
  const first = calendarDate(`${month}-01`);
  if (!first) return;
  $('#dashboardMonth').value = month;
  $('#dashboardStart').value = `${month}-01`;
  first.setMonth(first.getMonth() + 1, 0);
  $('#dashboardEnd').value = isoDate(first);
  dashboardPage = 1;
  renderDashboardResults();
}

function renderAdminDashboard() {
  const form = $('#dashboardFilters');
  const professionalSelect = $('#dashboardProfessional');
  const serviceSelect = $('#dashboardService');
  const selectedProfessional = professionalSelect.value || 'all';
  const selectedService = serviceSelect.value || 'all';
  professionalSelect.innerHTML = '<option value="all">Toda a equipe</option>' +
    professionals.map((person) => `<option value="${person.id}">${escapeHtml(person.name)}</option>`).join('');
  professionalSelect.value = selectedProfessional;
  const names = [...new Set(appointments.flatMap(appointmentServiceNames))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  serviceSelect.innerHTML = '<option value="all">Todos os serviços</option>' +
    names.map((name) => `<option value="name:${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
  serviceSelect.value = names.includes(selectedService.slice(5)) ? selectedService : 'all';
  if (!form.dataset.initialized) {
    form.dataset.initialized = 'true';
    $('#dashboardAdvanced').open = matchMedia('(min-width: 901px)').matches;
    setDashboardMonth(studioClock().date.slice(0, 7));
  } else renderDashboardResults();
}

function renderDashboardResults() {
  if ($('#dashboardAllHistory').getAttribute('aria-pressed') === 'true') {
    const dates = appointments.map((item) => item.date).sort();
    $('#dashboardStart').value = dates[0] || studioClock().date;
    $('#dashboardEnd').value = dates.at(-1) || studioClock().date;
  }
  const filters = {
    start: $('#dashboardStart').value,
    end: $('#dashboardEnd').value,
    professional: $('#dashboardProfessional').value,
    status: $('#dashboardStatus').value,
    service: $('#dashboardService').value,
    terms: searchText($('#dashboardSearch').value).split(/\s+/).filter(Boolean),
  };
  const error = $('#dashboardError');
  const datesValid = calendarDate(filters.start) && calendarDate(filters.end);
  const valid = datesValid && filters.start <= filters.end;
  error.hidden = Boolean(valid);
  error.textContent = valid ? '' : !datesValid ? 'Informe datas válidas para o período.' : 'A data final deve ser igual ou posterior à data inicial.';
  $('#dashboardResults').hidden = !valid;
  const hiddenRequests = appointments.filter(item => item.status === 'pending' &&
    (item.date < filters.start || item.date > filters.end)).length;
  const notice = $('#otherRequests');
  notice.hidden = !valid || !hiddenRequests;
  notice.textContent = (hiddenRequests === 1 ? '1 pedido pendente' : hiddenRequests + ' pedidos pendentes') +
    ' fora do período selecionado · Ver todos os pendentes →';
  if (!valid) return;
  const periodItems = appointments.filter((item) => dashboardMatches(item, filters));
  const items = periodItems.filter((item) => filters.status === 'all' || item.status === filters.status)
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time) || b.id.localeCompare(a.id));
  const summary = dashboardSummary(periodItems);
  const dateLabel = (date) => calendarDate(date)?.toLocaleDateString('pt-BR') || 'Data indisponível';
  $('#dashboardPeriodLabel').textContent = `${dateLabel(filters.start)} a ${dateLabel(filters.end)} · Resumo do período`;
  const cards = [
    ['total', 'Agendamentos', summary.total, 'Todos os registros encontrados', 'nav-calendar', 'all'],
    ['done', 'Atendimentos realizados', summary.done, 'Marcados como concluídos', 'nav-user', 'done'],
    ['revenue', 'Faturamento estimado', money(summary.revenue), 'Soma dos atendimentos concluídos', 'nav-dashboard'],
    ['forecast', 'Valor estimado em aberto', money(summary.forecast), 'Pendentes e confirmados', 'nav-clock'],
    ['pending', 'Pendentes', summary.pending, 'Aguardando confirmação', 'nav-clock', 'pending'],
    ['confirmed', 'Confirmados', summary.confirmed, 'Agendamentos confirmados', 'nav-calendar', 'confirmed'],
    ['cancelled', 'Cancelados', summary.cancelled, 'Cancelamentos do período', 'nav-exit', 'cancelled'],
    ['clients', 'Clientes identificados', new Set(periodItems.map((item) => item.clientId || searchText(item.client)).filter(Boolean)).size, 'Por conta ou nome cadastrado', 'nav-user'],
  ];
  $('#dashboardCards').innerHTML = cards.map(([type, label, value, description, icon, status]) => {
    const tag = status ? 'button' : 'article';
    const control = status ? ` type="button" data-dashboard-status="${status}" aria-controls="dashboardHistory" aria-pressed="${filters.status === status}"` : '';
    return `<${tag} class="dashboard-card dashboard-card-${type}"${control}><span class="dashboard-card-label">${label}<svg class="nav-icon" aria-hidden="true"><use href="#${icon}"/></svg></span><strong>${value}</strong><small>${description}</small></${tag}>`;
  }).join('');
  $('#dashboardRevenueNote').textContent = 'Valores estimados dos serviços, sem controle de pagamentos ou descontos.' +
    (filters.service !== 'all' ? ' As somas incluem todos os serviços dos agendamentos encontrados.' : '') +
    (summary.cataloguePrices ? ` ${summary.cataloguePrices} registro(s) antigo(s) usam os preços atuais do catálogo.` : '') +
    (summary.historicalEstimates ? ` ${summary.historicalEstimates} registro(s) usam estimativas preservadas antes de alterações no catálogo.` : '') +
    (summary.missingPrices ? ` ${summary.missingPrices} registro(s) sem preço disponível não entram nas somas.` : '');
  $('#dashboardResultCount').textContent = `${items.length} agendamento(s)`;
  const pages = Math.max(1, Math.ceil(items.length / dashboardPageSize));
  dashboardPage = Math.min(dashboardPage, pages);
  const visible = items.slice((dashboardPage - 1) * dashboardPageSize, dashboardPage * dashboardPageSize);
  $('#dashboardAppointments').innerHTML = visible.map((item) => {
    const estimate = appointmentEstimate(item);
    const person = professionals.find((professional) => professional.id === item.professional);
    const priceNote = { catalogue: 'Preço atual do catálogo', estimate: 'Estimativa preservada' }[estimate.source];
    return `<tr role="row">
      <td role="cell" data-label="Data e horário"><b>${dateLabel(item.date)}</b><small>${escapeHtml(item.time)}</small></td>
      <td role="cell" data-label="Cliente">${escapeHtml(item.client)}</td>
      <td role="cell" data-label="Serviço">${escapeHtml(item.service)}${visitLabel(item)}${item.status === 'cancelled' && item.cancellationReason ? `<small>Motivo: ${escapeHtml(item.cancellationReason)}</small>` : ''}</td>
      <td role="cell" data-label="Profissional">${escapeHtml(person?.name || 'Profissional indisponível')}</td>
      <td role="cell" data-label="Status"><span class="status-tag ${escapeHtml(item.status)}">${statusLabel(item.status)}</span></td>
      <td role="cell" data-label="Valor estimado">${estimate.value === null ? 'Não informado' : money(estimate.value)}${priceNote && estimate.value !== null ? `<small>${priceNote}</small>` : ''}</td>
      <td role="cell"><button type="button" class="dashboard-open" data-dashboard-appointment="${item.id}" aria-label="Ver agendamento de ${escapeHtml(item.client)} em ${dateLabel(item.date)}">Ver detalhes ↗</button></td>
    </tr>`;
  }).join('') || '<tr><td colspan="7"><div class="dashboard-empty"><svg class="nav-icon" aria-hidden="true"><use href="#nav-calendar"/></svg><h4>Nenhum atendimento encontrado</h4><p>Escolha outro período ou ajuste os filtros de busca.</p></div></td></tr>';
  $('#dashboardPageLabel').textContent = `Página ${dashboardPage} de ${pages}`;
  $('#dashboardPrevious').disabled = dashboardPage <= 1;
  $('#dashboardNext').disabled = dashboardPage >= pages;
}

$('#dashboardFilters').onsubmit = (event) => event.preventDefault();
$('#otherRequests').onclick = () => {
  $('#dashboardProfessional').value = 'all';
  $('#dashboardService').value = 'all';
  $('#dashboardSearch').value = '';
  $('#dashboardStatus').value = 'pending';
  $('#dashboardAllHistory').click();
  $('#dashboardHistory').scrollIntoView({ block: 'start' });
};
$('#dashboardFilters').addEventListener('change', (event) => {
  if (['dashboardMonth', 'dashboardStart', 'dashboardEnd'].includes(event.target.id))
    $('#dashboardAllHistory').setAttribute('aria-pressed', 'false');
  if (event.target.id === 'dashboardMonth') {
    if (event.target.value) setDashboardMonth(event.target.value);
    return;
  }
  if (['dashboardStart', 'dashboardEnd'].includes(event.target.id)) $('#dashboardMonth').value = '';
  dashboardPage = 1;
  renderDashboardResults();
});
$('#dashboardSearch').oninput = () => { dashboardPage = 1; renderDashboardResults(); };
$('#dashboardCurrentMonth').onclick = () => {
  $('#dashboardAllHistory').setAttribute('aria-pressed', 'false');
  setDashboardMonth(studioClock().date.slice(0, 7));
};
$('#dashboardAllHistory').onclick = () => {
  $('#dashboardAllHistory').setAttribute('aria-pressed', 'true');
  $('#dashboardMonth').value = '';
  dashboardPage = 1;
  renderDashboardResults();
};
$('#dashboardPrevious').onclick = () => { dashboardPage--; renderDashboardResults(); };
$('#dashboardNext').onclick = () => { dashboardPage++; renderDashboardResults(); };
$('#dashboardCards').onclick = (event) => {
  const card = event.target.closest('[data-dashboard-status]');
  if (!card) return;
  $('#dashboardStatus').value = card.dataset.dashboardStatus;
  dashboardPage = 1;
  renderDashboardResults();
  $('#dashboardHistory').focus({ preventScroll: true });
  $('#dashboardHistory').scrollIntoView({ block: 'start' });
};
$('#dashboardAppointments').onclick = (event) => {
  const button = event.target.closest('[data-dashboard-appointment]');
  if (!button || state.user?.role !== 'admin') return;
  const appointment = appointments.find((item) => item.id === button.dataset.dashboardAppointment);
  if (appointment) openBookingEditor({ appointment });
};

// Agenda administrativa
const agendaStatuses = [
  ['all', 'Em agenda'],
  ['pending', 'Pendentes'],
  ['confirmed', 'Confirmados'],
  ['done', 'Concluídos'],
  ['cancelled', 'Cancelados'],
];

function renderAgenda() {
  const date = state.agendaDate;
  const day = isoDate(date);
  const dailyView = state.agendaView === 'day';
  const periods = { day: 'Dia', week: 'Semana', month: 'Mês' };
  const period = periods[state.agendaView];
  $('#agendaDateLabel').textContent = date.toLocaleDateString(
    'pt-BR',
    dailyView ? { weekday: 'long' } : { month: 'long', year: 'numeric' },
  );
  $('#agendaFullDate').textContent = dailyView
    ? date.toLocaleDateString('pt-BR', { dateStyle: 'long' })
    : period;
  $('#agendaDatePicker').value = day;
  $('#agendaHours').textContent = dailyView
    ? dayDescription(day, hours.rules)
    : 'Expediente, pausas diárias e feriados';
  $('#prevDay').setAttribute('aria-label', period + ' anterior');
  $('#nextDay').setAttribute(
    'aria-label',
    'Próximo período de ' + period.toLowerCase(),
  );
  $$('#agendaPeriodTabs button').forEach((button) => {
    const selected = button.dataset.agendaView === state.agendaView;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', selected);
  });

  const people =
    state.adminProfessional === 'all'
      ? professionals
      : professionals.filter((person) => person.id === state.adminProfessional);
  const filters = [
    ['all', 'Toda a equipe'],
    ...professionals.map((person) => [person.id, person.name]),
  ];
  $('#professionalFilter').innerHTML = filters
    .map(([id, label]) =>
      agendaFilterButton(
        'professional-filter',
        id,
        label,
        state.adminProfessional,
      ),
    )
    .join('');
  $('#agendaStatusFilters').hidden = !dailyView;
  $('#agendaSummary').hidden = !dailyView;
  $('#agendaBoard').hidden = !dailyView;
  $('#agendaAvailability').hidden = dailyView;
  if (!dailyView) {
    renderAvailability(people);
    return;
  }

  const dayAppointments = appointments.filter(
    (item) =>
      item.date === day &&
      people.some((person) => person.id === item.professional),
  );
  const active = dayAppointments.filter((item) => item.status !== 'cancelled');
  const pending = active.filter((item) => item.status === 'pending');
  $('#agendaSummary').innerHTML = `
    <div><strong>${active.length}</strong><span>Agendados</span></div>
    <div><strong>${pending.length}</strong><span>Pendentes</span></div>
    <div><strong>${active.filter((item) => item.status === 'confirmed').length}</strong><span>Confirmados</span></div>
    <div><strong>${active.filter((item) => item.status === 'done').length}</strong><span>Concluídos</span></div>`;
  $('#agendaStatusFilters').innerHTML = agendaStatuses
    .map(([id, label]) =>
      agendaFilterButton('status-filter', id, label, state.adminStatus),
    )
    .join('');
  renderAgendaDay(day, people, dayAppointments);
}

function agendaFilterButton(attribute, id, label, selectedId) {
  const selected = id === selectedId;
  return `<button type="button" class="${selected ? 'active' : ''}" aria-pressed="${selected}" data-${attribute}="${id}">${escapeHtml(label)}</button>`;
}

function renderAgendaDay(date, people, items) {
  const visible = items.filter((item) =>
    state.adminStatus === 'all'
      ? item.status !== 'cancelled'
      : item.status === state.adminStatus,
  );
  const active = items.filter((item) => item.status !== 'cancelled');
  const clock = studioClock();
  const freeTimes = state.adminStatus === 'all' && !isStudioClosed(date) && date >= clock.date
    ? bookableTeam(people).map(({ person, service }) => ({
        person, times: availableStartTimes({ date, professional: person.id, duration: service.duration }, null, active, clock),
      }))
    : [];
  if (isStudioClosed(date) && !visible.length) {
    $('#agendaBoard').innerHTML =
      '<p class="admin-empty">O salão está fechado neste dia.</p>';
    return;
  }
  if (state.adminStatus !== 'all' && !visible.length) {
    $('#agendaBoard').innerHTML =
      '<p class="admin-empty">Nenhum agendamento com esse status.</p>';
    return;
  }
  // Inclui horários antigos fora do expediente quando há registros nesse período.
  const bookedHours = visible.map((item) => Math.floor(minutesOf(item.time) / 60)).filter(Number.isFinite);
  const periods = StudioSchedule.forDate(date, hours.rules);
  const firstHour = Math.min(...periods.map(([from]) => Math.floor(from / 60)), ...bookedHours);
  const lastHour = Math.max(...periods.map(([, to]) => Math.floor((to - 1) / 60)), ...bookedHours);
  const rows = [];
  for (let hour = firstHour; hour <= lastHour; hour++) {
    const start = hour * 60;
    const time = formatTime(start);
    const beginning = visible
      .filter((item) => Math.floor(minutesOf(item.time) / 60) === hour)
      .sort((a, b) => a.time.localeCompare(b.time));
    if (state.adminStatus !== 'all' && !beginning.length) continue;

    const continuing = active.some(
      (item) =>
        minutesOf(item.time) < start &&
        overlapsAppointment(item, start, start + 60),
    );
    const entries = beginning.map(renderAppointmentCard);
    if (continuing && state.adminStatus === 'all') {
      entries.push(
        '<span class="day-empty occupied">Atendimento do horário anterior</span>',
      );
    }
    for (const { person, times } of freeTimes) {
      const available = times.find((slot) => minutesOf(slot) >= start && minutesOf(slot) < start + 60);
      if (!available) continue;
      const label = people.length === 1 ? `Agendar às ${available}` : `${available} · ${person.name.split(' ')[0]}`;
      entries.push(
        `<button type="button" class="free-slot" data-book-time="${available}" data-book-professional="${person.id}" aria-label="Agendar às ${available} com ${escapeHtml(person.name)}">${escapeHtml(label)}</button>`,
      );
    }
    if (!entries.length) {
      const elapsed = date < clock.date || (date === clock.date && start + 59 <= clock.minute);
      const message = !periods.some(([from, to]) => from < start + 60 && to > start)
        ? 'Fechado'
        : elapsed
          ? 'Horário encerrado'
          : 'Sem horários disponíveis';
      entries.push(`<span class="day-empty occupied">${message}</span>`);
    }
    rows.push(
      `<div class="day-schedule-row"><time class="day-schedule-hour" datetime="${time}">${time}</time><div class="day-schedule-content">${entries.join('')}</div></div>`,
    );
  }
  $('#agendaBoard').innerHTML =
    `<div class="day-schedule">${rows.join('')}</div>`;
}

function renderAppointmentCard(item) {
  const person = professionals.find(
    (professional) => professional.id === item.professional,
  );
  return `<button type="button" class="day-appointment ${escapeHtml(item.status)}" data-appointment="${item.id}">
    <span class="appointment-card-heading"><strong>${escapeHtml(item.client)}</strong><span class="status-tag ${escapeHtml(item.status)}">${statusLabel(item.status)}</span></span>
    <span>${escapeHtml(item.service)} · ${escapeHtml(person?.name || 'Profissional')}</span>
    <small>${escapeHtml(item.time)}–${formatTime(minutesOf(item.time) + item.duration)}</small>
  </button>`;
}

function renderAvailability(people) {
  const start = new Date(state.agendaDate);
  const clock = studioClock();
  start.setHours(12, 0, 0, 0);
  const weekly = state.agendaView === 'week';
  if (weekly) start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  else start.setDate(1);
  const length = weekly
    ? 7
    : new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  const weekdays = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']
    .map((name) => `<span class="calendar-weekday">${name}</span>`)
    .join('');
  const blanks = weekly
    ? ''
    : '<span aria-hidden="true"></span>'.repeat((start.getDay() + 6) % 7);
  const recordsByDate = new Map();
  const availableTeam = bookableTeam(people);
  const professionalIds = new Set(people.map((person) => person.id));
  for (const appointment of appointments) {
    if (!professionalIds.has(appointment.professional)) continue;
    if (!recordsByDate.has(appointment.date)) recordsByDate.set(appointment.date, []);
    recordsByDate.get(appointment.date).push(appointment);
  }
  const days = Array.from({ length }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    const day = isoDate(date);
    const closed = isStudioClosed(day);
    const past = day < clock.date;
    const records = recordsByDate.get(day) || [];
    const booked = records
      .filter((appointment) => appointment.status !== 'cancelled')
      .sort((first, second) => first.time.localeCompare(second.time));
    const cancelled = records.length - booked.length;
    let free = 0;
    if (!closed && !past) for (const { person, service } of availableTeam) {
      const times = availableStartTimes({ date: day, professional: person.id, duration: service.duration }, null, booked, clock);
      let nextStart = 0;
      for (const time of times) {
        const minute = minutesOf(time);
        if (minute < nextStart) continue;
        free++;
        nextStart = minute + service.duration;
      }
    }
    const label = closed
      ? (StudioSchedule.holiday(day) ? 'Feriado' : 'Fechado')
      : past
        ? 'Encerrado'
        : free
          ? `${free} ${free === 1 ? 'vaga' : 'vagas'}`
          : 'Sem vagas';
    const selected = day === isoDate(state.agendaDate);
    if (weekly) {
      const cards = booked.map(renderAppointmentCard).join('');
      return `<section class="week-day-column">
        <button type="button" class="week-day-heading ${selected ? 'selected' : ''}" data-agenda-date="${day}">
          <strong>${date.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })}</strong>
          <span>${booked.length} agendamentos · ${label}</span>
        </button>
        <div class="week-day-appointments">${cards || `<p class="week-day-empty">${closed ? 'Fechado' : 'Sem agendamentos'}</p>`}</div>
        ${cancelled ? `<small class="week-cancelled">${cancelled} cancelado(s)</small>` : ''}
      </section>`;
    }
    const previews = booked
      .slice(0, 2)
      .map(
        (appointment) =>
          `<span class="month-appointment">${escapeHtml(appointment.time)} ${escapeHtml(appointment.client)}</span>`,
      )
      .join('');
    return `<button type="button" class="availability-day ${selected ? 'selected' : ''} ${free ? 'has-slots' : ''} ${booked.length ? 'has-bookings' : ''}" data-agenda-date="${day}" aria-label="${date.toLocaleDateString('pt-BR', { dateStyle: 'full' })}, ${label}, ${booked.length} agendamentos">
      <strong>${date.getDate()}</strong><small>${label}</small>${booked.length ? `<em>${booked.length} ${booked.length === 1 ? 'agendamento' : 'agendamentos'}</em>` : ''}
      ${previews}${booked.length > 2 ? `<span class="month-more">+${booked.length - 2} atendimentos</span>` : ''}
      ${cancelled ? `<small class="week-cancelled">${cancelled} cancelado(s)</small>` : ''}
    </button>`;
  }).join('');
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  if (weekly)
    $('#agendaFullDate').textContent =
      `${start.toLocaleDateString('pt-BR')} a ${end.toLocaleDateString('pt-BR')}`;
  $('#agendaAvailability').innerHTML =
    `<p class="availability-hint">${weekly ? 'Atendimentos por dia. Clique em uma reserva para editar ou na data para abrir o dia.' : 'Selecione uma data para ver todos os atendimentos.'} As vagas são estimadas pelo serviço mais curto de cada profissional.</p>
    <div class="${weekly ? 'week-schedule' : 'availability-grid'}">${weekly ? '' : weekdays + blanks}${days}</div>`;
}

function initials(name) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('');
}

$('#agendaPeriodTabs').onclick = (event) => {
  const button = event.target.closest('[data-agenda-view]');
  if (!button) return;
  state.agendaView = button.dataset.agendaView;
  renderAgenda();
};

$('#agendaAvailability').onclick = (event) => {
  const appointmentButton = event.target.closest('[data-appointment]');
  if (appointmentButton) {
    const appointment = appointments.find(
      (item) => item.id === appointmentButton.dataset.appointment,
    );
    if (appointment) openBookingEditor({ appointment });
    return;
  }
  const button = event.target.closest('[data-agenda-date]');
  if (!button) return;
  state.agendaDate = new Date(`${button.dataset.agendaDate}T12:00:00`);
  state.agendaView = 'day';
  state.adminStatus = 'all';
  renderAgenda();
  $('#agendaPeriodTabs [data-agenda-view="day"]').focus();
};

$('#professionalFilter').onclick = (event) => {
  const button = event.target.closest('[data-professional-filter]');
  if (!button) return;
  const value = button.dataset.professionalFilter;
  state.adminProfessional = value;
  renderAgenda();
  $(`[data-professional-filter="${value}"]`).focus();
};

$('#agendaStatusFilters').onclick = (event) => {
  const button = event.target.closest('[data-status-filter]');
  if (!button) return;
  state.adminStatus = button.dataset.statusFilter;
  renderAgenda();
  $(`[data-status-filter="${state.adminStatus}"]`).focus();
};

$('#agendaDatePicker').onchange = (event) => {
  const date = calendarDate(event.target.value);
  if (!date) return;
  state.agendaDate = date;
  renderAgenda();
};

function moveAgendaPeriod(direction) {
  const date = state.agendaDate;
  if (state.agendaView === 'month') {
    date.setDate(1);
    date.setMonth(date.getMonth() + direction);
  } else {
    date.setDate(
      date.getDate() + direction * (state.agendaView === 'week' ? 7 : 1),
    );
  }
  renderAgenda();
}

$('#prevDay').onclick = () => moveAgendaPeriod(-1);
$('#nextDay').onclick = () => moveAgendaPeriod(1);
$('#adminToday').onclick = () => {
  state.agendaDate = calendarDate(studioClock().date);
  state.agendaView = 'day';
  state.adminStatus = 'all';
  renderAgenda();
};

$('#agendaBoard').onclick = (event) => {
  const appointment = event.target.closest('[data-appointment]');
  if (appointment)
    openBookingEditor({
      appointment: appointments.find(
        (item) => item.id === appointment.dataset.appointment,
      ),
    });
  const slot = event.target.closest('[data-book-time]');
  if (slot)
    openBookingEditor({
      time: slot.dataset.bookTime,
      professional: slot.dataset.bookProfessional,
    });
};

// Cadastro de serviços
function renderAdminServices() {
  const query = searchText($('#adminServiceSearch').value);
  const matches = services.filter((service) =>
    searchText(`${service.name} ${service.category}`).includes(query),
  );
  $('#adminServices').innerHTML =
    matches
      .map(
        (s) =>
          /* HTML */ `<tr>
            <td><b>${escapeHtml(s.icon)} ${escapeHtml(s.name)}</b></td>
            <td>${escapeHtml(s.category)}</td>
            <td>${s.duration} min</td>
            <td>${money(s.price)}</td>
            <td>
              <span
                class="status-tag ${s.active === false ? 'done' : 'confirmed'}"
                >${s.active === false ? 'Pausado' : 'Ativo'}</span
              >
            </td>
            <td><button data-edit-service="${s.id}">Editar</button></td>
          </tr>`,
      )
      .join('') || '<tr><td colspan="6">Nenhum serviço encontrado.</td></tr>';
}

$('#adminServiceSearch').oninput = renderAdminServices;

$('#adminServices').onclick = (e) => {
  if (e.target.dataset.editService)
    openServiceEditor(e.target.dataset.editService);
};

$('#addService').onclick = () => openServiceEditor();

function openServiceEditor(id) {
  if (state.user?.role !== 'admin') return;
  const s = services.find((x) => x.id === id);
  if (id && !s) return;
  openEditor(
    /* HTML */ `<h3>${s ? 'Editar' : 'Adicionar'} serviço</h3>
      <form class="editor-form" id="serviceForm">
        <label
          >Nome<input
            name="name"
            required
            maxlength="100"
            value="${escapeHtml(s?.name)}" /></label
        ><label
          >Categoria<input
            name="category"
            required
            maxlength="60"
            value="${escapeHtml(s?.category || 'Tratamentos')}" /></label
        ><label
          >Preço<input
            name="price"
            required
            type="number"
            min="0"
            step="0.01"
            value="${s?.price ?? ''}" /></label
        ><label
          >Duração em minutos<input
            name="duration"
            type="number"
            min="1"
            max="600"
            step="1"
            required
            value="${s?.duration || 60}" /></label
        ><label
          >Descrição<input name="desc" maxlength="250" value="${escapeHtml(s?.desc)}"
        /></label>
        <label
          >Disponibilidade<select name="active">
            <option value="yes">Ativo no catálogo</option>
            <option value="no" ${s?.active === false ? 'selected' : ''}>
              Pausado
            </option>
          </select></label
        >
        <div class="editor-actions">
          ${s
            ? '<button class="editor-danger" type="button" id="deleteService">Excluir</button>'
            : ''}<button type="button" class="secondary-btn" data-close-editor>
            Cancelar</button
          ><button class="primary-btn">Salvar</button>
        </div>
      </form>`,
  );
  $('#serviceForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target),
      data = {
        name: f.get('name').trim(),
        category: f.get('category').trim(),
        price: +f.get('price'),
        duration: +f.get('duration'),
        desc: f.get('desc'),
        icon: s?.icon || '✦',
        active: f.get('active') === 'yes',
      };
    if (!data.name || !data.category)
      return toast('Preencha o nome e a categoria.');
    if (!Number.isSafeInteger(Math.round(data.price * 100)) || data.price < 0 ||
      !Number.isInteger(data.duration) || data.duration < 1 || data.duration > 600)
      return toast('Informe um preço e uma duração válidos.');
    const button = $('.editor-actions .primary-btn', e.target);
    if (button.disabled) return;
    button.disabled = true;
    const result = await withDatabaseWrite(async () => {
      if (state.user?.role !== 'admin') return false;
      if (s && !sameRecord(s, services.find((item) => item.id === id)))
        return 'O serviço mudou. Reabra o formulário para revisar.';
      if (services.some((item) => item.id !== id && searchText(item.name) === searchText(data.name)))
        return 'Já existe um serviço com esse nome.';
      await studioDatabase.saveService({ ...data, id: s?.id || crypto.randomUUID() });
      return true;
    });
    button.disabled = false;
    if (!result) return;
    if (typeof result === 'string') return toast(result);
    closeEditor();
    if (await refreshAfterSave()) {
      renderAdminServices();
      toast(!s && data.active && visitScheduling ? 'Serviço salvo. Vincule os profissionais na aba Equipe.' : 'Serviço salvo.');
    }
  };
  $('#deleteService')?.addEventListener('click', async () => {
    if (
      !window.confirm(
        'Excluir este serviço do catálogo? Os agendamentos existentes serão preservados.',
      )
    )
      return;
    const result = await withDatabaseWrite(async () => {
      if (state.user?.role !== 'admin') return false;
      if (!sameRecord(s, services.find((item) => item.id === id))) return false;
      await studioDatabase.remove('servicos', id);
      return true;
    });
    if (!result) return;
    closeEditor();
    if (await refreshAfterSave()) { renderAdminServices(); toast('Serviço excluído.'); }
  });
}

// Gerenciamento da galeria
function albumPhotos(album) {
  const photos = Array.isArray(album.photos) ? album.photos : [];
  return [...new Set([album.cover, ...photos].filter((item) => typeof item === 'string' && item))];
}

function imageUrl(path) {
  if (!/^[0-9a-f-]+\/[0-9a-f-]+\.(webp|png|jpg)$/i.test(path || '')) return '';
  return studioDatabase.photoUrl(path);
}

function albumCoverImage(album) {
  const url = imageUrl(album.cover) || albumPhotos(album).map(imageUrl).find(Boolean);
  return url ? `<img src="${escapeHtml(url)}" alt="" loading="lazy" data-album-image>` : '';
}

document.addEventListener('error', (event) => {
  if (event.target.matches?.('[data-album-image]')) event.target.hidden = true;
}, true);

function renderAdminAlbums() {
  $('#adminAlbums').innerHTML =
    albums
      .map(
        (a) =>
          /* HTML */ `<article class="album-admin">
            <button
              type="button"
              class="album-open"
              data-admin-album="${a.id}"
              aria-label="Abrir álbum ${escapeHtml(a.name)}"
            >
              <div class="album-cover">
                ${albumCoverImage(a)}
              </div>
            </button>
            <footer>
              <button
                type="button"
                class="album-title"
                data-admin-album="${a.id}"
              >
                ${escapeHtml(a.name)}
              </button>
              <div>
                <span>${albumPhotos(a).length} fotos</span
                ><button data-edit-album="${a.id}">Gerenciar</button>
              </div>
            </footer>
          </article>`,
      )
      .join('') ||
    '<p class="admin-empty">A galeria está vazia. Crie um álbum para adicionar fotos.</p>';
}

$('#adminAlbums').onclick = (e) => {
  const manage = e.target.closest('[data-edit-album]');
  if (manage) return openAlbumEditor(manage.dataset.editAlbum);
  const card = e.target.closest('.album-admin');
  const button = card?.querySelector('[data-admin-album]');
  if (button) openAdminAlbum(button.dataset.adminAlbum);
};

$('#addAlbum').onclick = () => openAlbumEditor();

function openAdminAlbum(id, message = '') {
  if (state.user?.role !== 'admin') return;
  const album = albums.find((item) => item.id === id);
  if (!album) return;
  const photos = albumPhotos(album);
  openEditor(`<h3>${escapeHtml(album.name)}</h3>
    <p>${photos.length} fotos</p>
    <div class="album-add-panel">
      <label class="primary-btn album-upload-label">Escolher fotos<input id="albumUpload" type="file" accept="image/*" multiple></label>
      <label class="secondary-btn album-upload-label">Trocar capa<input id="albumCoverUpload" type="file" accept="image/*"></label>
      <p class="editor-feedback">Escolha uma ou várias imagens da galeria ou do computador.</p>
      <p id="albumUploadStatus" class="editor-feedback" aria-live="polite">${escapeHtml(message)}</p>
    </div>
    <div class="admin-album-photos">${photos
      .map(
        (photo, index) => {
          const url = imageUrl(photo);
          return `<figure>
            ${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(url)}" alt="Foto ${index + 1} de ${escapeHtml(album.name)}" loading="lazy"></a>` : '<div class="album-missing-photo">Foto indisponível</div>'}
            <figcaption>
              ${photo === album.cover ? '<span>Capa do álbum</span>' : `<button type="button" data-album-cover="${index}">Usar como capa</button>`}
              <button type="button" data-album-remove="${index}" aria-label="Remover foto ${index + 1}">Remover</button>
            </figcaption>
          </figure>`;
        },
      )
      .join('') || '<p class="editor-feedback">O álbum ainda não tem fotos.</p>'}</div>
    <div class="editor-actions"><button type="button" class="secondary-btn" id="albumManage">Gerenciar álbum</button><button type="button" class="primary-btn" data-close-editor>Fechar</button></div>`);
  $('.editor-modal').classList.add('album-viewer');
  $('#albumManage').onclick = () => openAlbumEditor(id);
  const status = $('#albumUploadStatus');
  const albumIsOpen = () => status.isConnected && $('#editorModal').classList.contains('open');
  const showUpdate = (text) => {
    renderAdminAlbums();
    renderPublic();
    if (albumIsOpen()) openAdminAlbum(id, text);
    else toast(text);
  };
  $$('#editorContent [data-album-cover], #editorContent [data-album-remove]').forEach((button) => {
    button.onclick = async () => {
      const removing = button.hasAttribute('data-album-remove');
      if (removing && !window.confirm('Remover esta foto do álbum?')) return;
      const photo = photos[Number(button.dataset.albumRemove ?? button.dataset.albumCover)];
      button.disabled = true;
      const saved = await withDatabaseWrite(async () => {
        if (state.user?.role !== 'admin') return false;
        const current = albums.find((item) => item.id === id);
        if (!current || !albumPhotos(current).includes(photo)) return false;
        const next = removing ? albumPhotos(current).filter((key) => key !== photo) : albumPhotos(current);
        const cover = removing ? (current.cover === photo ? next[0] : current.cover) : photo;
        await studioDatabase.rpc('atualizar_fotos_album', { p_album: id, p_anteriores: albumPhotos(current), p_fotos: next, p_capa: cover || null });
        if (removing) await studioDatabase.removePhotos([photo]).catch(() => toast('Foto removida do álbum. A limpeza do arquivo no Storage ficou pendente.'));
        await refreshAfterSave();
        return true;
      });
      button.disabled = false;
      if (saved) showUpdate(removing ? 'Foto removida.' : 'Capa atualizada.');
      else if (albumIsOpen()) status.textContent = 'Não foi possível alterar a foto. Reabra o álbum e tente novamente.';
    };
  });
  const uploadPhotos = async (event, asCover = false) => {
    const input = event.target;
    const files = [...input.files];
    if (!files.length) return;
    if (albumUploads.has(id)) {
      input.value = '';
      return toast('Aguarde o envio de fotos deste álbum.');
    }
    albumUploads.add(id);
    const inputs = $$('#editorContent input[type="file"]');
    inputs.forEach((field) => { field.disabled = true; });
    status.textContent = 'Preparando fotos…';
    try {
      const entries = [];
      for (const file of files) {
        const blob = await prepareAlbumPhoto(file);
        const extension = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' }[blob.type];
        if (!extension) throw new Error('Use imagens JPG, PNG ou WebP.');
        entries.push([`${id}/${crypto.randomUUID()}.${extension}`, blob]);
      }
      const result = await withDatabaseWrite(async () => {
        if (state.user?.role !== 'admin') return false;
        const current = albums.find((item) => item.id === id);
        if (!current) return 'Este álbum foi excluído.';
        const previous = albumPhotos(current);
        const keys = [];
        try {
          for (const [key, blob] of entries) {
            await studioDatabase.upload(key, blob);
            keys.push(key);
          }
          await studioDatabase.rpc('atualizar_fotos_album', { p_album: id, p_anteriores: previous,
            p_fotos: [...previous, ...keys], p_capa: asCover ? keys[0] : current.cover || keys[0] });
        } catch (error) {
          // Só desfaz arquivos de um envio recusado com resposta do banco.
          // Em erro de rede, a resposta pode ter se perdido depois da gravação.
          if (error.code) await studioDatabase.removePhotos(keys).catch(() => {});
          throw error;
        }
        await refreshAfterSave();
        return true;
      });
      if (typeof result === 'string') throw new Error(result);
      if (!result) throw new Error('Não foi possível salvar as fotos. Tente novamente.');
      const message = asCover ? 'Capa atualizada.' : `${files.length} foto(s) adicionada(s).`;
      showUpdate(message);
    } catch (error) {
      if (albumIsOpen()) status.textContent = error.message;
      else toast(error.message);
    } finally {
      albumUploads.delete(id);
      inputs.forEach((field) => { field.disabled = false; });
      input.value = '';
    }
  };
  $('#albumUpload').onchange = (event) => uploadPhotos(event);
  $('#albumCoverUpload').onchange = (event) => uploadPhotos(event, true);
}

const albumUploads = new Set();

async function prepareAlbumPhoto(file) {
  if (!file.type.startsWith('image/'))
    throw new Error(`O arquivo ${file.name} não é uma imagem.`);
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(
      1,
      1600 / Math.max(image.naturalWidth, image.naturalHeight),
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) =>
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Não foi possível preparar a imagem.'));
        },
        'image/webp',
        0.85,
      ),
    );
  } catch {
    throw new Error(
      `Não foi possível abrir ${file.name}. Use JPG, PNG ou WebP.`,
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

function openAlbumEditor(id) {
  if (state.user?.role !== 'admin') return;
  const a = albums.find((x) => x.id === id);
  if (id && !a) return;
  openEditor(
    /* HTML */ `<h3>${a ? 'Gerenciar pasta' : 'Criar nova pasta'}</h3>
      <form class="editor-form" id="albumForm">
        <label
          >Nome da pasta<input
            name="name"
            required
            maxlength="100"
            value="${escapeHtml(a?.name)}"
            placeholder="Ex.: Progressiva" /></label
        >
        <p class="editor-feedback">
          Depois de salvar, escolha fotos da galeria ou do computador. Use “Trocar capa” para enviar uma nova capa ou “Usar como capa” em uma foto do álbum.
        </p>
        ${a ? '<button type="button" class="secondary-btn" id="changeAlbumCover">Trocar capa pela galeria ou arquivos</button>' : ''}
        <div class="editor-actions">
          ${a
            ? '<button class="editor-danger" type="button" id="deleteAlbum">Excluir pasta</button>'
            : ''}<button type="button" class="secondary-btn" data-close-editor>
            Cancelar</button
          ><button class="primary-btn">Salvar pasta</button>
        </div>
      </form>`,
  );
  $('#changeAlbumCover')?.addEventListener('click', () => {
    openAdminAlbum(id);
    $('#albumCoverUpload').click();
  });
  $('#albumForm').onsubmit = async (e) => {
    e.preventDefault();
    const name = new FormData(e.target).get('name').trim();
    if (!name) return toast('Informe o nome do álbum.');
    const button = $('.editor-actions .primary-btn', e.target);
    if (button.disabled) return;
    button.disabled = true;
    const saved = await withDatabaseWrite(async () => {
      if (state.user?.role !== 'admin') return false;
      const current = albums.find((item) => item.id === id);
      if (a && !current) return false;
      const updated = { id: current?.id || crypto.randomUUID(), name };
      await studioDatabase.saveAlbum(updated);
      return updated;
    });
    button.disabled = false;
    if (!saved) return;
    if (await refreshAfterSave()) {
      renderAdminAlbums();
      openAdminAlbum(saved.id);
      toast('Pasta salva.');
    }
  };
  $('#deleteAlbum')?.addEventListener('click', async () => {
    if (!window.confirm('Excluir este álbum da galeria?')) return;
    const removed = await withDatabaseWrite(async () => {
      if (state.user?.role !== 'admin') return false;
      const current = albums.find((item) => item.id === id);
      if (!current) return false;
      await studioDatabase.remove('albuns', id);
      await studioDatabase.removePhotos(albumPhotos(current)).catch(() => toast('Álbum excluído. A limpeza dos arquivos no Storage ficou pendente.'));
      return true;
    });
    if (!removed) return;
    closeEditor();
    if (await refreshAfterSave()) { renderAdminAlbums(); toast('Pasta excluída.'); }
  });
}

// Janela de edição
function openEditor(html) {
  const modal = $('#editorModal');
  $('.editor-modal').classList.remove('album-viewer');
  $('#editorContent').innerHTML = html;
  $('#editorContent h3').id = 'editorTitle';
  showDialog(modal);
}

function closeEditor() {
  dismissDialog($('#editorModal'));
}

$('#manageHours').onclick = openScheduleEditor;
$('#adminNewBooking').onclick = () => openBookingEditor();
$('#dashboardNewBooking').onclick = () => openBookingEditor({ date: studioClock().date, professional: 'all' });

function openBookingEditor({
  appointment,
  time = '',
  date = appointment?.date || isoDate(state.agendaDate),
  professional = state.adminProfessional,
} = {}) {
  if (state.user?.role !== 'admin') return;
  const user = state.user;
  const catalogue = activeServices();
  const team = professionals.filter((person) => person.active || person.id === appointment?.professional);
  if (!appointment && !team.length) return toast('Adicione alguém à equipe e ative o cadastro.');
  if (!appointment && !catalogue.length) {
    toast('Ative um serviço no catálogo para criar um agendamento.');
    return;
  }
  const professionalId = appointment?.professional || professional;
  const selectedPerson = team.find((person) => person.id === professionalId);
  const initialService = !appointment && (professionalId === 'all'
    ? catalogue.find(serviceHasProfessional) : shortestService(selectedPerson, catalogue));
  if (!appointment && !initialService)
    return toast('Vincule um serviço ativo a um profissional disponível na aba Equipe.');
  const multipleStages = hasOtherStages(appointment);
  const readOnly = appointment && !['pending', 'confirmed'].includes(appointment.status);
  const started = appointment && appointmentHasStarted(appointment);
  const title = appointment ? 'Detalhes do agendamento' : 'Novo agendamento';
  openEditor(`<h3>${title}</h3>
    ${appointment ? `<p class="booking-editor-status"><span class="status-tag ${escapeHtml(appointment.status)}">${statusLabel(appointment.status)}</span></p>` : ''}
    ${appointment ? visitLabel(appointment) : ''}
    ${multipleStages && !readOnly ? '<p>As alterações e a confirmação valem apenas para esta etapa.</p>' : ''}
    ${appointment?.status === 'cancelled' && appointment.cancellationReason ? `<p>Motivo do cancelamento: ${escapeHtml(appointment.cancellationReason)}</p>` : ''}
    <form class="editor-form" id="adminBookingForm">
      <fieldset ${readOnly ? 'disabled' : ''}>
        <label>Nome da cliente<input name="client" maxlength="100" required value="${escapeHtml(appointment?.client)}"></label>
        <label>Serviço<select name="service" required>
          ${appointment ? `<option value="original">${escapeHtml(appointment.service)} · ${appointment.duration} min (atual)</option>` : ''}
          ${catalogue.filter(serviceHasProfessional).map((service) => `<option value="${service.id}" ${initialService?.id === service.id ? 'selected' : ''}>${escapeHtml(service.name)} · ${service.duration} min</option>`).join('')}
        </select></label>
        <div class="editor-columns">
          <label>Profissional<select name="professional" required>
            ${appointment && !professionals.some((person) => person.id === professionalId) ? '<option value="" selected>Profissional indisponível</option>' : ''}
            ${team.map((person) => `<option value="${person.id}" ${person.id === professionalId ? 'selected' : ''}>${escapeHtml(person.name)}</option>`).join('')}
          </select></label>
          <label>Data<input name="date" type="date" required value="${escapeHtml(date)}"></label>
        </div>
        ${readOnly
          ? `<label>Horário<input type="time" value="${escapeHtml(appointment.time)}"></label>`
          : '<label>Horário disponível<select name="time" required></select></label>'}
        <label>Observações<textarea name="notes" rows="2" maxlength="1000">${escapeHtml(appointment?.notes)}</textarea></label>
        ${readOnly || multipleStages ? '' : `<details class="booking-account"><summary>Vincular à conta da cliente (opcional)</summary>
          <label>E-mail cadastrado<input name="clientEmail" type="email" maxlength="254"></label>
          <p class="editor-feedback">${appointment?.clientId ? 'A reserva já aparece na conta vinculada. Informe outro e-mail apenas se quiser trocar o vínculo.' : 'Use apenas se quiser mostrar a reserva na conta da cliente. É possível vincular depois, ao editar o agendamento.'}</p>
        </details>`}
      </fieldset>
      <p class="editor-feedback" id="bookingFeedback" aria-live="polite" hidden></p>
      ${
        readOnly
          ? '<div class="editor-actions"><button type="button" class="secondary-btn" data-close-editor>Fechar</button></div>'
          : `
        <div class="editor-actions">
          <button type="button" class="secondary-btn" data-close-editor>Voltar</button>
          <button class="primary-btn">${appointment ? 'Salvar alterações' : 'Criar agendamento'}</button>
        </div>
        ${
          appointment
            ? `<div class="appointment-actions">
          ${appointment.status === 'pending' && !started ? '<button type="button" class="secondary-btn" data-book-status="confirmed">Confirmar horário</button>' : ''}
          ${started ? '<button type="button" class="secondary-btn" data-book-status="done">Marcar como concluído</button>' : ''}
          <button type="button" class="secondary-btn" data-book-message>Mensagem para cliente</button>
          <button type="button" class="editor-danger" data-book-status="cancelled">Cancelar agendamento</button>
        </div>`
            : ''
        }
      `
      }
    </form>`);
  if (readOnly) return;

  const form = $('#adminBookingForm');
  const timeSelect = form.elements.time;
  const feedback = $('#bookingFeedback');
  function canPerform(person, service) {
    const ids = service === 'original' ? appointment.serviceIds || [] : [service];
    return person?.active && ids.length && ids.every((id) => qualified(person, id));
  }
  function updateProfessionalOptions() {
    const select = form.elements.professional;
    const value = select.value;
    const original = form.elements.service.value === 'original';
    const eligible = team.filter((person) => (original && person.id === appointment.professional) ||
      canPerform(person, form.elements.service.value));
    select.replaceChildren(...eligible.map((p) => new Option(p.name, p.id)));
    if (!eligible.length) select.add(new Option('Sem profissional habilitado', ''));
    else if (eligible.some((p) => p.id === value)) select.value = value;
  }
  function readBooking() {
    const fields = new FormData(form);
    const service =
      fields.get('service') === 'original'
        ? { name: appointment.service, duration: appointment.duration }
        : catalogue.find((item) => item.id === fields.get('service'));
    return {
      client: fields.get('client').trim(),
      clientId: fields.get('clientEmail') ? null : appointment?.clientId,
      clientEmail: normalizedEmail(fields.get('clientEmail')),
      professional: fields.get('professional'),
      service: service?.name,
      duration: service?.duration,
      date: fields.get('date'),
      time: fields.get('time'),
      notes: fields.get('notes').trim(),
    };
  }

  function showFeedback(message, error = false) {
    feedback.textContent = message;
    feedback.hidden = !message;
    feedback.classList.toggle('is-error', error);
  }

  function updateTimeFeedback() {
    const booking = readBooking();
    if (booking.time && booking.duration)
      showFeedback(
        `Término previsto às ${formatTime(minutesOf(booking.time) + booking.duration)}.`,
      );
    else showFeedback('');
  }

  function updateTimes(preferred = timeSelect.value) {
    const booking = readBooking();
    const sameVisit = appointment?.visitId ? appointments.filter((item) => item.visitId === appointment.visitId &&
      item.id !== appointment.id && item.date === booking.date && item.status !== 'cancelled') : [];
    const person = team.find((p) => p.id === booking.professional);
    const times = canPerform(person, form.elements.service.value)
      ? availableStartTimes(booking, appointment?.id).filter((time) =>
        !sameVisit.some((item) => overlapsAppointment(item, minutesOf(time), minutesOf(time) + booking.duration)))
      : [];
    const keepOriginal = appointment && ['date', 'professional', 'duration'].every(
      (key) => booking[key] === appointment[key],
    );
    if (keepOriginal && !times.includes(appointment.time)) {
      times.push(appointment.time);
      times.sort();
    }
    const placeholder = !calendarDate(booking.date) ? 'Escolha uma data'
      : isStudioClosed(booking.date) ? dayDescription(booking.date, hours.rules)
      : times.length ? 'Escolha um horário' : 'Sem horários livres para essa seleção';
    timeSelect.replaceChildren(new Option(placeholder, ''));
    for (const time of times) {
      const text = keepOriginal && time === appointment.time ? `${time} (atual)` : time;
      timeSelect.add(new Option(text, time));
    }
    timeSelect.value = times.includes(preferred) ? preferred : '';
    updateTimeFeedback();
  }

  form.addEventListener('change', (event) => {
    if (event.target === form.elements.service) updateProfessionalOptions();
    if (event.target === timeSelect) updateTimeFeedback();
    else if (['service', 'professional', 'date', 'clientEmail'].includes(event.target.name)) updateTimes();
  });
  updateProfessionalOptions();
  updateTimes(appointment?.time || time);

  form.onsubmit = async (event) => {
    event.preventDefault();
    const booking = readBooking();
    if (!booking.client)
      return showFeedback('Informe o nome da cliente.', true);
    const serviceChoice = form.elements.service.value;
    const quoted = catalogue.find((item) => item.id === serviceChoice);
    const button = $('button[type="submit"], .editor-actions button:not([type])', form);
    if (button.disabled) return;
    button.disabled = true;
    const result = await withDatabaseWrite(async () => {
      if (state.user !== user) return false;
      const current = appointment && appointments.find((item) => item.id === appointment.id);
      if (appointment && !sameRecord(appointment, current))
        return 'Este agendamento mudou. Feche e abra os detalhes para revisar.';
      const changes = { ...booking };
      if (serviceChoice !== 'original') {
        const service = activeServices().find((item) => item.id === serviceChoice);
        if (!service || !sameRecord(quoted, service)) return 'O catálogo mudou. Reabra o formulário para revisar o serviço.';
        changes.price = service.price;
        changes.priceSource = 'booking';
        changes.serviceNames = [service.name];
      }
      const changedSlot = !current || ['date', 'time', 'professional', 'duration'].some((field) => changes[field] !== current[field]);
      const person = professionals.find((p) => p.id === changes.professional);
      if ((changedSlot || serviceChoice !== 'original') && !canPerform(person, serviceChoice))
        return 'Esta pessoa não está mais disponível para o serviço. Confira a equipe.';
      let clientId = current?.clientId || null;
      if (changes.clientEmail && !multipleStages) {
        clientId = await studioDatabase.rpc('buscar_cliente_por_email', { p_email: changes.clientEmail });
        if (!clientId) return 'Nenhum perfil ativo encontrado para esse e-mail. Você pode deixar o campo em branco e salvar a reserva.';
      }
      changes.clientId = clientId;
      if (changedSlot) {
        const conflict = bookingConflict(changes, current?.id);
        if (conflict) return conflict;
      } else if (clientId !== current.clientId && clientHasConflict(clientId, changes.date,
        minutesOf(changes.time), minutesOf(changes.time) + changes.duration, appointments, current.id)) {
        return 'Esta cliente já tem outro atendimento nesse intervalo.';
      }
      const start = current && current.date === changes.date && current.time === changes.time
        ? current.startsAt : studioDatabase.timestamp(changes.date, changes.time);
      const id = current ? await studioDatabase.rpc('editar_agendamento', {
        p_id: current.id, p_profissional_id: changes.professional, p_inicio: start,
        p_nome_cliente: changes.client, p_cliente_id: clientId, p_observacoes: changes.notes,
        p_servicos: serviceChoice === 'original' ? null : [serviceChoice],
      }) : await studioDatabase.rpc('criar_agendamento', {
        p_profissional_id: changes.professional, p_inicio: start, p_servicos: [serviceChoice],
        p_observacoes: changes.notes, p_cliente_id: clientId, p_nome_cliente: changes.client,
      });
      await refreshAfterSave();
      return { id };
    });
    button.disabled = false;
    if (!result) return;
    if (typeof result === 'string') return showFeedback(result, true);
    state.agendaDate = calendarDate(booking.date);
    state.agendaView = 'day';
    state.adminStatus = 'all';
    if (state.adminProfessional !== 'all')
      state.adminProfessional = booking.professional;
    finishAppointment(
      appointment ? 'Agendamento atualizado.' : 'Agendamento criado.',
      result.id,
    );
    if (!appointment && state.user === user && state.route === 'admin') {
      const saved = appointments.find((item) => item.id === result.id);
      openBookingMessage(saved || { ...booking, status: 'confirmed' }, { created: true });
    }
  };

  form.addEventListener('click', async (event) => {
    if (appointment && event.target.closest('[data-book-message]')) {
      openBookingMessage(appointment, { back: () => openBookingEditor({ appointment }) });
      return;
    }
    const button = event.target.closest('[data-book-status]');
    if (!button || !appointment) return;
    const status = button.dataset.bookStatus;
    if (status === 'cancelled') return openCancellationEditor(appointment, 'admin');
    button.disabled = true;
    const result = await withDatabaseWrite(async () => {
      if (state.user !== user) return false;
      const current = appointments.find((item) => item.id === appointment.id);
      if (!sameRecord(appointment, current) || !['pending', 'confirmed'].includes(current.status))
        return 'Este agendamento mudou. Feche e abra os detalhes para revisar.';
      if (status === 'confirmed') {
        const conflict = bookingConflict(current, current.id, appointments, studioClock(), { existing: true });
        if (conflict) return appointmentHasStarted(current) ? 'O horário já passou. Reabra os detalhes para concluir o atendimento.' : conflict;
      } else if (status === 'done') {
        if (!appointmentHasStarted(current)) return 'O atendimento ainda não começou.';
      } else return false;
      await studioDatabase.rpc('alterar_situacao_agendamento', {
        p_id: current.id, p_situacao: status === 'confirmed' ? 'confirmado' : 'concluido',
      });
      await refreshAfterSave();
      return true;
    });
    button.disabled = false;
    if (!result) return;
    if (typeof result === 'string') return showFeedback(result, true);
    const messages = {
      confirmed: 'Agendamento confirmado.',
      done: 'Atendimento concluído.',
    };
    finishAppointment(messages[status], appointment.id);
  });
}

function openBookingMessage(booking, { created = false, back } = {}) {
  if (state.user?.role !== 'admin') return;
  const day = calendarDate(booking.date)?.toLocaleDateString('pt-BR', { dateStyle: 'full' });
  const name = booking.client.trim().split(/\s+/)[0];
  const professional = professionals.find((item) => item.id === booking.professional)?.name;
  const status = booking.status === 'pending' ? 'recebeu o seu pedido de agendamento' : 'confirmou o seu agendamento';
  const message = `Oi, ${name}! O Van's Studio Hair ${status}.\n\nServiço: ${booking.service}\nData: ${day}, às ${booking.time}${professional ? `\nProfissional: ${professional}` : ''}\n\nSe precisar alterar, fale com a gente por aqui.`;
  openEditor(`<h3>${created ? 'Agendamento criado' : 'Mensagem para cliente'}</h3>
    <p>Copie a mensagem e cole na conversa da cliente no WhatsApp.</p>
    <label class="booking-message-label">Mensagem<textarea id="bookingMessage" rows="7" readonly>${escapeHtml(message)}</textarea></label>
    <div class="editor-actions">
      <button type="button" class="secondary-btn" id="closeBookingMessage">${back ? 'Voltar' : 'Fechar'}</button>
      <button type="button" class="primary-btn" id="copyBookingMessage">Copiar mensagem</button>
    </div>`);
  $('#closeBookingMessage').onclick = back || closeEditor;
  $('#copyBookingMessage').onclick = async () => {
    try {
      await navigator.clipboard.writeText(message);
      toast('Mensagem copiada.');
    } catch {
      const field = $('#bookingMessage');
      field.focus();
      field.select();
      toast('Mensagem selecionada. Use a opção Copiar do seu dispositivo.');
    }
  };
}

function finishAppointment(message, appointmentId) {
  const trigger = modalTriggers.get($('#editorModal'));
  closeEditor();
  if (state.route === 'admin' && state.user?.role === 'admin') {
    renderAdmin();
    if (!trigger?.isConnected) {
      const dashboard = $('[data-admin-panel="dashboard"]').classList.contains('active');
      const record = $(`[data-${dashboard ? 'dashboard-' : ''}appointment="${appointmentId}"]`, $('.admin-panel.active'));
      (record || (dashboard ? $('#dashboardHistory') : $('#adminNewBooking'))).focus({ preventScroll: true });
    }
  }
  toast(message);
}

async function refreshVisibleData() {
  const user = state.user;
  const previousServices = services;
  const previousTeam = professionals;
  try {
    await refreshStudioData({ includeAppointments: Boolean(user) });
    if (user !== state.user) return;
    renderPublic();
    if (state.route === 'admin' && !$('#editorModal').classList.contains('open')) renderAdmin();
    if (state.route === 'booking') {
      renderClientAppointments();
      const step = state.booking.step;
      const changed = !sameRecord(previousServices, services) || !sameRecord(previousTeam, professionals);
      if (step === 3) busySlots.clear();
      if (step === 3 || (step < 3 && changed)) renderBooking();
    }
  } catch (error) {
    toast(databaseMessage(error));
  }
}

// Atualiza apenas os painéis visíveis. Uma leitura em segundo plano não pode
// substituir o resultado de uma gravação nem interromper um formulário aberto.
let syncing = false;
let lastSyncMinute = Math.floor(Date.now() / 60000);
async function syncActiveBookings() {
  const user = state.user;
  const version = appointmentsRequest;
  const visible = () => !document.hidden && !document.body.classList.contains('dialog-open') &&
    ((state.route === 'admin' && ['agenda', 'dashboard'].includes($('.admin-panel.active')?.dataset.adminPanel)) ||
      (state.route === 'booking' && $('[data-client-panel=appointments]').classList.contains('active')));
  if (syncing || !user || !visible()) return;
  syncing = true;
  try {
    const updated = await studioDatabase.appointments();
    if (user !== state.user || version !== appointmentsRequest || !visible()) return;
    const minute = Math.floor(Date.now() / 60000);
    const clockChanged = minute !== lastSyncMinute;
    lastSyncMinute = minute;
    const dependsOnClock = user.role === 'client' || $('[data-admin-panel=agenda]').classList.contains('active');
    if (sameRecord(updated, appointments) && !(clockChanged && dependsOnClock)) return;
    appointments = updated;
    busySlots.clear();
    if (user.role === 'admin') renderAdmin();
    else renderClientAppointments();
  } catch {
    // A próxima consulta tenta de novo sem apagar a agenda já carregada.
  } finally {
    syncing = false;
  }
}
setInterval(syncActiveBookings, 10000);
async function syncVisitTimes() {
  const user = state.user;
  const booking = state.booking;
  const version = appointmentsRequest;
  const visible = () => !document.hidden && state.route === 'booking' && state.booking === booking &&
    booking.step === 3 && booking.date && $('[data-client-panel=booking]').classList.contains('active');
  if (syncing || user?.role !== 'client' || !visible()) return;
  syncing = true;
  try {
    const updated = await studioDatabase.appointments();
    if (state.user !== user || version !== appointmentsRequest || !visible()) return;
    appointments = updated;
    if (visitSlotStates(booking, bookingGroups(booking)).every(Array.isArray))
      await loadBusySlots(booking, { force: true, background: true });
  } catch {
    // Uma falha temporária não invalida a seleção. O envio sempre consulta o banco.
  } finally {
    syncing = false;
  }
}
setInterval(syncVisitTimes, 30000);
window.addEventListener('focus', () => {
  if (!document.hidden && !initializing) refreshVisibleData();
});

// Inicialização e navegação pela URL
window.addEventListener('hashchange', () => {
  const route = location.hash.slice(1) || 'home';
  if (route !== state.route) navigate(route, { replace: true });
});
async function initializeStudio() {
  renderContact();
  renderPublic();
  const confirmationReturn = studioDatabase.isConfirmationReturn;
  if (!confirmationReturn) {
    const page = location.hash.slice(1) || 'home';
    if (!['admin', 'booking'].includes(page)) navigate(page, { replace: true });
  }
  let confirmed = false;
  let confirmationError = '';
  try {
    const auth = studioDatabase.client().auth;
    auth.onAuthStateChange((event, session) => {
      if (state.user && (event === 'SIGNED_OUT' || (session?.user && session.user.id !== state.user.id))) {
        clearAccount();
        renderPublic();
        renderClientAppointments();
        navigate('home', { replace: true });
      }
    });
    const { session } = await studioDatabase.read(auth.getSession());
    if (session) {
      await activateSession(session.user);
      confirmed = confirmationReturn;
    } else {
      await refreshStudioData();
      if (confirmationReturn) confirmationError = 'Esse link não está mais disponível. Entre com seu e-mail e senha.';
    }
  } catch (error) {
    clearAccount();
    confirmationError = databaseMessage(error);
  }
  initializing = false;
  renderPublic();
  renderClientAppointments();
  if (confirmationReturn) history.replaceState(null, '', location.pathname);
  // A navegação e os diálogos já podem ter sido usados enquanto o catálogo carregava.
  const route = location.hash.slice(1);
  if (confirmationReturn) {
    const destination = state.user?.role === 'admin' ? 'admin' : 'booking';
    navigate(confirmed ? destination : 'home', { replace: true });
  } else if (['admin', 'booking'].includes(route) && !document.body.classList.contains('dialog-open')) {
    navigate(route, { replace: true });
  } else {
    updateAccountButton();
  }
  if (confirmed) toast('E-mail confirmado. Você entrou na sua conta.');
  else if (confirmationError) toast(confirmationError);
}

if (demoMode) {
  import('./demo.js').then(async ({ startDemo }) => {
    Object.assign(studioDatabase, await startDemo());
    await initializeStudio();
  }).catch(() => toast('Não foi possível abrir a demonstração. Permita o armazenamento local e recarregue a página.'));
} else {
  initializeStudio();
}
